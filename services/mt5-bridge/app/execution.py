"""Demo-only terminal boundary. Never mounted by the read-only launcher."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal as D
import os
from pathlib import Path
from secrets import token_hex
from time import monotonic
from typing import Any

from .adapter import DemoReads, number
from .commands import Intent, Policy, authenticate, fingerprint
from .journal import Journal

# Only definite non-execution retcodes can release an approval without a fill.
REJECT = {
    10004,
    10006,
    10013,
    10014,
    10015,
    10016,
    10017,
    10018,
    10019,
    10021,
    10022,
    10026,
    10027,
    10030,
    10034,
    10035,
}


def deal_record(d: Any) -> dict[str, Any]:
    """Stable broker facts shared by interval and position lookups."""
    if any(
        type(value) is not int or value <= 0
        for value in (d.ticket, d.order, d.position_id, d.time_msc)
    ):
        raise ValueError("Invalid deal identity")
    return dict(
        ticket=d.ticket,
        order=d.order,
        at=d.time_msc,
        entry=d.entry,
        positionId=d.position_id,
        symbol=d.symbol,
        side=d.type,
        magic=d.magic,
        volume=number(d.volume),
        price=number(d.price),
        commission=number(d.commission, False),
        fee=number(d.fee, False),
        swap=number(d.swap, False),
        profit=number(d.profit, False),
    )


class DemoExecutor:
    def __init__(self, reader: DemoReads, policy: Policy, path: Path, key: bytes):
        if len(key) != 32 or not path.is_absolute():
            raise ValueError("Invalid executor identity")
        self.reader = reader
        self.mt: Any = reader.mt
        self.policy = policy
        self._key = key
        self.identity = fingerprint(reader.expected.model_dump())
        self.journal = Journal(path, self.identity)
        self.session = token_hex(32)
        self.until = 0
        self.since = 0
        self.deadline = 0.0

    def authorize(self, epoch: int, until: int) -> None:
        """Called locally only after an independent operator start and flat sync."""
        with self.reader.lock:
            now = self.reader.clock()
            if (
                not self.journal.enabled()
                or epoch != self.journal.epoch
                or not 0 < until - now <= 300000
            ):
                raise PermissionError("Invalid lease")
            self._flat()
            self.since = now
            self.until = until
            self.deadline = monotonic() + (until - now) / 1000

    def halt(self) -> None:
        with self.reader.lock:
            self.until = 0
            self.journal.halt()

    def _account(self) -> Any:
        a = self.reader.verify()
        if (
            type(a.trade_mode) is not int
            or a.trade_mode != 0
            or a.currency != "USD"
            or a.margin_mode != self.mt.ACCOUNT_MARGIN_MODE_RETAIL_HEDGING
        ):
            raise PermissionError("Dedicated USD hedging demo required")
        return a

    def _flat(self) -> Any:
        a = self._account()
        t = self.mt.terminal_info()
        if (
            t.trade_allowed is not True
            or t.tradeapi_disabled is not False
            or a.trade_allowed is not True
            or a.trade_expert is not True
            or not 0 < a.leverage <= self.policy.maxLeverage
            or self.mt.positions_get() != ()
            or self.mt.orders_get() != ()
            or D(number(a.margin, False)) != 0
            or D(number(a.balance)) != D(number(a.equity))
        ):
            raise PermissionError("Terminal not ready or unexpected exposure")
        return a

    def _lease(self, i: Intent) -> None:
        now = self.reader.clock()
        if (
            os.getenv("TRADING_MODE") != "DEMO"
            or os.getenv("MT5_READ_ONLY") != "false"
            or any(
                os.getenv(k) != "false"
                for k in ("ALLOW_LIVE_TRADING", "LIVE_EXECUTION_COMPILED")
            )
            or not self.journal.enabled()
            or i.stopEpoch != self.journal.epoch
            or i.session != self.session
            or not self.since <= i.issuedAt <= now < i.expiresAt <= self.until
            or monotonic() >= self.deadline
            or i.policyHash != self.policy.policyHash
            or i.specVersion != self.policy.specVersion
            or i.magic != self.policy.magic
        ):
            raise PermissionError("Stale or inactive approval")

    def _estimate(self, i: Intent) -> tuple[dict[str, Any], dict[str, str]]:
        self._lease(i)
        a = self._flat()
        equity = D(number(a.equity))
        free_margin = D(number(a.margin_free))
        leverage = a.leverage
        p = self.policy
        mt = self.mt
        spec = self.reader.read("instruments")
        info = mt.symbol_info(i.symbol)
        if (
            not isinstance(spec, dict)
            or spec["version"] != p.specVersion
            or spec["brokerSymbol"] != i.symbol
            or info is None
            or info.name != i.symbol
            or info.visible is not True
            or info.currency_base != "XAU"
            or info.currency_profit != "USD"
            or info.currency_margin != "USD"
            or info.trade_mode != mt.SYMBOL_TRADE_MODE_FULL
            or info.trade_exemode != mt.SYMBOL_TRADE_EXECUTION_MARKET
            or "FOK" not in spec["allowedFilling"]
            # SYMBOL_ORDER_MARKET | SYMBOL_ORDER_SL | SYMBOL_ORDER_TP
            or info.order_mode & (1 | 16 | 32) != (1 | 16 | 32)
        ):
            raise PermissionError("Unsupported instrument or execution mode")
        tick = mt.symbol_info_tick(i.symbol)
        bid, ask = D(number(tick.bid)), D(number(tick.ask))
        step = D(spec["tickSize"])
        vol = D(i.quantity)
        sl, tp, lo, hi = map(D, (i.stopLoss, i.takeProfit, i.entryMin, i.entryMax))
        if (
            type(tick.time_msc) is not int
            or not 0 <= self.reader.clock() - tick.time_msc <= p.maxAgeMs
            or not 0 <= ask - bid <= step * p.maxSpreadTicks
            or any(v % step for v in (sl, tp, bid, ask, lo, hi))
            or not D(spec["volumeMin"])
            <= vol
            <= min(D(p.maxLots), D(spec["volumeMax"]))
            or vol % D(spec["volumeStep"])
            or any(D(str(float(v))) != v for v in (sl, tp, vol))
        ):
            raise PermissionError("Invalid volume or price")
        buy = i.side == "BUY"
        direction = 1 if buy else -1
        entry, exit_price = (ask, bid) if buy else (bid, ask)
        distance = D(spec["point"]) * max(spec["stopsLevel"], spec["freezeLevel"])
        slip = step * p.slipTicks
        worst = entry + direction * slip
        if (
            not lo <= entry <= hi
            or not lo <= worst <= hi
            or slip % D(spec["point"])
            or sl - direction * slip <= 0
            or tp - direction * slip <= 0
            or min((exit_price - sl) * direction, (tp - exit_price) * direction)
            <= distance
            or (ask + slip) * D(spec["contractSize"]) * vol > D(p.maxNotional)
        ):
            raise PermissionError("Envelope or protective levels invalid")
        side = mt.ORDER_TYPE_BUY if buy else mt.ORDER_TYPE_SELL
        args = (side, i.symbol, float(vol), float(worst))
        loss = -D(
            number(mt.order_calc_profit(*args, float(sl - direction * slip)), False)
        )
        reward = D(number(mt.order_calc_profit(*args, float(tp - direction * slip))))
        margin = D(number(mt.order_calc_margin(*args)))
        costs = D(i.totalCosts)
        if (
            loss <= 0
            or costs < D(p.minRoundTripCosts)
            or loss + costs > min(D(p.maxLoss), D(i.reservedLoss), equity * D("0.0025"))
            or reward - costs < 2 * (loss + costs)
            or margin > D(i.marginLimit)
            or min(equity, free_margin) - margin - costs < D(p.minFreeMargin)
            or (equity - costs) * 100 < margin * D(p.minMarginLevel)
        ):
            raise PermissionError("Broker estimate exceeds approval")
        # Market execution omits the price field. Deviation cannot guarantee a fill cap.
        req = dict(
            action=mt.TRADE_ACTION_DEAL,
            symbol=i.symbol,
            volume=float(vol),
            type=side,
            sl=float(sl),
            tp=float(tp),
            deviation=int(slip / D(spec["point"])),
            magic=p.magic,
            comment="xau-" + i.intentId[:20],
            type_time=mt.ORDER_TIME_GTC,
            type_filling=mt.ORDER_FILLING_FOK,
        )
        final = self._flat()
        if (
            D(number(final.equity)) != equity
            or D(number(final.margin_free)) != free_margin
            or final.leverage != leverage
        ):
            raise PermissionError("Account changed during estimation")
        self._lease(i)
        if not 0 <= self.reader.clock() - tick.time_msc <= p.maxAgeMs:
            raise PermissionError("Quote expired during estimation")
        return req, dict(
            loss=str(loss + costs),
            reward=str(reward - costs),
            margin=str(margin),
            price=str(entry),
            equity=str(equity),
        )

    def handle(self, raw: bytes, signature: str, route: str) -> dict[str, Any]:
        with self.reader.lock:
            cmd = authenticate(raw, signature, self._key, self.reader.clock())
            i = cmd.intent
            if (
                route != cmd.action
                or i.identityHash != self.identity
                or i.symbol != self.reader.expected.symbol
            ):
                raise PermissionError("Wrong scope")
            if i.symbol == "XAUUSDm" and route != "preflight":
                raise PermissionError("XAUUSDm preflight only")
            self.journal.consume(cmd)
            previous = self.journal.lookup(i)
            if route == "reconcile":
                if previous is None:
                    raise PermissionError("Missing journal")
                return self._reconcile(i, previous)
            if previous is not None:
                return previous
            try:
                req, estimate = self._estimate(i)
                check = self.mt.order_check(req)
                self._account()
                self._lease(i)
                if check is None or type(check.retcode) is not int:
                    raise PermissionError("Check unavailable")
                if check.retcode != 0:
                    rejected = {
                        "state": "REJECTED",
                        "stage": "CHECK",
                        "retcode": check.retcode,
                    }
                    if route == "preflight":
                        return rejected
                    return self.journal.record(i, rejected, self.reader.clock(), True)
                if self._estimate(i) != (req, estimate):
                    raise PermissionError("Market moved during check")
                if route == "preflight":
                    return {"state": "CHECKED", "estimate": estimate}
            except Exception:
                self.halt()
                raise
            started = self.reader.clock()
            result: dict[str, Any] = {
                "state": "DISPATCHING",
                "started": started,
                "estimate": estimate,
            }
            self.journal.record(i, result, started, True)
            try:
                self._lease(i)
                if self._estimate(i) != (req, estimate):
                    raise PermissionError("Changed after journal commit")
            except Exception:
                self.halt()
                return self.journal.record(
                    i,
                    {**result, "state": "REJECTED", "stage": "GUARD"},
                    self.reader.clock(),
                )
            # A local start is single-use even if the reply or journal update fails.
            self.until = 0
            result["state"] = "UNKNOWN"
            try:
                reply = self.mt.order_send(req)
                self._account()
                if reply is not None:
                    if any(
                        type(v) is not int or v < 0
                        for v in (reply.retcode, reply.order, reply.deal)
                    ):
                        raise ValueError("Invalid broker reply identifiers")
                    code = reply.retcode
                    result.update(
                        retcode=code,
                        order=reply.order,
                        deal=reply.deal,
                        reportedVolume=number(reply.volume, False),
                        reportedPrice=number(reply.price, False),
                    )
                    if (
                        code in REJECT
                        and not reply.order
                        and not reply.deal
                        and D(result["reportedVolume"]) == 0
                        and D(result["reportedPrice"]) == 0
                    ):
                        self._flat()
                        result["state"] = "REJECTED"
                    elif code in (10008, 10009, 10010) and reply.order:
                        result["state"] = "PENDING"
            except Exception:
                result["state"] = "UNKNOWN"
            # Persist tickets before history lookups. A crash cannot trigger a resend.
            result = self.journal.record(i, result, self.reader.clock())
            if result["state"] == "PENDING":
                return self._reconcile(i, result)
            return result

    def _reconcile(self, i: Intent, prior: dict[str, Any]) -> dict[str, Any]:
        if prior["state"] in ("REJECTED", "CANCELLED", "CLOSED"):
            return prior
        # Protection is an observation of the current position. The prior
        # snapshot remains in the immutable event log, never as a fresh check.
        prior = {
            k: v
            for k, v in prior.items()
            if k
            not in (
                "positionTicket",
                "protected",
                "observedSL",
                "observedTP",
                "remainderPending",
            )
        }
        try:
            self._account()
            result = self._evidence(i, prior)
            self._account()
        except Exception:
            result = {**prior, "state": "UNKNOWN"}
        return self.journal.record(i, result, self.reader.clock())

    def _evidence(self, i: Intent, prior: dict[str, Any]) -> dict[str, Any]:
        mt = self.mt
        start = datetime.fromtimestamp(prior["started"] / 1000, UTC) - timedelta(
            seconds=3
        )
        end = datetime.fromtimestamp(self.reader.clock() / 1000, UTC) + timedelta(
            seconds=1
        )
        orders = mt.history_orders_get(start, end)
        deals = mt.history_deals_get(start, end)
        positions = mt.positions_get()
        active = mt.orders_get()
        if any(v is None for v in (orders, deals, positions, active)):
            raise ValueError("Incomplete reconciliation")
        ticket = prior.get("order")
        side = mt.ORDER_TYPE_BUY if i.side == "BUY" else mt.ORDER_TYPE_SELL
        matches = [
            o
            for o in (*orders, *active)
            if o.symbol == i.symbol
            and o.magic == i.magic
            and o.type == side
            and D(number(o.volume_initial)) == D(i.quantity)
            and prior["started"] - 3000 <= o.time_setup_msc <= i.expiresAt + 3000
            and (
                o.ticket == ticket if ticket else o.comment == "xau-" + i.intentId[:20]
            )
        ]
        if len(matches) != 1:
            raise ValueError("No unique broker order")
        order = matches[0]
        if (
            type(order.ticket) is not int
            or order.ticket <= 0
            or type(order.state) is not int
            or type(order.time_setup_msc) is not int
            or order.time_setup_msc != prior.get("brokerAt", order.time_setup_msc)
            or prior.get("retcode") in REJECT
        ):
            raise ValueError("Inconsistent broker order")
        requested = D(i.quantity)
        remainder = D(number(order.volume_current, False))
        if not 0 <= remainder <= requested:
            raise ValueError("Invalid order remainder")
        result = {
            **prior,
            "order": order.ticket,
            "orderState": order.state,
            "brokerAt": order.time_setup_msc,
        }
        entries = [d for d in deals if d.order == order.ticket]
        if prior.get("deal") and not any(d.ticket == prior["deal"] for d in entries):
            raise ValueError("Reported deal not confirmed")
        if not entries:
            if (
                prior.get("filled")
                or prior.get("retcode") in (10009, 10010)
                or D(prior.get("reportedVolume", "0")) != 0
            ):
                raise ValueError("Fill history not confirmed")
            if positions or any(o.ticket != order.ticket for o in active):
                return {**result, "state": "CONFLICT"}
            if not active and not positions:
                if order.state == mt.ORDER_STATE_REJECTED:
                    return {**result, "state": "REJECTED"}
                if (
                    order.state
                    in (
                        mt.ORDER_STATE_EXPIRED,
                        mt.ORDER_STATE_CANCELED,
                    )
                    and remainder == requested
                ):
                    return {**result, "state": "CANCELLED"}
            pending = (
                order in active
                and order.state == mt.ORDER_STATE_PLACED
                and remainder == requested
            )
            return {**result, "state": "PENDING" if pending else "UNKNOWN"}
        pid = entries[0].position_id
        if not pid or any(
            d.position_id != pid
            or d.symbol != i.symbol
            or d.magic != i.magic
            or d.entry != mt.DEAL_ENTRY_IN
            or d.type != side
            for d in entries
        ):
            raise ValueError("Unrelated deals")
        history = mt.history_deals_get(position=pid)
        if history is None or any(d.position_id != pid for d in history):
            raise ValueError("Unexpected position history")
        related = sorted(history, key=lambda d: (d.time_msc, d.ticket))
        interval = [d for d in deals if d.position_id == pid]
        records = [deal_record(d) for d in related]
        by_ticket = {row["ticket"]: row for row in records}
        if (
            not records
            or len(by_ticket) != len(records)
            or len(interval) != len(records)
            or {d.ticket: deal_record(d) for d in interval} != by_ticket
            or prior.get("positionId", pid) != pid
        ):
            raise ValueError("Conflicting deal evidence")
        for old in prior.get("deals", []):
            current = by_ticket.get(old["ticket"])
            if current is None or any(current.get(k) != v for k, v in old.items()):
                raise ValueError("Previously observed deal changed")
        opposite = mt.ORDER_TYPE_SELL if i.side == "BUY" else mt.ORDER_TYPE_BUY
        for d in related:
            if (
                d.symbol != i.symbol
                or d.entry not in (mt.DEAL_ENTRY_IN, mt.DEAL_ENTRY_OUT)
                or not order.time_setup_msc <= d.time_msc <= self.reader.clock() + 1000
                or (d.entry == mt.DEAL_ENTRY_IN and d.order != order.ticket)
                or (
                    d.entry == mt.DEAL_ENTRY_OUT
                    and (d.type != opposite or d.order == order.ticket)
                )
            ):
                raise ValueError("Position history mismatch")
        outstanding = D(0)
        for d in related:
            volume = D(number(d.volume))
            outstanding += volume if d.entry == mt.DEAL_ENTRY_IN else -volume
            if outstanding < 0:
                raise ValueError("Exit exceeds confirmed entries")
        fills = sum((D(number(d.volume)) for d in entries), D(0))
        exits = sum(
            (D(number(d.volume)) for d in related if d.entry == mt.DEAL_ENTRY_OUT), D(0)
        )
        result.update(
            positionId=pid,
            filled=str(fills),
            remaining=str(fills - exits),
            deals=records,
            realizedNet=format(
                sum(
                    (
                        D(row[key])
                        for row in records
                        for key in ("profit", "commission", "swap", "fee")
                    ),
                    D(0),
                ),
                "f",
            ),
        )
        full = fills == requested
        reported = D(prior.get("reportedVolume", "0"))
        reported_price = D(prior.get("reportedPrice", "0"))
        if (
            not 0 <= reported <= fills
            or reported_price < 0
            or (reported_price and not D(i.entryMin) <= reported_price <= D(i.entryMax))
            or (
                len(entries) == 1
                and prior.get("deal")
                and (reported != fills or reported_price != D(number(entries[0].price)))
            )
        ):
            return {**result, "state": "CONFLICT"}
        consistent_order = (
            order.state == mt.ORDER_STATE_FILLED and not active
            if full
            else (
                (order.state == mt.ORDER_STATE_PARTIAL and order in active)
                or (
                    order.state in (mt.ORDER_STATE_CANCELED, mt.ORDER_STATE_EXPIRED)
                    and not active
                )
            )
        )
        if (
            not consistent_order
            or fills + remainder != requested
            or fills > requested
            or exits > fills
            or any(
                not D(i.entryMin) <= D(number(d.price)) <= D(i.entryMax)
                for d in entries
            )
        ):
            return {**result, "state": "CONFLICT"}
        if not positions and fills == exits and not active:
            return {**result, "state": "CLOSED"}
        if len(positions) != 1 or any(o.ticket != order.ticket for o in active):
            return {**result, "state": "CONFLICT"}
        pos = positions[0]
        if (
            pos.identifier != pid
            or pos.symbol != i.symbol
            or pos.magic != i.magic
            or pos.type != side
            or D(number(pos.volume)) != fills - exits
        ):
            return {**result, "state": "CONFLICT"}
        protected = D(number(pos.sl, False)) == D(i.stopLoss) and D(
            number(pos.tp, False)
        ) == D(i.takeProfit)
        result.update(
            positionTicket=pos.ticket,
            protected=protected,
            observedSL=number(pos.sl, False),
            observedTP=number(pos.tp, False),
            remainderPending=bool(active),
        )
        state = "FILLED" if fills == D(i.quantity) and not active else "PARTIAL"
        return {**result, "state": state if protected else "UNPROTECTED"}
