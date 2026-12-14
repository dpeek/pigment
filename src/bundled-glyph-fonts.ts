import type { loadGlyphFace } from "./core/glyph-run.ts";
import type { KatagamiFamilyId } from "./font.ts";

export type BundledGlyphFaces = Partial<
  Record<KatagamiFamilyId, Awaited<ReturnType<typeof loadGlyphFace>>>
>;

export function createBundledGlyphFonts(
  signal: AbortSignal,
  onChange: (loaded: boolean) => void,
) {
  const faces: BundledGlyphFaces = {};
  const pending = new Set<KatagamiFamilyId>();
  const failed = new Set<KatagamiFamilyId>();

  async function load(family: KatagamiFamilyId): Promise<void> {
    if (signal.aborted || faces[family] || pending.has(family)) return;
    pending.add(family);
    failed.delete(family);
    try {
      const file = family.slice("katagami-".length);
      const [module, response] = await Promise.all([
        import("./core/glyph-run"),
        fetch(`${import.meta.env.BASE_URL}fonts/pigment-${file}-latin.woff2`, {
          signal,
        }),
      ]);
      if (!response.ok)
        throw new Error(`Font request failed (${response.status})`);
      const face = await module.loadGlyphFace(await response.arrayBuffer());
      if (!signal.aborted) faces[family] = face;
    } catch (error) {
      if (signal.aborted) return;
      failed.add(family);
      console.warn(`Could not load ${family} outlines.`, error);
    } finally {
      pending.delete(family);
      if (!signal.aborted) onChange(!!faces[family]);
    }
  }

  return { faces, failed, load };
}
