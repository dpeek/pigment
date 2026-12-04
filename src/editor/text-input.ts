import { cameraTransform } from '../core/camera';
import type { Camera } from '../core/camera';
import { compose, IDENTITY, translation, type Affine2D } from '../core/geometry';
import { clampCornerRadius } from '../core/shapes';
import type { FrameNode, TextNode } from '../scene';
import { layoutText, styleTextBox } from '../text-layout';

const SVG_NS = 'http://www.w3.org/2000/svg';
const clipId = (depth: number) => `editor-text-frame-clip-${depth}`;
const matrix = (t: Affine2D) => `matrix(${t.a} ${t.b} ${t.c} ${t.d} ${t.tx} ${t.ty})`;

/** The scene paints the glyphs in layer order. The native control owns selection, the caret and IME. */
export function openTextInput(surface: SVGSVGElement, node: TextNode, camera: Camera,
  clipFrames: readonly FrameNode[], preview: (text: string) => void, finish: (commit: boolean) => void) {
  const events = new AbortController();
  const defs = document.createElementNS(SVG_NS, 'defs');
  const clipRects: SVGRectElement[] = [];
  const group = document.createElementNS(SVG_NS, 'g');
  group.setAttribute('mask', 'url(#editor-selection-mask)');
  const box = document.createElementNS(SVG_NS, 'foreignObject');
  const input = document.createElement('textarea');
  input.className = 'scene-text-input';
  input.setAttribute('aria-label', 'Edit text layer');
  input.spellcheck = false;
  input.value = node.text;

  function position(current: TextNode, camera: Camera, clips: readonly FrameNode[]): void {
    const worldToScreen = cameraTransform(camera);
    // Chaining clip paths intersects the outlines. Only the definitions change while
    // editing, so the textarea retains its DOM identity, focus, selection and IME.
    clips.forEach((frame, index) => {
      let rect = clipRects[index];
      if (!rect) {
        const path = document.createElementNS(SVG_NS, 'clipPath');
        path.id = clipId(index);
        path.setAttribute('clipPathUnits', 'userSpaceOnUse');
        if (index > 0) path.setAttribute('clip-path', `url(#${clipId(index - 1)})`);
        rect = document.createElementNS(SVG_NS, 'rect');
        path.append(rect);
        defs.append(path);
        clipRects.push(rect);
      }
      rect.setAttribute('x', String(frame.x));
      rect.setAttribute('y', String(frame.y));
      rect.setAttribute('width', String(Math.max(0, frame.width)));
      rect.setAttribute('height', String(Math.max(0, frame.height)));
      rect.setAttribute('rx', String(clampCornerRadius(frame.width, frame.height, frame.cornerRadius ?? 0)));
      rect.setAttribute('transform', matrix(compose(worldToScreen, frame.transform ?? IDENTITY)));
    });
    if (clips.length) group.setAttribute('clip-path', `url(#${clipId(clips.length - 1)})`);
    else group.removeAttribute('clip-path');
    box.setAttribute('transform', matrix(compose(worldToScreen, compose(current.transform ?? IDENTITY, translation(current.x, current.y)))));
    const layout = layoutText(current);
    const wrap = layout.wrapWidth !== undefined;
    input.wrap = wrap ? 'soft' : 'off';
    styleTextBox(input, layout.font, layout.lineHeight, wrap);
    // Keep the whole native caret and selection visible around the trimmed glyph box.
    input.style.paddingTop = `${layout.inputPaddingTop}px`;
    box.setAttribute('y', String(-layout.inputTopInset));
    box.setAttribute('width', String(layout.wrapWidth ?? Math.max(current.fontSize, current.width + 2)));
    const contentHeight = Math.max(current.height, layout.height) + layout.inputTopInset;
    const fullTextHeight = layout.height + layout.lineHeight - layout.capHeight;
    box.setAttribute('height', String(Math.ceil(Math.max(contentHeight, fullTextHeight)) + 1));
    input.scrollLeft = input.scrollTop = 0;
  }

  const options = { signal: events.signal };
  let composing = false;
  input.addEventListener('input', () => preview(input.value), options);
  input.addEventListener('compositionstart', () => { composing = true; }, options);
  input.addEventListener('compositionend', () => { composing = false; preview(input.value); }, options);
  input.addEventListener('blur', () => { preview(input.value); finish(true); }, options);
  input.addEventListener('keydown', (event) => {
    if (composing || event.isComposing || event.keyCode === 229) return;
    if (event.key !== 'Escape' && !(event.key === 'Enter' && (event.metaKey || event.ctrlKey))) return;
    event.preventDefault();
    event.stopPropagation();
    finish(event.key !== 'Escape');
    surface.focus({ preventScroll: true });
  }, options);
  group.append(box);
  box.append(input);
  surface.append(defs, group);
  position(node, camera, clipFrames);
  input.focus({ preventScroll: true });
  input.select();
  return { position, close() { events.abort(); group.remove(); defs.remove(); } };
}
