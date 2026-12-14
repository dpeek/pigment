import { createRenderer } from "../src/renderer";
import type { Renderer } from "../src/renderer";
import type { Affine2D } from "../src/core/geometry";
import { createMotion } from "../src/core/motion";
import { iconCatalog } from "../src/icons";
import { accordionHeaderHeight, createAccordion } from "../src/ui/accordion";
import type { UiIcon, UiOverlay } from "../src/ui";
import {
  editedGraphic,
  slugFixtures,
  strokeBenchmarkGraphic,
} from "./slug-fixtures";
import { loadFontSpecimen } from "./slug-font";
import type { FontSpecimen } from "./slug-font";
import { verifySlugRendering } from "./slug-rendering";
import { verifySlugCacheRendering } from "./slug-cache-rendering";
import { verifySlugDirectRendering } from "./slug-direct-rendering";

const element = <T extends HTMLElement>(id: string) =>
  document.getElementById(id)! as T;
const status = element<HTMLParagraphElement>("status");
const referenceCanvas = element<HTMLCanvasElement>("reference");
const slugCanvas = element<HTMLCanvasElement>("slug");
const directCanvas = element<HTMLCanvasElement>("direct");
const zoom = element<HTMLInputElement>("zoom");
const rotation = element<HTMLInputElement>("rotation");
const opacity = element<HTMLInputElement>("opacity");
const scene = {
  background: {
    type: "solid" as const,
    color: { r: 0.055, g: 0.08, b: 0.12, a: 1 },
  },
  children: [],
};
const ink = { r: 0.32, g: 0.7, b: 1, a: 0.5 };
const requestedRatio = Number(new URLSearchParams(location.search).get("dpr"));
const pixelRatio =
  requestedRatio === 1 || requestedRatio === 2
    ? requestedRatio
    : devicePixelRatio;
let reference: Renderer, slug: Renderer, direct: Renderer, font: FontSpecimen;
let panX = 0,
  panY = 0,
  selectedX = 0.125,
  selectedY = 0.065;
let queued = false,
  busy = false,
  rendering = false,
  rerender = false;
const backends = ["canvas", "slug", "slug-direct"] as const;
type Stats = ReturnType<Renderer["getStats"]>;

function reportError(error: unknown): void {
  status.textContent = error instanceof Error ? error.message : String(error);
  status.dataset.error = "true";
  document.body.dataset.status = "failed";
  console.error(error);
}

function transform(
  width: number,
  height: number,
  zoomValue = Number(zoom.value) / 100,
  rotationValue = Number(rotation.value),
): Affine2D {
  const angle = (rotationValue * Math.PI) / 180;
  const a = Math.cos(angle) * zoomValue,
    b = Math.sin(angle) * zoomValue;
  return {
    a,
    b,
    c: -b,
    d: a,
    tx: width / 2 - (a * width) / 2 + (b * height) / 2 + panX,
    ty: height / 2 - (b * width) / 2 - (a * height) / 2 + panY,
  };
}

function overlay(canvas: HTMLCanvasElement): UiOverlay {
  const width = canvas.clientWidth,
    height = canvas.clientHeight;
  const columns = 4,
    cellWidth = width / columns,
    cellHeight = 108;
  const size = Math.min(cellWidth - 26, 76);
  const matrix = transform(width, height);
  const color = { ...ink, a: Number(opacity.value) / 100 };
  const icons: UiIcon[] = slugFixtures.map((fixture, index) => ({
    source: { kind: "path", graphic: fixture.graphic },
    x: (index % columns) * cellWidth + (cellWidth - size) / 2,
    y: Math.floor(index / columns) * cellHeight + 18,
    width: size,
    height: size,
    color,
    transform: matrix,
  }));
  for (const [fontSize, baseline] of [
    [14, 360],
    [28, 402],
    [42, 458],
  ]) {
    const scale = fontSize / font.unitsPerEm;
    for (const glyph of font.glyphs)
      icons.push({
        source: { kind: "path", graphic: glyph.graphic },
        x: 18 + glyph.x * scale,
        y: baseline + glyph.y * scale,
        width: glyph.width * scale,
        height: glyph.height * scale,
        color,
        transform: matrix,
      });
  }
  return { rectangles: [], labels: [], icons };
}

