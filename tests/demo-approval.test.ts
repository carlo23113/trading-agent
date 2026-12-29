import { expect, it } from "vitest";
import { verifyApproval } from "../packages/trading-domain/demo-approval";
import { syntheticApproval } from "./demo-approval.fixture";

const now = 1800000001000;
const { pins, approve } = syntheticApproval(now);
it("requires two independent authorities over the exact same terms", () => {
  const proof = approve();
  expect(verifyApproval(proof, pins, 1, now)).toEqual(proof);
  expect(() =>
    verifyApproval(proof, { ...pins, risk: pins.owner }, 1, now),
  ).toThrow();
  expect(() =>
    verifyApproval(
      { ...proof, riskSignature: proof.ownerSignature },
      pins,
      1,
      now,
    ),
  ).toThrow();
  expect(() =>
    verifyApproval(
      {
        ...proof,
        ownerSignature: approve({ quantity: "0.05" }).ownerSignature,
      },
      pins,
      1,
      now,
    ),
  ).toThrow();
  expect(() => verifyApproval(proof, pins, 2, now)).toThrow();
  expect(() => verifyApproval(proof, pins, 1, now + 5000)).toThrow();
});
it("requires the exact pinned broker suffix", () => {
  const demo = syntheticApproval(now, "XAUUSDm");
  const proof = demo.approve();
  expect(verifyApproval(proof, demo.pins, 1, now)).toEqual(proof);
  for (const symbol of ["XAUUSD", "XAUUSDM", "XAUUSDm.extra"]) {
    expect(() =>
      verifyApproval(demo.approve({ symbol }), demo.pins, 1, now),
    ).toThrow();
  }
});
it.each([
  { mode: "LIVE" },
  { symbol: "XAUUSDm" },
  { identityHash: "f".repeat(64) },
  { policyHash: "0".repeat(64) },
  { session: "0".repeat(64) },
  { specVersion: "0".repeat(64) },
  { quantity: "0.11" },
  { reservedLoss: "11.99" },
  { marginLimit: "99" },
  { stopLoss: "100" },
  { issuedAt: now + 1 },
  { expiresAt: now + 30001 },
])("rejects incompatible signed terms %o", (change) => {
  expect(() => verifyApproval(approve(change), pins, 1, now)).toThrow();
});
it.each([
  { source: "LIVE_BROKER" },
  { verifiedFlat: false },
  { reconciled: false },
  { calendarClear: false },
  { protectionSupported: false },
  { quotedAt: now - 3001 },
  { accountAt: now + 1 },
  { remainingAggregate: "11" },
  { remainingDaily: "11" },
  { remainingPeak: "11" },
  { equity: "4799.99" },
  { rewardBeforeCosts: "24.99" },
  { freeMargin: "620.99" },
])("blocks unsafe signed evidence %o", (change) => {
  expect(() => verifyApproval(approve({}, change), pins, 1, now)).toThrow();
});

it.each([
  { role: "VIEWER" },
  { mfa: false },
  { subject: "a".repeat(64) },
  { authenticatedAt: now + 1 },
  { expiresAt: now },
  { expiresAt: now + 59001 },
  { source: "DEMO_BROKER" },
])("rejects invalid signed owner authentication %o", (auth) => {
  expect(() => verifyApproval(approve({}, {}, auth), pins, 1, now)).toThrow();
});
it("rejects issuer substitution, missing proofs and cross-intent replay", () => {
  const proof = approve();
  for (const issuer of [
    pins.owner,
    pins.risk,
    syntheticApproval(now).pins.issuer,
  ]) {
    expect(() => verifyApproval(proof, { ...pins, issuer }, 1, now)).toThrow();
  }
  for (const issuerSignature of [
    undefined,
    proof.ownerSignature,
    approve({ intentId: "f".repeat(64) }).issuerSignature,
  ]) {
    expect(() =>
      verifyApproval({ ...proof, issuerSignature }, pins, 1, now),
    ).toThrow();
  }
  const short = approve({}, {}, { expiresAt: now + 100 });
  expect(verifyApproval(short, pins, 1, now + 99)).toEqual(short);
  expect(() => verifyApproval(short, pins, 1, now + 100)).toThrow(
    "Invalid owner authentication",
  );
  expect(() =>
    verifyApproval(
      { ...short, ownerSignature: proof.ownerSignature },
      pins,
      1,
      now,
    ),
  ).toThrow();
});
