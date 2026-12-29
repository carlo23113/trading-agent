import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
  type WebAuthnCredential,
} from "@simplewebauthn/server";

// Fixed local relying party. Persistent enrollment and challenge consumption
// must be implemented before mounting any route.
export const ownerOrigin = "http://localhost:3000";
export const ownerRP = "localhost";
export const ownerChallengeMs = 60000;

export function registrationOptions(userID: Uint8Array<ArrayBuffer>) {
  if (userID.length !== 32) throw Error("Invalid owner identifier");
  return generateRegistrationOptions({
    rpName: "Trading Agent Owner",
    rpID: ownerRP,
    userName: "owner",
    userID,
    timeout: ownerChallengeMs,
    attestationType: "none",
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "required",
    },
  });
}

export function authenticationOptions(credential: WebAuthnCredential) {
  return generateAuthenticationOptions({
    rpID: ownerRP,
    timeout: ownerChallengeMs,
    userVerification: "required",
    allowCredentials: [{ id: credential.id }],
  });
}

export function verifyRegistration(
  response: RegistrationResponseJSON,
  challenge: string,
) {
  return verifyRegistrationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: ownerOrigin,
    expectedRPID: ownerRP,
    requireUserVerification: true,
  });
}

export function verifyAuthentication(
  response: AuthenticationResponseJSON,
  challenge: string,
  credential: WebAuthnCredential,
) {
  return verifyAuthenticationResponse({
    response,
    expectedChallenge: challenge,
    credential,
    expectedOrigin: ownerOrigin,
    expectedRPID: ownerRP,
    requireUserVerification: true,
  });
}