function detail(source: HTMLCanvasElement, targetId: string): void {
  const target = element<HTMLCanvasElement>(targetId);
  target.width = Math.max(1, Math.round(target.clientWidth * devicePixelRatio));
  target.height = Math.round(target.clientHeight * devicePixelRatio);
  const context = target.getContext("2d")!;
  context.imageSmoothingEnabled = false;
  const sourceWidth = target.width / 6,
    sourceHeight = target.height / 6;
  const x = Math.max(
    0,
    Math.min(
      source.width - sourceWidth,
      selectedX * source.width - sourceWidth / 2,
    ),
  );
  const y = Math.max(
    0,
    Math.min(
      source.height - sourceHeight,
      selectedY * source.height - sourceHeight / 2,
    ),
  );
  context.drawImage(
    source,
    x,
    y,
    sourceWidth,
    sourceHeight,
    0,
    0,
    target.width,
    target.height,
  );
}

function gpuTime(stats: Stats): number | null {
  return stats.gpuTiming.available ? stats.gpuTiming.gpuMs : null;
}

function timingLabel(stats: Stats): string {
  const milliseconds = gpuTime(stats);
  return milliseconds === null
    ? `GPU ${stats.gpuTiming.available ? stats.gpuTiming.status : "unavailable"}`
    : `${milliseconds.toFixed(3)} ms GPU`;
}

async function render(): Promise<void> {
  queued = false;
  if (!reference || !slug || !direct || busy) return;
  if (rendering) {
    rerender = true;
    return;
  }
  rendering = true;
  try {
    const panes = [
      { id: "reference", renderer: reference, canvas: referenceCanvas },
      { id: "slug", renderer: slug, canvas: slugCanvas },
      { id: "direct", renderer: direct, canvas: directCanvas },
    ];
    for (const pane of panes) {
      pane.renderer.render(scene, overlay(pane.canvas));
      // Capture before yielding: presentation can clear the canvas's current
      // texture while asynchronous timestamp readback is pending.
      detail(pane.canvas, `${pane.id}-detail`);
    }
    await Promise.all(panes.map((pane) => pane.renderer.whenIdle()));
    for (const pane of panes) {
      const stats = pane.renderer.getStats();
      element(`${pane.id}-time`).textContent =
        `${stats.frameCpuMs.toFixed(2)} ms CPU · ${timingLabel(stats)}`;
      element(`${pane.id}-stats`).textContent = JSON.stringify(stats, null, 2);
    }
  } catch (error) {
    reportError(error);
  } finally {
    rendering = false;
    if (rerender) {
      rerender = false;
      schedule();
    }
  }
}

function schedule(): void {
  if (!queued) {
    queued = true;
    requestAnimationFrame(() => {
      void render();
    });
  }
}

function benchmarkOverlay(
  count: number,
  width: number,
  phase: "repeated" | "unique" | "edit" | "zoom",
  frame: number,
): UiOverlay {
  const columns = Math.ceil(Math.sqrt((count * width) / 480)),
    cell = width / columns;
  const shared =
    phase === "edit"
      ? editedGraphic(Math.sin(frame / 3) * 6)
      : slugFixtures[2].graphic;
  const icons: UiIcon[] = [];
  for (let index = 0; index < count; index++) {
    const graphic =
      phase === "unique"
        ? editedGraphic((index / Math.max(count - 1, 1)) * 12 - 6)
        : shared;
    const x = (index % columns) * cell + Math.sin(frame / 8) * 2,
      y = Math.floor(index / columns) * cell;
    const size = Math.max(2, cell - 2),
      scale = phase === "zoom" ? 1 + frame / 10 : 1;
    icons.push({
      source: { kind: "path", graphic },
      x,
      y,
      width: size,
      height: size,
      color: ink,
      transform: {
        a: scale,
        b: 0,
        c: 0,
        d: scale,
        tx: (1 - scale) * (x + size / 2),
        ty: (1 - scale) * (y + size / 2),
      },
    });
  }
  return { rectangles: [], icons, labels: [] };
}

const pause = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const quantile = (values: number[], percentile: number) =>
  [...values].sort((a, b) => a - b)[
    Math.min(values.length - 1, Math.floor(values.length * percentile))
  ];
