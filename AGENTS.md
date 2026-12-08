# Pigment

- Use Bun. Install with `bun install --frozen-lockfile`. Verify with `bun run test` and `bun run build`.
- For UI verification in Orumai, run `"$ORUMAI_BROWSER" open "$ORUMAI_SESSION_URL"` and use the managed browser for WebGPU rendering. The runner launches full Chrome and cleans up the session.
- Read the Agent Browser guide with `"$ORUMAI_BROWSER" skills list` and `"$ORUMAI_BROWSER" skills get core`. For local work outside the runner, use `bun run agent-browser` with a dedicated session and a full Chrome executable. If a managed runner session is unavailable, report that visual verification could not run.
