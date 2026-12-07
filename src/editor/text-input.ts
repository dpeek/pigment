import { cameraTransform, screenToWorld } from '../core/camera';
import type { Camera } from '../core/camera';
import { compose, IDENTITY, invert, transformPoint, translation, type Affine2D, type Point, type Rect } from '../core/geometry';
import { clampCornerRadius } from '../core/shapes';
import { TextEditingModel } from '../core/text-editing';
import { hitParagraphCaret, hitTextUnit, paragraphSelectionRects, type TextSelection } from '../core/text-selection';
import { fontForFamily, normalizeFontWeight, resolveFontFamily } from '../font';
import type { FrameNode, TextNode } from '../scene';
import { bindTextInput } from '../text-input-adapter';
import { layoutOutlineText, layoutText, styleTextBox } from '../text-layout';
import { hitTestNode } from './geometry';

const SVG_NS = 'http://www.w3.org/2000/svg';
const clipId = (depth: number) => `editor-text-frame-clip-${depth}`;
const matrix = (t: Affine2D) => `matrix(${t.a} ${t.b} ${t.c} ${t.d} ${t.tx} ${t.ty})`;

export function openTextInput(surface: SVGSVGElement, node: TextNode, camera: Camera,
  clipFrames: readonly FrameNode[], preview: (text: string, composition?: string) => void, finish: (commit: boolean) => void,
  initialParagraph = layoutOutlineText(node)?.paragraph) {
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
  const selection = document.createElementNS(SVG_NS, 'g');
  let paragraph = initialParagraph;
  let display = { node, camera, clips: clipFrames };
  let transform = IDENTITY;
  let drag: { id: number; extend: boolean; unit?: 'word' | 'paragraph'; initial?: TextSelection } | undefined;
  const model = initialParagraph && new TextEditingModel(node.text.replace(/\r\n?/g, '\n'));
  model?.run({ type: 'selectAll' });
  if (model) {
    group.setAttribute('pointer-events', 'none');
    selection.setAttribute('data-text-selection', '');
    input.dataset.outline = 'true';
    input.wrap = 'off';
  }
  const adapter = model && bindTextInput(input, model, {
    mac: /Mac|iPhone|iPad|iPod/.test(navigator.platform), isFocused: () => document.activeElement === input,
    paragraph: () => paragraph,
    pageLines: (layout) => Math.min(layout.lines.length, Math.max(1,
      Math.floor(surface.clientHeight / (Math.max(1, layout.lineHeight) * Math.hypot(transform.c, transform.d))))),
    onChange() { preview(model.text, adapter?.composition?.text); draw(); },
  }, events.signal);

  function draw() {
    if (!model || !paragraph) return;
    const composition = adapter?.composition;
    const value = composition?.selection ?? model.selection;
    const caret = paragraphSelectionRects(paragraph, { anchor: value.focus, focus: value.focus })[0];
    const width = 1.5 / Math.max(0.001, Math.hypot(transform.a, transform.b));
    const height = 1.5 / Math.max(0.001, Math.hypot(transform.c, transform.d));
    function rect(area: Rect, opacity: number) {
      const shape = document.createElementNS(SVG_NS, 'rect');
      for (const [name, value] of Object.entries(area)) shape.setAttribute(name, String(value));
      shape.setAttribute('fill', 'var(--theme-accent, #1687ff)');
      shape.setAttribute('opacity', String(opacity));
      return shape;
    }
    const shapes = value.anchor.offset === value.focus.offset ? [rect({ ...caret, width }, 1)]
      : paragraphSelectionRects(paragraph, value).map((area) => rect(area, 0.35));
    if (composition?.range) for (const area of paragraphSelectionRects(paragraph, composition.range)) {
      shapes.push(rect({ ...area, y: area.y + area.height - height, height }, 1));
    }
    selection.replaceChildren(...shapes);
    box.setAttribute('x', String(caret.x));
    box.setAttribute('y', String(caret.y));
    box.setAttribute('width', String(width));
    box.setAttribute('height', String(caret.height));
  }

  function position(current: TextNode, camera: Camera, clips: readonly FrameNode[], nextParagraph = layoutOutlineText(current)?.paragraph): void {
    display = { node: current, camera, clips };
    paragraph = nextParagraph;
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
    transform = compose(worldToScreen, compose(current.transform ?? IDENTITY, translation(current.x, current.y)));
    box.setAttribute('transform', matrix(transform));
    if (model && paragraph) {
      selection.setAttribute('transform', matrix(transform));
      const family = resolveFontFamily(current.fontFamily);
      styleTextBox(input, fontForFamily(family, current.fontSize, normalizeFontWeight(family, current.fontWeight)), paragraph.lineHeight, false);
      draw();
      return;
    }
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

  function localPoint(point: Point): Point | undefined {
    const inverse = invert(transform);
    if (inverse) return transformPoint(inverse, point);
  }

  function hit(point: Point): boolean {
    if (!model || !paragraph) return false;
    const at = localPoint(point);
    const { node, camera, clips } = display;
    const inset = Math.max(paragraph.capHeight, paragraph.lineHeight) / 2;
    return !!at && at.x >= -inset && at.x <= Math.max(node.width, paragraph.maxAdvance) + inset
      && at.y >= -inset && at.y <= Math.max(node.height, paragraph.height) + inset
      && clips.every((frame) => hitTestNode(frame, screenToWorld(camera, point)));
  }

  function setSelection(value: TextSelection) {
    if (!model?.setSelection(value)) return;
    adapter?.sync();
    draw();
  }

  function select(event: PointerEvent, point: Point): boolean {
    if (!model || !paragraph || !hit(point)) return false;
    if (adapter?.composing) { event.preventDefault(); return true; }
    const { x, y } = localPoint(point)!;
    const at = hitParagraphCaret(paragraph, x, y);
    drag = { id: event.pointerId, extend: event.shiftKey };
    setSelection({ anchor: event.shiftKey ? model.selection.anchor : at, focus: at });
    if (event.pointerType !== 'touch') input.focus({ preventScroll: true });
    surface.setPointerCapture(event.pointerId);
    return true;
  }

  function eventPoint(event: MouseEvent): Point | undefined {
    const bounds = surface.getBoundingClientRect();
    return localPoint({ x: (event.clientX - bounds.left) * surface.clientWidth / bounds.width,
      y: (event.clientY - bounds.top) * surface.clientHeight / bounds.height });
  }

  const options = { signal: events.signal };
  function releaseDrag() {
    const id = drag?.id;
    drag = undefined;
    if (id !== undefined && surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
  }
  if (model) {
    surface.addEventListener('mousedown', (event) => {
      if (!drag || !paragraph || event.button !== 0) return;
      event.preventDefault();
      const at = eventPoint(event);
      if (!at || drag.extend || event.detail < 2) return;
      drag.unit = event.detail === 2 ? 'word' : 'paragraph';
      drag.initial = hitTextUnit(paragraph, model.text, at.x, at.y, drag.unit);
      setSelection(drag.initial);
    }, options);
    const moveSelection = (event: PointerEvent) => {
      if (!drag || drag.id !== event.pointerId || !paragraph) return;
      const at = eventPoint(event);
      if (!at) return;
      const { unit, initial } = drag;
      if (!unit || !initial) {
        setSelection({ anchor: model.selection.anchor, focus: hitParagraphCaret(paragraph, at.x, at.y) });
      } else {
        const next = hitTextUnit(paragraph, model.text, at.x, at.y, unit);
        setSelection(next.anchor.offset < initial.anchor.offset
          ? { anchor: initial.focus, focus: next.anchor } : { anchor: initial.anchor, focus: next.focus });
      }
    };
    const capture = { ...options, capture: true };
    window.addEventListener('pointermove', (event) => {
      if (drag?.id !== event.pointerId) return;
      if (event.pointerType === 'mouse' && !event.buttons) releaseDrag();
      else moveSelection(event);
    }, capture);
    window.addEventListener('pointerup', (event) => {
      if (drag?.id !== event.pointerId) return;
      moveSelection(event);
      releaseDrag();
      if (event.pointerType === 'touch') input.focus({ preventScroll: true });
    }, capture);
    for (const type of ['pointercancel', 'lostpointercapture'] as const) surface.addEventListener(type, (event) => {
      if (drag?.id === event.pointerId) releaseDrag();
    }, options);
  }
  let composing = false;
  if (!model) {
    input.addEventListener('input', () => preview(input.value), options);
    input.addEventListener('compositionstart', () => { composing = true; }, options);
    input.addEventListener('compositionend', () => { composing = false; preview(input.value); }, options);
  }
  input.addEventListener('blur', () => { preview(model?.text ?? input.value); finish(true); }, options);
  input.addEventListener('keydown', (event) => {
    if (composing || adapter?.composing || event.isComposing || event.keyCode === 229) return;
    if (event.key !== 'Escape' && !(event.key === 'Enter' && (event.metaKey || event.ctrlKey))) return;
    event.preventDefault();
    event.stopPropagation();
    finish(event.key !== 'Escape');
    surface.focus({ preventScroll: true });
  }, options);
  if (model) group.append(selection);
  group.append(box);
  box.append(input);
  surface.append(defs, group);
  position(node, camera, clipFrames, initialParagraph);
  input.focus({ preventScroll: true });
  if (!model) input.select();
  return { position, hit, select, outline: !!model, close() { events.abort(); releaseDrag(); group.remove(); defs.remove(); } };
}