const gpuSummary = (samples: number[], stats: Stats) => ({
  gpuTiming: stats.gpuTiming.available ? "timestamp-query" : "unavailable",
  gpuSamples: samples.length,
  warmMedianGpuMs: samples.length ? +quantile(samples, 0.5).toFixed(4) : null,
  warmP95GpuMs: samples.length ? +quantile(samples, 0.95).toFixed(4) : null,
});

async function benchmark(): Promise<void> {
  if (busy) return;
  busy = true;
  const button = element<HTMLButtonElement>("benchmark");
  button.disabled = true;
  const output = element<HTMLPreElement>("bench-results");
  const count = Number(element<HTMLSelectElement>("instances").value);
  const results: unknown[] = [];
  try {
    for (const backend of backends) {
      for (const phase of ["repeated", "unique", "edit", "zoom"] as const) {
        output.textContent = `Running ${backend}, ${phase}, ${count} instances…\n${JSON.stringify(results, null, 2)}`;
        await pause();
        const canvas = document.createElement("canvas");
        canvas.style.cssText =
          "position:fixed;left:-10000px;width:640px;height:480px";
        document.body.append(canvas);
        const errors: string[] = [];
        let renderer: Renderer | undefined;
        try {
          renderer = await createRenderer(
            canvas,
            (error) => errors.push(error.message),
            { pathBackend: backend, pixelRatio, gpuTiming: true },
          );
          // Fixture construction is outside the measured renderer submission interval.
          const initial = benchmarkOverlay(count, canvas.clientWidth, phase, 0);
          const coldStart = performance.now();
          renderer.render(scene, initial);
          const coldMs = performance.now() - coldStart;
          await renderer.whenIdle();
          const coldStats = renderer.getStats();
          const samples: number[] = [],
            gpuSamples: number[] = [];
          // Unique-path cold preparation can be expensive; keep a bounded sample count.
          for (let frame = 1; frame <= 20; frame++) {
            const next = benchmarkOverlay(
              count,
              canvas.clientWidth,
              phase,
              frame,
            );
            const start = performance.now();
            renderer.render(scene, next);
            samples.push(performance.now() - start);
            await renderer.whenIdle();
            const measured = gpuTime(renderer.getStats());
            if (measured !== null) gpuSamples.push(measured);
            await pause();
          }
          if (errors.length) throw new Error(errors.join("\n"));
          results.push({
            backend,
            phase,
            instances: count,
            viewport: "640 × 480",
            backingPixelRatio: pixelRatio,
            coldCpuMs: +coldMs.toFixed(3),
            coldGpuMs: gpuTime(coldStats),
            warmMedianCpuMs: +quantile(samples, 0.5).toFixed(3),
            warmP95CpuMs: +quantile(samples, 0.95).toFixed(3),
            ...gpuSummary(gpuSamples, renderer.getStats()),
            coldStats,
            finalStats: renderer.getStats(),
          });
        } finally {
          renderer?.destroy();
          canvas.remove();
        }
      }
    }
    output.textContent = `Equal 640 × 480 canvases; backing pixel ratio: ${pixelRatio}. CPU submission/preparation and GPU render-pass timestamps are separate measurements.\nGPU timestamps sum measured render passes, excluding uploads, queue gaps and presentation. Queue completion and timestamp readback are awaited between samples. Unsupported devices report GPU unavailable.\n${JSON.stringify(results, null, 2)}`;
  } catch (error) {
    output.textContent = `BENCHMARK FAILED: ${error instanceof Error ? error.message : String(error)}\n${JSON.stringify(results, null, 2)}`;
  } finally {
    busy = false;
    button.disabled = false;
    schedule();
  }
}

