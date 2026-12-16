// Older thumbnails included the space around the artboard in the bitmap.
// Look for matching margins on opposite edges, allowing for WebP noise.
export function legacyCrop({ width, height, data }: ImageData) {
  function margin(length: number, lines: number, step: number, stride: number) {
    for (let inset = 1; inset < length * 0.45; inset++) {
      let changed = 0;
      for (let line = 0; line < lines; line++) {
        const first = line * stride;
        const last = first + (length - 1) * step;
        const offset = inset * step;
        for (let c = 0; c < 4; c++) {
          if (
            Math.abs(data[first + c] - data[first + offset + c]) > 16 ||
            Math.abs(data[last + c] - data[last - offset + c]) > 16
          ) {
            changed++;
            break;
          }
        }
        // Ignore isolated noise. Step one pixel past the antialiased edge.
        if (changed > lines * 0.03) return inset < 3 ? 0 : inset + 1;
      }
    }
    return 0;
  }
  const x = margin(width, height, 4, width * 4);
  const y = margin(height, width, width * 4, 4);
  return { width: width - 2 * x, height: height - 2 * y };
}

export function measureLegacyThumbnail(image: HTMLImageElement) {
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  // Only the two fixed-size exports used the padded editor camera.
  if (width !== 448 || (height !== 280 && height !== 303))
    return { width, height };
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return { width, height };
  context.drawImage(image, 0, 0);
  return legacyCrop(context.getImageData(0, 0, width, height));
}
