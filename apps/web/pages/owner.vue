<script setup lang="ts">
import {
  startRegistration,
  startAuthentication,
} from "@simplewebauthn/browser";
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
const setup = ref("");
const message = ref(
  "Use localhost:3000. Owner authentication does not enable trading.",
);
const busy = ref(false);
async function call<T>(body: Record<string, unknown>) {
  return await $fetch<T>("/api/owner/action", {
    method: "POST",
    headers: { "x-owner-request": "1" },
    body,
    retry: 0,
  });
}
async function act(action: string) {
  busy.value = true;
  try {
    if (action === "register") {
      const begin = await call<{
        id: string;
        options: PublicKeyCredentialCreationOptionsJSON;
      }>({ action: "register-options", setup: setup.value });
      const response = await startRegistration({ optionsJSON: begin.options });
      await call({
        action: "register",
        id: begin.id,
        setup: setup.value,
        response,
      });
      setup.value = "";
      message.value = "Passkey registered. Sign in to start an owner session.";
    } else if (action === "login") {
      const begin = await call<{
        id: string;
        options: PublicKeyCredentialRequestOptionsJSON;
      }>({ action: "login-options" });
      const response = await startAuthentication({
        optionsJSON: begin.options,
      });
      await call({ action: "login", id: begin.id, response });
      message.value = "Owner signed in. Trading remains disabled.";
    } else {
      await call({ action });
      message.value =
        action === "logout" ? "Signed out." : "Owner session verified.";
    }
  } catch (error) {
    const failure = error as { data?: { data?: { code?: string } } };
    message.value =
      failure.data?.data?.code === "ENROLLMENT_UNAVAILABLE"
        ? "Enrollment token is invalid, expired, or already used. If no owner is registered, rerun the local setup command and use its new token within five minutes."
        : "Authentication unavailable. Check enrollment, origin and passkey verification.";
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <main>
    <h1>Owner sign-in</h1>
    <p role="status">{{ message }}</p>
    <button :disabled="busy" @click="act('login')">Sign in with passkey</button>
    <button :disabled="busy" @click="act('status')">Check session</button>
    <button :disabled="busy" @click="act('logout')">Sign out</button>
    <details>
      <summary>First owner setup</summary>
      <p>Use the private five-minute token from the local setup command.</p>
      <label
        >Enrollment token
        <input
          v-model="setup"
          type="password"
          autocomplete="off"
          maxlength="64"
      /></label>
      <button :disabled="busy || setup.length !== 64" @click="act('register')">
        Register passkey
      </button>
    </details>
  </main>
</template>
