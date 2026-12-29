import { createPublicKey, verify } from "node:crypto";
import { z } from "zod";
import { digest } from "./market";
import { D } from "./risk";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const amount = z
  .string()
  .regex(/^(0|[1-9]\d{0,13})(\.\d{1,10})?$/)
  .refine((v) => new D(v).gt(0));
const time = z.int().positive();
const binding = {
  accountId: z.literal("demo-1"),
  mode: z.literal("DEMO"),
  identityHash: hash,
  symbol: z.enum(["XAUUSD", "XAUUSD.demo", "XAUUSDm"]),
  policyHash: hash,
  specVersion: hash,
  magic: z.int().positive().max(2147483647),
  session: hash,
};
const publicKey = z.string().regex(/^302a300506032b6570032100[a-f0-9]{64}$/);
export const Pins = z
  .strictObject({
    ...binding,
    owner: publicKey,
    subject: hash,
    issuer: publicKey,
    risk: publicKey,
    maxLoss: amount,
    minFreeMargin: amount,
    maxLots: amount,
    maxMargin: amount,
  })
  .refine((p) => new Set([p.owner, p.risk, p.issuer]).size === 3);
const intent = z.strictObject({
  ...binding,
  operation: z.literal("OPEN"),
  intentId: hash,
  snapshotId: hash,
  candidateId: hash,
  riskCheckId: hash,
  stopEpoch: z.int().positive(),
  issuedAt: time,
  expiresAt: time,
  side: z.enum(["BUY", "SELL"]),
  quantity: amount,
  entryMin: amount,
  entryMax: amount,
  stopLoss: amount,
  takeProfit: amount,
  totalCosts: amount,
  reservedLoss: amount,
  marginLimit: amount,
});
const assessment = z.strictObject({
  source: z.literal("SYNTHETIC"),
  currency: z.literal("USD"),
  verifiedFlat: z.literal(true),
  calendarClear: z.literal(true),
  reconciled: z.literal(true),
  protectionSupported: z.literal(true),
  quotedAt: time,
  accountAt: time,
  equity: amount,
  freeMargin: amount,
  lossBeforeCosts: amount,
  rewardBeforeCosts: amount,
  requiredMargin: amount,
  remainingDaily: amount,
  remainingPeak: amount,
  remainingAggregate: amount,
});
const signature = z.string().regex(/^[a-f0-9]{128}$/);
export const ownerFreshMs = 60000;
const authentication = z.strictObject({
  source: z.literal("SYNTHETIC"),
  role: z.literal("OWNER"),
  mfa: z.literal(true),
  subject: hash,
  authenticatedAt: time,
  expiresAt: time,
});
export const Approval = z.strictObject({
  authentication,
  issuerSignature: signature,
  intent,
  assessment,
  ownerSignature: signature,
  riskSignature: signature,
});

// Distinct domains prevent reusing a risk attestation as operator consent.
export function approvalBytes(
  role: "owner" | "risk" | "issuer",
  payload: unknown,
) {
  return Buffer.from(
    "demo-reservation-v2/" + role + "/" + digest(payload),
    "ascii",
  );
}

export function verifyApproval(
  raw: unknown,
  config: unknown,
  epoch: number,
  now: number,
) {
  const pins = Pins.parse(config);
  const approval = Approval.parse(raw);
  const { intent: i, assessment: a } = approval;
  const scope = z.object(binding);
  if (
    digest(scope.parse(i)) !== digest(scope.parse(pins)) ||
    i.stopEpoch !== epoch
  )
    throw Error("Wrong demo scope");
  if (
    !Number.isSafeInteger(now) ||
    i.issuedAt > now ||
    now >= i.expiresAt ||
    i.expiresAt - i.issuedAt > 30000 ||
    [a.accountAt, a.quotedAt].some((t) => t > i.issuedAt || now - t > 3000)
  )
    throw Error("Expired demo approval");
  const auth = approval.authentication;
  if (
    auth.subject !== pins.subject ||
    auth.authenticatedAt > i.issuedAt ||
    auth.expiresAt <= now ||
    auth.expiresAt - auth.authenticatedAt > ownerFreshMs
  )
    throw Error("Invalid owner authentication");
  const payload = { intent: i, assessment: a, authentication: auth };
  for (const role of ["issuer", "owner", "risk"] as const) {
    const key = createPublicKey({
      key: Buffer.from(pins[role], "hex"),
      type: "spki",
      format: "der",
    });
    const proof =
      role === "issuer"
        ? approval.issuerSignature
        : role === "owner"
          ? approval.ownerSignature
          : approval.riskSignature;
    if (
      key.asymmetricKeyType !== "ed25519" ||
      !verify(
        null,
        approvalBytes(
          role,
          role === "issuer" ? { ...payload, owner: pins.owner } : payload,
        ),
        key,
        Buffer.from(proof, "hex"),
      )
    )
      throw Error("Invalid demo authorization");
  }
  const low = new D(i.entryMin),
    high = new D(i.entryMax);
  const [below, above] =
    i.side === "BUY" ? [i.stopLoss, i.takeProfit] : [i.takeProfit, i.stopLoss];
  const worstLoss = new D(a.lossBeforeCosts).plus(i.totalCosts);
  const capacity = D.min(
    new D(a.equity).div(400),
    pins.maxLoss,
    a.remainingDaily,
    a.remainingPeak,
    a.remainingAggregate,
  );
  if (
    !low.gt(below) ||
    high.lt(low) ||
    !high.lt(above) ||
    new D(i.quantity).gt(pins.maxLots) ||
    worstLoss.gt(i.reservedLoss) ||
    capacity.lt(i.reservedLoss) ||
    new D(a.rewardBeforeCosts).minus(i.totalCosts).lt(worstLoss.times(2)) ||
    new D(a.requiredMargin).gt(i.marginLimit) ||
    new D(i.marginLimit).gt(pins.maxMargin) ||
    D.min(a.freeMargin, a.equity)
      .minus(i.marginLimit)
      .minus(i.totalCosts)
      .lt(pins.minFreeMargin)
  )
    throw Error("Demo risk capacity exceeded");
  return approval;
}
