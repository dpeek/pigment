# Pigment container render spike

The spike renders a fixed 960 × 540 frame with the Pigment WebGPU renderer. It exercises a rounded clip, a decoded PNG image fill, bundled outline fonts, a vector icon, a gradient, and liquid glass. It reads back a render texture and encodes the pixels to PNG in Chromium.

The browser and renderer stay alive for subsequent requests. The `Server-Timing` header reports browser startup and renderer initialization on the first request, plus render and texture readback on each request. The render duration includes PNG encoding. The container runs Chromium as root with Chromium's sandbox disabled. On Cloudflare, the container has outbound internet disabled and the Worker forwards authenticated requests for the bundled fixture.

## Validation results

On 11 December 2026, a temporary Worker in front of a Cloudflare `standard-2` container returned the fixture as `image/png` using Chromium 156 with SwiftShader. Unauthenticated requests for the render and fixture returned 404.

| Request | Samples | Median | Range |
| --- | ---: | ---: | ---: |
| First render in a fresh container | 3 | 12.55 s | 6.17–31.95 s |
| Render with the browser and renderer running | 15 | 0.94 s | 0.75–1.97 s |

Times include downloading the complete PNG. The slowest request spent 25.0 s waiting for container readiness. All 18 hosted PNGs matched the local Linux SwiftShader PNG byte for byte. Against the same fixture rendered on Apple Metal, the normalized root-mean-square pixel difference was 0.33%. These measurements represent one fixture and sequential requests.

## Run locally

From the repository root, build the browser fixture and start the Linux container.

```sh
bun install --frozen-lockfile
bun run vite build --config tools/render-spike/vite.config.ts
docker build --platform linux/amd64 -t pigment-render-spike:local tools/render-spike
docker run --rm --platform linux/amd64 -p 127.0.0.1:8080:8080 pigment-render-spike:local
```

In another shell, call the same endpoint for the cold and warm samples.

```sh
curl -fsS -D - -o frame.png -w '%{time_total}\n' http://127.0.0.1:8080/render.png
```

## Run on Cloudflare

Use a new Worker name and an ephemeral `SPIKE_TOKEN` in a JSON secrets file stored outside the repo. The account needs Workers and Containers access. Build the browser fixture first, then run these commands from this directory.

```sh
export PIGMENT_SPIKE_NAME=pigment-render-spike-unique-name
../../node_modules/.bin/vite build --mode hosted
../../node_modules/.bin/cf deploy --prebuilt --secrets-file /path/to/secrets.json
```

Send `Authorization: Bearer <SPIKE_TOKEN>` to `/render.png?run=1` on the deployed Worker. Alternate between `run=1`, `run=2`, and `run=3` to get independent container starts. Each container uses `standard-2` and idles out after 45 seconds. The Worker also reports the time spent waiting for the container to be ready.

Set `PIGMENT_SPIKE_IMAGE_TAG` to the image and tag reported by deployment, then remove the temporary resources.

```sh
../../node_modules/.bin/cf workers delete "$PIGMENT_SPIKE_NAME" --delete-containers --force
../../node_modules/.bin/cf containers images delete "$PIGMENT_SPIKE_IMAGE_TAG" --force
```
