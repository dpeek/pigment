export const graphemes = new Intl.Segmenter(undefined, {
  granularity: "grapheme",
});
export const words = new Intl.Segmenter(undefined, { granularity: "word" });
