# Pigment

- Use Bun. Install with `bun run orumai:setup` and verify with `bun run oru verify` at the repo root. Use `bun run oru commands --json` for the available commands. See [DevTools](docs/devtools.md) for the check order and migration checklist.
- Use `bun run oru format` to write formatting changes. Keep generated fonts, licensed assets and standalone experiments outside the app's format and lint scope.
- Start browser testing with `bun run oru browser guide`. In Orumai the editor is already open. Run `bun run oru browser snapshot -i` and use the managed Chrome session for WebGPU. The runner owns the browser and cleans it up. If the managed session is unavailable, report the missing visual coverage.
- For local browser tests, use full Chrome with WebGPU and the checkout's dedicated `oru browser` session. For renderer changes, check `/pigment/test/gpu.html` and report the result from `#summary`. Use `bun run oru desktop guide` for local desktop testing.
- Use `bun run deploy:check` to inspect a Cloudflare deployment without publishing.