async function benchmarkMotion(): Promise<void> {
  if (busy) return;
  busy = true;
  const button = element<HTMLButtonElement>("motion-benchmark");
  button.disabled = true;
  const output = element("motion-bench-results");
  output.dataset.status = "running";
  const count = Number(element<HTMLSelectElement>("instances").value);
  const host = document.createElement("div"),
    canvas = document.createElement("canvas");
  host.style.cssText =
    "position:fixed;left:-10000px;top:0;width:640px;height:480px";
  canvas.style.cssText = "width:640px;height:480px";
  host.append(canvas);
  document.body.append(host);
  let time = 0;
  // Replay identical display timestamps and submit the same frame count for both phases.
  const motion = createMotion(
    () => {},
    () => time,
  );
  const accordion = createAccordion(host, {
    id: "motion-specimen",
    label: "Layers",
    icon: "layers",
    motion,
  });
  const errors: string[] = [];
  let renderer: Renderer | undefined;
  try {
    while (rendering) await pause();
    renderer = await createRenderer(
      canvas,
      (error) => errors.push(error.message),
      { pathBackend: "slug-direct", pixelRatio, gpuTiming: true },
    );
    accordion.update({
      x: 200,
      y: 220,
      width: 240,
      height: accordionHeaderHeight(),
    });
    const layers = [accordion.layer];
    const fixture = { ...benchmarkOverlay(count, 640, "repeated", 0), layers };
    const results = [];
    for (const phase of ["fixed", "rotating"]) {
      output.textContent = `Running ${phase} chevron over ${count} icons…`;
      const cpu: number[] = [],
        gpu: number[] = [],
        poses = new Set<number>();
      let before = renderer.getStats(),
        maskMisses = 0;
      for (let frame = 0; frame < 60; frame++) {
        await pause();
        time += 1000 / 60;
        const start = performance.now();
        if (phase === "rotating" && frame % 10 === 0)
          accordion.setExpanded(!accordion.expanded);
        motion.sample(time);
        layers[0] = accordion.layer;
        renderer.render(scene, fixture);
        const elapsed = performance.now() - start;
        await renderer.whenIdle();
        const stats = renderer.getStats();
        if (frame === 19) before = stats;
        if (frame < 20) continue;
        cpu.push(elapsed);
        const chevron = layers[0].icons.find(
          (icon) => icon.source === iconCatalog["chevron-down"],
        );
        if (!chevron) throw new Error("Accordion chevron is missing.");
        poses.add(chevron.transform?.b ?? 0);
        maskMisses += stats.raster.cacheMisses;
        const measured = gpuTime(stats);
        if (measured !== null) gpu.push(measured);
      }
      const after = renderer.getStats();
      if (errors.length) throw new Error(errors.join("\n"));
      if (phase === "rotating" && poses.size < 3)
        throw new Error("No intermediate chevron poses were sampled.");
      results.push({
        phase,
        frames: cpu.length,
        distinctChevronPoses: poses.size,
        warmMedianCpuMs: +quantile(cpu, 0.5).toFixed(3),
        warmP95CpuMs: +quantile(cpu, 0.95).toFixed(3),
        ...gpuSummary(gpu, after),
        maskMisses,
        geometryUploads:
          after.slug!.geometryUploads - before.slug!.geometryUploads,
        directInstanceUploadedBytes:
          after.slug!.instanceUploadedBytes -
          before.slug!.instanceUploadedBytes,
      });
    }
    output.textContent = JSON.stringify(
      {
        backend: "slug-direct",
        staticIcons: count,
        backingPixelRatio: pixelRatio,
        viewport: "640 × 480",
        warmupFramesPerPhase: 20,
        simulatedFrameStepMs: 1000 / 60,
        results,
      },
      null,
      2,
    );
    output.dataset.status = "complete";
  } catch (error) {
    output.textContent = `Motion benchmark failed. ${error instanceof Error ? error.message : String(error)}`;
    output.dataset.status = "failed";
  } finally {
    accordion.destroy();
    motion.destroy();
    renderer?.destroy();
    host.remove();
    busy = false;
    button.disabled = false;
    schedule();
  }
}

