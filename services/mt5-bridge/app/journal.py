"""A committed DISPATCHING record always precedes a terminal write."""

import json
import sqlite3
from pathlib import Path
from typing import Any

from .commands import Command, Intent, fingerprint


class Journal:
    def __init__(self, path: Path, identity: str):
        self.db = sqlite3.connect(path, timeout=2, check_same_thread=False)
        self.db.executescript("""
        PRAGMA synchronous=FULL;
        PRAGMA foreign_keys=ON;
        CREATE TABLE IF NOT EXISTS control(id INTEGER PRIMARY KEY CHECK(id=1),identity TEXT NOT NULL,epoch INTEGER NOT NULL,halt INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS nonces(nonce TEXT PRIMARY KEY, request TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS commands(id TEXT PRIMARY KEY, signal TEXT UNIQUE NOT NULL, approval TEXT NOT NULL, risk_check TEXT NOT NULL UNIQUE, intent TEXT NOT NULL, result TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY,id TEXT NOT NULL,at INTEGER NOT NULL,result TEXT NOT NULL);
        CREATE TRIGGER IF NOT EXISTS immutable_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT,'immutable'); END;
        CREATE TRIGGER IF NOT EXISTS immutable_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT,'immutable'); END;
        """)
        with self.db:
            self.db.execute(
                "INSERT OR IGNORE INTO control VALUES(1,?,0,0)", (identity,)
            )
            if (
                self.db.execute("SELECT identity FROM control").fetchone()[0]
                != identity
            ):
                raise PermissionError("Wrong terminal journal")
            self.db.execute("UPDATE control SET epoch=epoch+1")
            self.epoch = int(self.db.execute("SELECT epoch FROM control").fetchone()[0])
            for (raw,) in self.db.execute("SELECT result FROM commands"):
                if json.loads(raw)["state"] in (
                    "DISPATCHING",
                    "UNKNOWN",
                    "PENDING",
                    "PARTIAL",
                    "UNPROTECTED",
                    "FILLED",
                    "CONFLICT",
                ):
                    self.db.execute("UPDATE control SET halt=1")

    def _begin_current(self) -> None:
        # Serialize the epoch check with writes, including a competing restart.
        self.db.execute("BEGIN IMMEDIATE")
        if self.db.execute("SELECT epoch FROM control WHERE id=1").fetchone() != (
            self.epoch,
        ):
            raise PermissionError("Superseded executor")

    def consume(self, cmd: Command) -> None:
        request = fingerprint(cmd.model_dump())
        with self.db:
            self._begin_current()
            cur = self.db.execute(
                "INSERT OR IGNORE INTO nonces VALUES(?,?)", (cmd.nonce, request)
            )
            if not cur.rowcount:
                prior = self.db.execute(
                    "SELECT request FROM nonces WHERE nonce=?", (cmd.nonce,)
                ).fetchone()
                if (
                    prior[0] != request
                    or cmd.action != "execute"
                    or self.lookup(cmd.intent) is None
                ):
                    raise PermissionError("Nonce reuse")

    def lookup(self, i: Intent) -> dict[str, Any] | None:
        row = self.db.execute(
            "SELECT approval,result FROM commands WHERE id=?", (i.intentId,)
        ).fetchone()
        if not row:
            return None
        if row[0] != fingerprint(i.model_dump()):
            raise PermissionError("Approval conflict")
        result: dict[str, Any] = json.loads(row[1])
        if result["state"] == "DISPATCHING":
            result["state"] = "UNKNOWN"
        return result

    def enabled(self) -> bool:
        return bool(
            self.db.execute("SELECT epoch,halt FROM control").fetchone()
            == (self.epoch, 0)
        )

    def halt(self) -> None:
        with self.db:
            self.db.execute("UPDATE control SET halt=1")

    def record(
        self, i: Intent, result: dict[str, Any], at: int, first: bool = False
    ) -> dict[str, Any]:
        result = {
            **result,
            "intentId": i.intentId,
            "mode": i.mode,
            "riskCheckId": i.riskCheckId,
            "requestedVolume": i.quantity,
        }
        raw = json.dumps(result, allow_nan=False)
        with self.db:
            self._begin_current()
            if first:
                signal = fingerprint(
                    [i.accountId, i.mode, i.snapshotId, i.candidateId, i.operation]
                )
                self.db.execute(
                    "INSERT INTO commands VALUES(?,?,?,?,?,?)",
                    (
                        i.intentId,
                        signal,
                        fingerprint(i.model_dump()),
                        i.riskCheckId,
                        i.model_dump_json(),
                        raw,
                    ),
                )
            else:
                cur = self.db.execute(
                    "UPDATE commands SET result=? WHERE id=? AND approval=?",
                    (raw, i.intentId, fingerprint(i.model_dump())),
                )
                if not cur.rowcount:
                    raise PermissionError("Unknown intent")
            self.db.execute(
                "INSERT INTO events(id,at,result) VALUES(?,?,?)", (i.intentId, at, raw)
            )
            if result["state"] in (
                "PENDING",
                "UNKNOWN",
                "PARTIAL",
                "UNPROTECTED",
                "CONFLICT",
            ):
                self.db.execute("UPDATE control SET halt=1")
        return result
