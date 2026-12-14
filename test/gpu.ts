import { affineSuite } from "./affine-gpu";
import { defaultFont } from "../src/font";
import { paintSuite } from "./paint-gpu";
import { shapesSuite } from "./shapes-gpu";
import { strokeSuite } from "./stroke-gpu";
import { verifyGradientRendering } from "./gradient-rendering";
import { verifyImageFillRendering } from "./image-fill-rendering";
import { verifyGlassRendering } from "./glass-rendering";
import { verifyFrameClipRendering } from "./frame-clip-rendering";
import { verifyTextRendering } from "./text-rendering";
import { verifyIconRendering } from "./icon-rendering";
import { verifySlugRendering } from "./slug-rendering";
import { verifySlugCacheRendering } from "./slug-cache-rendering";
import { verifySlugDirectRendering } from "./slug-direct-rendering";
import {
  ABSOLUTE_TOLERANCE,
  RELATIVE_TOLERANCE,
  runGpuSuite,
} from "./gpu-utils";
import type { GpuResult } from "./gpu-utils";

const summary = document.querySelector<HTMLParagraphElement>("#summary")!;
const details = document.querySelector<HTMLPreElement>("#details")!;

async function verify(): Promise<GpuResult[]> {
  if (!navigator.gpu)
    throw new Error("WebGPU is unavailable; GPU verification did not run.");
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter)
    throw new Error(
      "No WebGPU adapter is available; GPU verification did not run.",
    );
  const device = await adapter.requestDevice();
  try {
    const results: GpuResult[] = [];
    for (const suite of [affineSuite, paintSuite, shapesSuite, strokeSuite]) {
      summary.textContent = `Running ${suite.name.toLowerCase()} on the GPU…`;
      results.push(await runGpuSuite(device, suite));
    }
    summary.textContent =
      "Checking gradients, paint swatches, text, and icons on the canvas…";
    await verifyGradientRendering();
    summary.textContent =
      "Checking image fills, cropping, opacity, and painter order…";
    await verifyImageFillRendering();
    summary.textContent =
      "Checking liquid-glass backdrop sampling, refraction, opacity, and painter order…";
    await verifyGlassRendering();
    const faces = await document.fonts.load(defaultFont(14), "Pigment");
    if (!faces.length)
      throw new Error(
        "The bundled UI font is missing from the text rendering test.",
      );
    summary.textContent =
      "Checking rounded frame clipping, nesting, and compositing…";
    await verifyFrameClipRendering();
    await verifyTextRendering();
    await verifyIconRendering();
    summary.textContent =
      "Checking Slug GPU path coverage, clipping, opacity, and painter order…";
    await verifySlugRendering();
    await verifySlugCacheRendering();
    summary.textContent =
      "Checking direct Slug coverage, transforms, transient geometry, and GPU timing…";
    await verifySlugDirectRendering();
    return results;
  } finally {
    device.destroy();
  }
}

verify()
  .then((results) => {
    const count = results.reduce((sum, result) => sum + result.cases, 0);
    const failures = results.flatMap((result) =>
      result.failures.map((failure) => `${result.name}: ${failure}`),
    );
    const maxError = Math.max(...results.map((result) => result.maxError));
    document.body.dataset.status = failures.length ? "failed" : "passed";
    document.body.dataset.cases = String(count);
    document.body.dataset.maxError = String(maxError);
    summary.textContent = failures.length
      ? `FAIL: ${failures.length} component comparisons failed across ${count} cases.`
      : `PASS: ${count} CPU / GPU cases agree within tolerance. Canvas gradient, image fill, glass, frame clipping, swatch, text, icon, Slug mask/direct and path-cache checks passed.`;
    details.textContent = [
      ...results.map(
        (result) =>
          `${result.name}: ${result.cases} cases, maximum absolute error ${result.maxError}`,
      ),
      "",
      `Tolerance per component: ${ABSOLUTE_TOLERANCE} + ${RELATIVE_TOLERANCE} × |CPU result|`,
      "Inputs were quantized to f32 before both evaluations.",
      "Tests use the same WGSL helpers as the renderer and read results back from the GPU.",
      "These finite comparisons are not a proof of equivalence.",
      ...failures,
    ].join("\n");
    if (failures.length) console.error(details.textContent);
  })
  .catch((error: unknown) => {
    document.body.dataset.status = "failed";
    summary.textContent = "FAIL: GPU verification could not complete.";
    details.textContent =
      error instanceof Error ? error.message : String(error);
    console.error(error);
  });