async function benchmarkStrokes(): Promise<void> {
  if (busy) return;
  busy = true;
  const button = element<HTMLButtonElement>("stroke-benchmark");
  button.disabled = true;
  const output = element<HTMLPreElement>("stroke-bench-results");
  const results: Array<Record<string, unknown>> = [];
  // Build and retain all source geometry before any timed interval. The 100
  // entries fit the renderer's byte budgets, at a fixed 72px regardless of
  // instance count or browser window width.
  const icons: UiIcon[] = Array.from({ length: 100 }, (_, index) => ({
    source: { kind: "path", graphic: strokeBenchmarkGraphic(index) },
    x: (index % 10) * 80 + 4,
    y: Math.floor(index / 10) * 80 + 4,
    width: 72,
    height: 72,
    color: ink,
  }));
  const initial: UiOverlay = { rectangles: [], labels: [], icons };
  const warmed: UiOverlay[] = Array.from({ length: 5 }, (_, frame) => ({
    rectangles: [],
    labels: [],
    icons: icons.map((icon) => ({ ...icon, x: icon.x + (frame + 1) * 0.1 })),
  }));
  try {
    for (const backend of backends)
      for (let trial = 1; trial <= 3; trial++) {
        output.textContent = `Running fixed-size strokes: ${backend}, trial ${trial}/3…\n${JSON.stringify(results, null, 2)}`;
        await pause();
        const canvas = document.createElement("canvas");
        canvas.style.cssText =
          "position:fixed;left:-10000px;width:800px;height:800px";
        document.body.append(canvas);
        const errors: string[] = [];
        let renderer: Renderer | undefined;
        try {
          renderer = await createRenderer(
            canvas,
            (error) => errors.push(error.message),
            { pathBackend: backend, pixelRatio, gpuTiming: true },
          );
          const start = performance.now();
          renderer.render(scene, initial);
          const coldCpuMs = performance.now() - start;
          await renderer.whenIdle();
          const cold = renderer.getStats();
          const warmSamples: number[] = [],
            gpuSamples: number[] = [];
          for (const next of warmed) {
            const warmStart = performance.now();
            renderer.render(scene, next);
            warmSamples.push(performance.now() - warmStart);
            await renderer.whenIdle();
            const measured = gpuTime(renderer.getStats());
            if (measured !== null) gpuSamples.push(measured);
            await pause();
          }
          const warm = renderer.getStats();
          if (errors.length) throw new Error(errors.join("\n"));
          if (
            warm.raster.iconMasks !== 0 ||
            warm.slug?.geometryUploads !== cold.slug?.geometryUploads
          ) {
            throw new Error(
              `${backend} stroke benchmark exceeded its cache budget; results would mix preparation and eviction`,
            );
          }
          results.push({
            backend,
            trial,
            instances: 100,
            logicalSizePx: 72,
            backingPixelRatio: pixelRatio,
            coldCpuMs: +coldCpuMs.toFixed(3),
            coldGpuMs: gpuTime(cold),
            coldPathPrepareMs: cold.slug
              ? +cold.slug.prepareMs.toFixed(3)
              : null,
            coldMaskEncodeMs: cold.slug
              ? +cold.slug.maskEncodeMs.toFixed(3)
              : null,
            preparedPaths: cold.slug?.preparedPaths ?? null,
            preparedCurves: cold.slug?.preparedCurves ?? null,
            geometryUploadedBytes: cold.slug?.uploadedBytes ?? null,
            geometryResidentBytes: cold.slug?.cachedGeometryBytes ?? null,
            coverageResidentBytes: cold.raster.cachedBytes,
            warmMedianCpuMs: +quantile(warmSamples, 0.5).toFixed(3),
            warmP95CpuMs: +quantile(warmSamples, 0.95).toFixed(3),
            ...gpuSummary(gpuSamples, warm),
            warmGeometryUploads:
              (warm.slug?.geometryUploads ?? 0) -
              (cold.slug?.geometryUploads ?? 0),
            warmMaskRenders:
              (warm.slug?.maskRenders ?? 0) - (cold.slug?.maskRenders ?? 0),
            finalFrameMaskMisses: warm.raster.iconMasks,
          });
        } finally {
          renderer?.destroy();
          canvas.remove();
        }
      }
    output.textContent = `Fixed workload: 100 unique stroked paths at 72 logical pixels in an 800 × 800 viewport; three fresh-renderer trials per backend.\nFixture creation and renderer/pipeline initialization are excluded. CPU geometry preparation and mask encoding are separate from GPU render-pass timestamps. Unsupported devices report GPU unavailable.\n${JSON.stringify(results, null, 2)}`;
  } catch (error) {
    output.textContent = `STROKE BENCHMARK FAILED: ${error instanceof Error ? error.message : String(error)}\n${JSON.stringify(results, null, 2)}`;
  } finally {
    busy = false;
    button.disabled = false;
    schedule();
  }
}

