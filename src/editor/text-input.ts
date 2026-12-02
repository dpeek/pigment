import { cameraTransform } from '../core/camera';
import type { Camera } from '../core/camera';
import { compose, IDENTITY, translation } from '../core/geometry';
import type { TextNode } from '../scene';
import { layoutText, styleTextBox } from '../text-layout';

/** The scene paints the glyphs in layer order. The native control owns selection, the caret and IME. */
export function openTextInput(surface: SVGSVGElement, node: TextNode, camera: Camera,
  preview: (text: string) => void, finish: (commit: boolean) => void) {
  const events = new AbortController();
  const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  group.setAttribute('mask', 'url(#editor-selection-mask)');
  const box = document.createElementNS('http://www.w3.org/2000/svg', 'foreignObject');
  const input = document.createElement('textarea');
  input.className = 'scene-text-input';
  input.setAttribute('aria-label', 'Edit text layer');
  input.spellcheck = false;
  input.value = node.text;

  function position(current: TextNode, camera: Camera): void {
    const t = compose(cameraTransform(camera), compose(current.transform ?? IDENTITY, translation(current.x, current.y)));
    box.setAttribute('transform', `matrix(${t.a} ${t.b} ${t.c} ${t.d} ${t.tx} ${t.ty})`);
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
  surface.append(group);
  position(node, camera);
  input.focus({ preventScroll: true });
  input.select();
  return { position, close() { events.abort(); group.remove(); } };
}
