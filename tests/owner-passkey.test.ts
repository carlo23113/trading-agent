import { expect, it } from "vitest";
import {
  registrationOptions,
  authenticationOptions,
  verifyAuthentication,
} from "../packages/trading-domain/owner-passkey";

it("requires user verification for local owner enrollment and login", async () => {
  const options = await registrationOptions(new Uint8Array(32).fill(1));
  expect(options.rp.id).toBe("localhost");
  expect(options.authenticatorSelection?.userVerification).toBe("required");
  expect(options.authenticatorSelection?.residentKey).toBe("required");
  const credential = { id: "AQ", publicKey: new Uint8Array([1]), counter: 0 };
  const login = await authenticationOptions(credential);
  expect(login.userVerification).toBe("required");
  expect(login.challenge).not.toBe(options.challenge);
  await expect(
    verifyAuthentication(
      {
        id: "AQ",
        rawId: "AQ",
        type: "public-key",
        clientExtensionResults: {},
        response: {
          authenticatorData: "AQ",
          signature: "AQ",
          clientDataJSON: Buffer.from(
            JSON.stringify({
              type: "webauthn.get",
              challenge: login.challenge,
              origin: "https://untrusted.example",
            }),
          ).toString("base64url"),
        },
      },
      login.challenge,
      credential,
    ),
  ).rejects.toThrow();
});
