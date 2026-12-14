# Pigment DevTools

The published `@orumai/devtools` dependency provides `oru`, Oxlint, Agent Browser
and Agent Desktop. Use `bun run oru` from the project root to run the pinned
version. [oru.config.ts](../oru.config.ts) defines the project-specific checks.

## Everyday checks

Run `bun run orumai:setup` to install from the frozen lockfile. Run
`bun run orumai:verify` to reproduce runner verification locally.

| Command | What it checks |
| --- | --- |
| `oru format --check` | Bun formatting for application code, tests, the Worker, the session launcher and configuration |
| `oru check` | Separate Bun type checks for the app with WebGPU and for the Cloudflare Worker |
| `oru lint` | Oxlint with warnings treated as failures |
| `oru test` | Bun tests with per-file isolation |
| `bun run build:app` | Vite client and Worker build in `.cloudflare/output/` |

`oru verify` runs these in order. Use `oru format` to apply formatting.
The standalone `bun run build` includes the type checks. Use `bun run preview`
to view a local Vite build. Pigment deploys directly to Cloudflare through
`bun run deploy`. The verification commands do not publish.

## Browser checks

The runner starts [the session launcher](../tools/runner-session.ts) and opens
the editor in full Chrome with WebGPU. `oru browser` uses the runner's existing
session. Start with `oru browser snapshot -i`. For rendering changes, run the
following in the managed session.

```sh
bun run oru browser open "${ORUMAI_SESSION_URL%/}/test/gpu.html"
bun run oru browser wait 'body[data-status="passed"], body[data-status="failed"]'
bun run oru browser get text '#summary'
```

Check for `PASS` and inspect `#details` on failure. For local work, use
`bun run dev` and the URL printed by Vite. Run `bun run oru browser guide`
for local session setup. Use full Chrome with `AGENT_BROWSER_EXECUTABLE_PATH`
and `AGENT_BROWSER_WEBGPU=1`. Close only a local session you started.

## Checklist for another repository

1. Record the current test count, build artifacts, generated files and runner
   hooks. Check whether the deployment target is Cloudflare or a Void platform.
2. Pin DevTools as a development dependency. Keep the existing package manager
   and frozen setup until a deliberate change is tested. Replace any direct
   browser dependency after checking its consumers.
3. Map custom checks and test isolation in `oru.config.ts`. Append the build
   step without repeating earlier checks. Scope formatting to maintained files.
   Review formatting separately from code and configuration changes.
4. Set `orumai:verify` explicitly. Existing runner scripts are preserved by
   `oru init`. Keep the session and deployment hooks intact.
5. Verify a clean install and compare the test count. Check `oru commands --json`,
   exercise the managed browser and run the project's deployment dry run.
