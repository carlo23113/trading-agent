import { generateKeyPairSync, sign } from "node:crypto";
import { approvalBytes } from "../packages/trading-domain/demo-approval";

export function syntheticApproval(now: number, symbol = "XAUUSD.demo") {
  const owner = generateKeyPairSync("ed25519"),
    issuer = generateKeyPairSync("ed25519"),
    risk = generateKeyPairSync("ed25519");
  const scope = {
    mode: "DEMO",
    accountId: "demo-1",
    identityHash: "a".repeat(64),
    symbol,
    session: "b".repeat(64),
    magic: 8101,
    policyHash: "c".repeat(64),
    specVersion: "d".repeat(64),
  };
  const pins = {
    ...scope,
    issuer: issuer.publicKey
      .export({ format: "der", type: "spki" })
      .toString("hex"),
    subject: "e".repeat(64),
    maxLots: "0.1",
    minFreeMargin: "500",
    maxLoss: "25",
    maxMargin: "150",
    owner: owner.publicKey
      .export({ format: "der", type: "spki" })
      .toString("hex"),
    risk: risk.publicKey
      .export({ format: "der", type: "spki" })
      .toString("hex"),
  };
  const intent = {
    ...scope,
    operation: "OPEN",
    intentId: "1".repeat(64),
    snapshotId: "2".repeat(64),
    candidateId: "3".repeat(64),
    riskCheckId: "4".repeat(64),
    stopEpoch: 1,
    issuedAt: now,
    expiresAt: now + 5000,
    side: "BUY",
    quantity: "0.1",
    entryMin: "99.95",
    entryMax: "100.05",
    stopLoss: "99",
    takeProfit: "103",
    totalCosts: "1",
    reservedLoss: "12",
    marginLimit: "120",
  };
  const assessment = {
    source: "SYNTHETIC",
    currency: "USD",
    verifiedFlat: true,
    calendarClear: true,
    reconciled: true,
    protectionSupported: true,
    quotedAt: now - 50,
    accountAt: now - 50,
    equity: "10000",
    freeMargin: "10000",
    lossBeforeCosts: "11",
    rewardBeforeCosts: "25",
    requiredMargin: "100",
    remainingDaily: "100",
    remainingPeak: "300",
    remainingAggregate: "50",
  };
  const authentication = {
    source: "SYNTHETIC",
    role: "OWNER",
    mfa: true,
    subject: pins.subject,
    authenticatedAt: now - 1000,
    expiresAt: now + 59000,
  };
  function approve(
    changes: Partial<typeof intent> = {},
    observations: Partial<typeof assessment> = {},
    auth: Partial<typeof authentication> = {},
  ) {
    const payload = {
      authentication: { ...authentication, ...auth },
      intent: { ...intent, ...changes },
      assessment: { ...assessment, ...observations },
    };
    return {
      ...payload,
      issuerSignature: sign(
        null,
        approvalBytes("issuer", { ...payload, owner: pins.owner }),
        issuer.privateKey,
      ).toString("hex"),
      ownerSignature: sign(
        null,
        approvalBytes("owner", payload),
        owner.privateKey,
      ).toString("hex"),
      riskSignature: sign(
        null,
        approvalBytes("risk", payload),
        risk.privateKey,
      ).toString("hex"),
    };
  }
  return { pins, approve };
}