async function verify(): Promise<void> {
  if (busy) return;
  busy = true;
  const button = element<HTMLButtonElement>("verify");
  button.disabled = true;
  status.textContent =
    "Running GPU opacity, clipping, fill-rule, stroke and order checks…";
  try {
    // Direct checks temporarily block browser rasterization. Finish any live
    // comparison readback first, and keep interaction/benchmarks idle until done.
    while (rendering) await pause();
    await verifySlugRendering();
    await verifySlugCacheRendering();
    await verifySlugDirectRendering();
    status.textContent =
      "PASS: Slug mask/direct rendering and path-cache checks passed. Inspect edge details and benchmark before drawing performance conclusions.";
    delete status.dataset.error;
    document.body.dataset.status = "passed";
  } catch (error) {
    reportError(error);
  } finally {
    busy = false;
    button.disabled = false;
    schedule();
  }
}

async function start(): Promise<void> {
  font = await loadFontSpecimen();
  reference = await createRenderer(referenceCanvas, reportError, {
    pathBackend: "canvas",
    pixelRatio,
    gpuTiming: true,
  });
  slug = await createRenderer(slugCanvas, reportError, {
    pathBackend: "slug",
    pixelRatio,
    gpuTiming: true,
  });
  direct = await createRenderer(directCanvas, reportError, {
    pathBackend: "slug-direct",
    pixelRatio,
    gpuTiming: true,
  });
  element("font-specimen").textContent =
    `Bottom rows: “${font.text}” at 14, 28 and 42px, shaped into ${font.glyphs.length} drawable glyph instances (${font.uniqueGlyphs} reusable outlines). No DOM text measurement is used for these rows.`;
  const legend = element<HTMLOListElement>("legend");
  slugFixtures.forEach((fixture) => {
    const item = document.createElement("li");
    item.append(document.createTextNode(fixture.name));
    const note = document.createElement("small");
    note.textContent = fixture.note;
    item.append(note);
    legend.append(item);
  });
  for (const input of [zoom, rotation, opacity])
    input.addEventListener("input", () => {
      element(`${input.id}-value`).textContent =
        `${input.value}${input === rotation ? "°" : "%"}`;
      schedule();
    });
  element("reset").addEventListener("click", () => {
    panX = panY = 0;
    zoom.value = "100";
    rotation.value = "0";
    opacity.value = "50";
    for (const input of [zoom, rotation, opacity])
      input.dispatchEvent(new Event("input"));
  });
  for (const canvas of [referenceCanvas, slugCanvas, directCanvas]) {
    let pointer: { x: number; y: number; moved: boolean } | undefined;
    canvas.addEventListener("pointerdown", (event) => {
      pointer = { x: event.clientX, y: event.clientY, moved: false };
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener("pointermove", (event) => {
      if (!pointer) return;
      const dx = event.clientX - pointer.x,
        dy = event.clientY - pointer.y;
      if (Math.abs(dx) + Math.abs(dy) > 1) pointer.moved = true;
      panX += dx;
      panY += dy;
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      schedule();
    });
    canvas.addEventListener("pointerup", (event) => {
      if (pointer && !pointer.moved) {
        const bounds = canvas.getBoundingClientRect();
        selectedX = (event.clientX - bounds.left) / bounds.width;
        selectedY = (event.clientY - bounds.top) / bounds.height;
        schedule();
      }
      pointer = undefined;
    });
    canvas.addEventListener("pointercancel", () => {
      pointer = undefined;
    });
  }
  element("benchmark").addEventListener("click", () => {
    void benchmark();
  });
  element("motion-benchmark").addEventListener("click", () => {
    void benchmarkMotion();
  });
  element("stroke-benchmark").addEventListener("click", () => {
    void benchmarkStrokes();
  });
  element("verify").addEventListener("click", () => {
    void verify();
  });
  window.addEventListener("resize", schedule);
  window.addEventListener(
    "pagehide",
    () => {
      reference.destroy();
      slug.destroy();
      direct.destroy();
    },
    { once: true },
  );
  status.textContent = `Ready · backing DPR ${pixelRatio} · 12 path fixtures and shaped Inter outlines. No Slug fallback is enabled.`;
  document.body.dataset.status = "ready";
  void render();
}

start().catch(reportError);
