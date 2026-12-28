export default defineNuxtConfig({
  compatibilityDate: "2025-07-01",
  devtools: { enabled: false },
  typescript: { strict: true },
  runtimeConfig: { apiOrigin: "http://127.0.0.1:3100" },
  app: { head: { title: "Gold / System overview", htmlAttrs: { lang: "en" } } },
});
