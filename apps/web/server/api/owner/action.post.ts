import { randomBytes } from "node:crypto";
import { z } from "zod";
import { startup } from "../../../../../packages/config";
import { connection } from "../../../../../packages/storage/risk";
import { issueOwnerChallenge } from "../../../../../packages/storage/owner-challenges";
import { enrollOwner } from "../../../../../packages/storage/owner-enrollment";
import {
  ownerLogin,
  ownerLogout,
  ownerSession,
} from "../../../../../packages/storage/owner-sessions";
import {
  registrationOptions,
  authenticationOptions,
} from "../../../../../packages/trading-domain/owner-passkey";
import type {
  RegistrationResponseJSON,
  AuthenticationResponseJSON,
} from "@simplewebauthn/server";

const hex = z.string().regex(/^[a-f0-9]{64}$/);
const input = z.strictObject({
  action: z.enum([
    "register-options",
    "register",
    "login-options",
    "login",
    "status",
    "logout",
  ]),
  setup: hex.optional(),
  id: hex.optional(),
  response: z.record(z.string(), z.unknown()).optional(),
});
let windowStart = 0,
  attempts = 0;
export default defineEventHandler(async (event) => {
  const now = Date.now();
  if (now - windowStart >= 60000) {
    windowStart = now;
    attempts = 0;
  }
  if (++attempts > 20) throw createError({ statusCode: 429 });
  setHeader(event, "Cache-Control", "no-store");
  if (
    getHeader(event, "host") !== "localhost:3000" ||
    getHeader(event, "origin") !== "http://localhost:3000" ||
    getHeader(event, "sec-fetch-site") !== "same-origin" ||
    getHeader(event, "x-owner-request") !== "1" ||
    getHeader(event, "content-type") !== "application/json" ||
    getHeader(event, "transfer-encoding") ||
    !/^[0-9]{1,5}$/.test(getHeader(event, "content-length") ?? "") ||
    Number(getHeader(event, "content-length")) > 16384
  )
    throw createError({ statusCode: 403 });
  const body = input.parse(await readBody(event));
  startup();
  const db = await connection();
  const options = {
    httpOnly: true,
    sameSite: "strict" as const,
    path: "/api/owner",
    maxAge: 900,
  };
  let browser = getCookie(event, "owner-browser");
  if (!browser || !hex.safeParse(browser).success) {
    browser = randomBytes(32).toString("hex");
    setCookie(event, "owner-browser", browser, options);
  }
  try {
    const session = getCookie(event, "owner-session");
    if (body.action === "status") return await ownerSession(db, session);
    if (body.action === "logout") {
      if (session) await ownerLogout(db, session);
      deleteCookie(event, "owner-session", { path: "/api/owner" });
      return { signedOut: true };
    }
    if (body.action === "register") {
      await enrollOwner(
        db,
        body.setup,
        body.id,
        browser,
        body.response as unknown as RegistrationResponseJSON,
      );
      return { registered: true };
    }
    if (body.action === "login") {
      const token = await ownerLogin(
        db,
        body.id,
        browser,
        body.response as unknown as AuthenticationResponseJSON,
      );
      setCookie(event, "owner-session", token, options);
      return { role: "OWNER" };
    }
    if (body.action === "register-options") {
      const { createHash } = await import("node:crypto");
      const token = hex.parse(body.setup);
      const allowed = await db.query(
        "SELECT 1 FROM owner_enrollment WHERE token_hash=$1 AND NOT consumed AND expires_at>clock_timestamp() AND NOT EXISTS(SELECT 1 FROM owner_credentials)",
        [createHash("sha256").update(token).digest("hex")],
      );
      if (allowed.rowCount !== 1) throw Error("ENROLLMENT_UNAVAILABLE");
      const challenge = await issueOwnerChallenge(db, "REGISTER", browser);
      const generated = await registrationOptions(
        new Uint8Array(randomBytes(32)),
      );
      return {
        id: challenge.id,
        options: { ...generated, challenge: challenge.challenge },
      };
    }
    const row = (
      await db.query(
        "SELECT credential_id,public_key,counter FROM owner_credentials WHERE owner='owner' AND NOT revoked",
      )
    ).rows[0];
    if (!row) throw Error("Owner unavailable");
    const challenge = await issueOwnerChallenge(db, "AUTHENTICATE", browser);
    const generated = await authenticationOptions({
      id: row.credential_id,
      publicKey: new Uint8Array(row.public_key),
      counter: Number(row.counter),
    });
    return {
      id: challenge.id,
      options: { ...generated, challenge: challenge.challenge },
    };
  } catch (error) {
    throw createError({
      statusCode: 401,
      statusMessage: "Owner authentication unavailable",
      data: {
        code:
          error instanceof Error && error.message === "ENROLLMENT_UNAVAILABLE"
            ? "ENROLLMENT_UNAVAILABLE"
            : "OWNER_AUTH_FAILED",
      },
    });
  } finally {
    await db.end();
  }
});
