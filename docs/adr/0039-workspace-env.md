# 0039. Resolve application configuration from the workspace

Locate the nearest ancestor containing pnpm-workspace.yaml and load its root .env. Nuxt runs from apps/web in development, so current-directory dotenv discovery omitted the application configuration on owner routes. Nested .env files are ignored by this loader. Existing validation and environment precedence remain unchanged. Fail outside a workspace.
