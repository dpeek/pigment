import { compose, rotation, translation } from '../core/geometry';
import { iconCatalog } from '../icons/index.ts';
import { canMoveSceneNodes, findNode, selectionRoots } from './scene-tree';
import { layerName } from './layer-name';
import { LAYER_INDENT as INDENT, pickLayerDrop } from './layer-drop';
import type { LayerDropTarget, LayerTreeRow } from './layer-drop';
import type { Point } from '../core/geometry';
import type { RectNode, Scene, SceneNode } from '../scene';
import type { UiIcon, UiLayer, UiOverlay, UiRect } from '../ui';
import { surfaceRect, UI_MUTED_COLOR } from '../ui/panel';
import { createAccordion } from '../ui/accordion';
import { inspectorLabelStyle } from '../ui/typography';
import { listRowFont, renderListRow } from '../ui/list-row';
import { renderButton } from '../ui/button';
import { createInteractionFills } from '../ui/interaction-fill.ts';
import { inspectorIconSize } from '../ui/button-size.ts';
import type { TooltipTarget } from '../ui/tooltip';
import { clampScrollOffset, scrollOffsetFromThumb, scrollToReveal } from '../ui/scroll-container';
import { layerRowBounds, LAYER_ROW_HEIGHT, LAYER_ROW_STRIDE, layoutLayers, pickLayerRow, visibleLayerRange,
  LAYER_ORDER_ACTIONS, LAYER_ORDER_LABELS, layerOrderShortcut, pickLayerOrderButton,
  layerInsertionY, layerDragScrollVelocity } from './layers-layout';
import { containsPoint } from './toolbar-layout';
import type { EditorActions, EditorViewState } from './view';
import type { EditorOptions } from './editor';
import { fitLabel } from '../ui/text';
import type { OrderingAction } from './ordering';
import { themeColor } from '../theme';

type SelectionModifiers = { range?: boolean; toggle?: boolean };
type Press = SelectionModifiers & { pointerId: number; start: Point; rowId?: string; disclosure?: boolean; order?: OrderingAction; thumbGrab?: number };
type Drag = { ids: string[]; selected: Set<string>; label: string; target?: LayerDropTarget; lastTime?: number };
const DRAG_THRESHOLD = 5;

/** GPU visuals with a semantic button list for keyboard and assistive technology. */
export function createLayersPanel(surface: SVGSVGElement,
  actions: Pick<EditorActions, 'selectLayers' | 'order' | 'moveLayers' | 'renameLayer'>, options: EditorOptions = {}) {
  const host = document.querySelector<HTMLElement>('#editor-inspector')!;
  const semanticList = document.querySelector<HTMLDivElement>('#editor-layers')!;
  const fills = createInteractionFills(options.motion);
  const rowFills = createInteractionFills(options.motion);
  const accordion = createAccordion(host, {
    id: 'editor-layers-trigger', label: 'Layers', initiallyExpanded: true, labelStyle: inspectorLabelStyle,
    motion: options.motion,
    onChange(expanded) {
      if (!expanded) {
        rowFills.clear();
        release();
        finishRename(true);
        hovered = orderingHovered = undefined;
        pointer = undefined;
      }
      syncDisabled();
      syncOrdering(layout());
    },
  });
  const events = new AbortController();
  const buttons = new Map<string, HTMLButtonElement>();
  const orderingGroup = document.createElement('div');
  orderingGroup.id = 'editor-layer-ordering';
  orderingGroup.className = 'visually-hidden';
  orderingGroup.setAttribute('role', 'group');
  orderingGroup.setAttribute('aria-label', 'Arrange layers');
  accordion.content.append(orderingGroup, semanticList);
  const orderingButtons = new Map<OrderingAction, HTMLButtonElement>();
  const apple = /Mac|iPhone|iPad|iPod/.test(navigator.platform);
  let currentScene: Scene;
  let rows: LayerTreeRow[] = [];
  let nodes: readonly SceneNode[] = [];
  let disclosureWidth = 0;
  const collapsed = new Set<string>();
  let selectedIds: readonly string[] = [];
  let selected = new Set<string>();
  let state: EditorViewState = { canUndo: false, canRedo: false, hasSelection: false, selectionCount: 0, tool: 'select', gesture: null };
  let offset = 0;
  let hovered: string | undefined;
  let focused: string | undefined;
  let orderingHovered: OrderingAction | undefined;
  let orderingFocused: OrderingAction | undefined;
  let rovingId: string | undefined;
  let anchorId: string | undefined;
  let selectingLayers = false;
  let pressed: Press | undefined;
  let pointer: Point | undefined;
  let drag: Drag | undefined;
  let cancelScroll: (() => void) | undefined;
  const beforePaint = options.clock?.beforePaint ?? ((update: FrameRequestCallback) => {
    const id = requestAnimationFrame(update);
    return () => cancelAnimationFrame(id);
  });
  let rename: { id: string; input: HTMLInputElement; events: AbortController; scene: Scene; initialValue: string } | undefined;

  function finishRename(commit: boolean, restoreFocus = false): void {
    const session = rename;
    if (!session) return;
    // Clear ownership and listeners before callbacks can publish or trigger blur.
    rename = undefined;
    session.events.abort();
    session.input.remove();
    if (commit && session.scene === currentScene && session.input.value !== session.initialValue) {
      actions.renameLayer(session.id, session.input.value);
    }
    if (restoreFocus) {
      const button = buttons.get(session.id);
      if (button && state.active !== false) button.focus({ preventScroll: true });
      else surface.focus({ preventScroll: true });
    }
  }

  function rowIndent(index: number): number {
    return rows[index].depth * INDENT + disclosureWidth;
  }

  function positionRename(): void {
    if (!rename) return;
    const index = rows.findIndex((row) => row.node.id === rename!.id);
    if (index < 0) { finishRename(false); return; }
    const current = layout();
    const row = layerRowBounds(current, index);
    const viewport = current.rowClip;
    const surfaceBounds = surface.getBoundingClientRect();
    const sx = surface.clientWidth > 0 ? surfaceBounds.width / surface.clientWidth : 1;
    const sy = surface.clientHeight > 0 ? surfaceBounds.height / surface.clientHeight : 1;
    const x = row.x + rowIndent(index) + 4;
    const y = row.y + 2;
    const width = Math.max(0, current.rowsWidth - rowIndent(index) - 8);
    const height = row.height - 4;
    const style = rename.input.style;
    style.left = `${surfaceBounds.left + x * sx}px`;
    style.top = `${surfaceBounds.top + y * sy}px`;
    style.width = `${width * sx}px`;
    style.height = `${height * sy}px`;
    style.lineHeight = `${height * sy}px`;
    style.fontSize = `${13 * sy}px`;
    style.clipPath = width <= 0 || viewport.height <= 0 ? 'inset(50%)' : `inset(${Math.min(height, Math.max(0, viewport.y - y)) * sy}px ${Math.min(width, Math.max(0, x + width - viewport.x - current.rowsWidth)) * sx}px ${Math.min(height, Math.max(0, y + height - viewport.y - viewport.height)) * sy}px ${Math.min(width, Math.max(0, viewport.x - x)) * sx}px)`;
  }

  function beginRename(id: string): void {
    if (!accordion.expanded || state.active === false || state.gesture !== null || drag || pressed || rename?.id === id) return;
    finishRename(true);
    if (!findNode(currentScene, id)) return;
    actions.selectLayers([id]);
    const node = findNode(currentScene, id);
    if (!node || selectedIds.length !== 1 || selectedIds[0] !== id) return;
    revealAncestors(currentScene, [id]);
    refreshRows();
    rovingId = anchorId = id;
    updateTabStops();
    reveal(id);
    const input = document.createElement('input');
    input.id = 'editor-layer-name';
    input.type = 'text';
    input.className = 'layer-name-input';
    input.style.pointerEvents = 'auto';
    input.dataset.layerId = id;
    input.setAttribute('aria-label', 'Layer name');
    input.setAttribute('autocomplete', 'off');
    input.spellcheck = false;
    input.value = layerName(node);
    const inputEvents = new AbortController();
    const options = { signal: inputEvents.signal };
    rename = { id, input, events: inputEvents, scene: currentScene, initialValue: input.value };
    let composing = false;
    input.addEventListener('compositionstart', () => { composing = true; }, options);
    input.addEventListener('compositionend', () => { composing = false; }, options);
    input.addEventListener('blur', () => finishRename(true), options);
    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (composing || event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault();
        finishRename(event.key === 'Enter', true);
      }
    }, options);
    for (const type of ['pointerdown', 'pointerup', 'pointermove', 'dblclick'] as const) {
      input.addEventListener(type, (event) => event.stopPropagation(), options);
    }
    input.addEventListener('wheel', (event) => { event.preventDefault(); event.stopPropagation(); }, { ...options, passive: false });
    accordion.content.append(input);
    positionRename();
    input.focus({ preventScroll: true });
    input.select();
  }

  function flattenRows(scene: Scene): LayerTreeRow[] {
    const result: LayerTreeRow[] = [];
    const visit = (children: readonly SceneNode[], parentId: string | null, depth: number) => {
      for (let index = children.length - 1; index >= 0; index--) {
        const node = children[index];
        result.push({ node, parentId, depth, siblingIndex: index });
        if (node.type === 'frame' && !collapsed.has(node.id)) visit(node.children, node.id, depth + 1);
      }
    };
    visit(scene.children, null, 0);
    return result;
  }

  function revealAncestors(scene: Scene, ids: readonly string[]): void {
    const wanted = new Set(ids);
    const visit = (children: readonly SceneNode[]): boolean => {
      let found = false;
      for (const node of children) {
        if (node.type === 'frame' && visit(node.children)) { collapsed.delete(node.id); found = true; }
        if (wanted.has(node.id)) found = true;
      }
      return found;
    };
    visit(scene.children);
  }

  function disclosureHit(index: number, point: Point): boolean {
    const row = rows[index];
    if (row?.node.type !== 'frame') return false;
    const bounds = layerRowBounds(layout(), index);
    return containsPoint({ x: bounds.x + 4 + row.depth * INDENT, y: bounds.y, width: 20, height: bounds.height }, point);
  }

  function toggleExpanded(id: string): void {
    if (!accordion.expanded || drag || state.active === false || state.gesture !== null) return;
    const row = rows.find((row) => row.node.id === id);
    if (row?.node.type !== 'frame') return;
    if (collapsed.has(id)) collapsed.delete(id); else collapsed.add(id);
    const previousFocus = focused;
    refreshRows();
    if (previousFocus && !buttons.has(previousFocus)) buttons.get(id)?.focus({ preventScroll: true });
    if (!rovingId || !buttons.has(rovingId)) rovingId = id;
    if (anchorId && !buttons.has(anchorId)) anchorId = id;
    updateTabStops();
    reveal(id);
    if (pointer) updateHover(pointer);
  }

  function refreshRows(): boolean {
    const previousIds = nodes.map((node) => node.id).join('\0');
    rows = flattenRows(currentScene);
    nodes = rows.map((row) => row.node);
    disclosureWidth = nodes.some((node) => node.type === 'frame') ? 20 : 0;
    const ids = new Set(nodes.map((node) => node.id));
    for (const id of buttons.keys()) if (!ids.has(id)) buttons.delete(id);
    for (const row of rows) {
      const { node } = row;
      const button = buttons.get(node.id) ?? createButton(node);
      const name = layerName(node);
      if (button.textContent !== name) button.textContent = name;
      button.setAttribute('role', 'treeitem');
      button.setAttribute('aria-level', String(row.depth + 1));
      button.setAttribute('aria-selected', String(selected.has(node.id)));
      if (node.type === 'frame') button.setAttribute('aria-expanded', String(!collapsed.has(node.id)));
      else button.removeAttribute('aria-expanded');
      button.setAttribute('aria-pressed', String(selected.has(node.id)));
      button.disabled = !accordion.expanded || drag !== undefined || state.gesture !== null;
      buttons.set(node.id, button);
    }
    const changed = nodes.map((node) => node.id).join('\0') !== previousIds;
    if (changed) semanticList.replaceChildren(...nodes.map((node) => buttons.get(node.id)!));
    return changed;
  }

  semanticList.setAttribute('role', 'tree');
  semanticList.setAttribute('aria-multiselectable', 'true');

  function layout() {
    const result = layoutLayers(surface.clientWidth, surface.clientHeight, nodes.length, offset, accordion.expansion);
    offset = result.scroll.offset;
    return result;
  }

  function pointFromEvent(event: MouseEvent): Point {
    const bounds = surface.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) * surface.clientWidth / bounds.width,
      y: (event.clientY - bounds.top) * surface.clientHeight / bounds.height,
    };
  }

  function updateTabStops(): void {
    for (const [id, button] of buttons) button.tabIndex = id === rovingId ? 0 : -1;
  }

  function reveal(id: string): void {
    const index = nodes.findIndex((node) => node.id === id);
    if (index < 0) return;
    // Selection can change on the canvas while the tree is closed. Reveal it at the expanded height.
    const { scroll } = layoutLayers(surface.clientWidth, surface.clientHeight, nodes.length, offset);
    offset = clampScrollOffset(
      scrollToReveal(offset, index * LAYER_ROW_STRIDE, LAYER_ROW_HEIGHT, scroll.viewport.height),
      scroll.contentHeight, scroll.viewport.height,
    );
  }

  function release(): void {
    const previous = pressed;
    pressed = undefined;
    const wasDragging = drag !== undefined;
    drag = undefined;
    cancelScroll?.();
    cancelScroll = undefined;
    if (wasDragging) {
      syncDisabled();
      surface.style.cursor = 'default';
    }
    if (previous && surface.hasPointerCapture(previous.pointerId)) surface.releasePointerCapture(previous.pointerId);
  }

  function activate(id: string, { range = false, toggle = false }: SelectionModifiers = {}): void {
    if (!accordion.expanded || drag || state.active === false || state.gesture !== null || !buttons.has(id)) return;
    let ids: string[];
    if (range) {
      anchorId ??= selectedIds.at(-1) ?? id;
      let start = nodes.findIndex((node) => node.id === anchorId);
      if (start < 0) { anchorId = id; start = nodes.findIndex((node) => node.id === id); }
      const end = nodes.findIndex((node) => node.id === id);
      const rangeIds = nodes.slice(Math.min(start, end), Math.max(start, end) + 1).map((node) => node.id);
      ids = toggle ? [...new Set([...selectedIds, ...rangeIds])] : rangeIds;
    } else {
      anchorId = id;
      ids = toggle ? selected.has(id) ? selectedIds.filter((selectedId) => selectedId !== id) : [...selectedIds, id] : [id];
    }
    // Finishing a pending text/property edit can publish synchronously too.
    selectingLayers = true;
    try { actions.selectLayers(ids); }
    finally { selectingLayers = false; }
    rovingId = id;
    updateTabStops();
    reveal(id);
    if (pointer) updateHover(pointer);
  }

  function orderAvailable(action: OrderingAction): boolean {
    return !drag && state.active !== false && state.gesture === null && state.tool === 'select' && state.ordering?.[action] === true;
  }

  function orderEnabled(action: OrderingAction): boolean {
    return accordion.expanded && orderAvailable(action);
  }

  function syncDisabled(): void {
    for (const button of buttons.values()) button.disabled = !accordion.expanded || drag !== undefined || state.gesture !== null;
    for (const [action, button] of orderingButtons) button.disabled = !!button.hidden || !orderEnabled(action);
  }

  function updateDragTarget(): void {
    if (!drag || !pointer) return;
    const target = pickLayerDrop(layout(), rows, pointer);
    drag.target = target && canMoveSceneNodes(currentScene, drag.ids, target.parentId, target.insertionIndex)
      ? target : undefined;
    surface.style.cursor = drag.target ? 'grabbing' : 'not-allowed';
  }

  function scheduleScroll(): void {
    if (!drag || !pointer || cancelScroll) return;
    if (!layerDragScrollVelocity(layout(), pointer)) {
      drag.lastTime = undefined;
      return;
    }
    cancelScroll = beforePaint((time) => {
      cancelScroll = undefined;
      if (!drag || !pointer) return;
      const current = layout();
      const velocity = layerDragScrollVelocity(current, pointer);
      const elapsed = drag.lastTime === undefined ? 0 : Math.max(0, Math.min(50, time - drag.lastTime));
      drag.lastTime = time;
      offset = clampScrollOffset(offset + velocity * elapsed / 1000, current.scroll.contentHeight, current.scroll.viewport.height);
      updateDragTarget();
      scheduleScroll();
    });
  }

  function startDrag(): void {
    if (!pressed?.rowId || state.active === false || state.gesture !== null || state.tool !== 'select') return;
    const source = nodes.find((node) => node.id === pressed!.rowId);
    if (!source) return;
    const roots = selectionRoots(currentScene, selected.has(source.id) ? selectedIds : [source.id]);
    if (!roots.length) return;
    const ids = roots.map((entry) => entry.node.id);
    const moving = new Set(ids);
    const dimmed = new Set(ids);
    for (let index = 0; index < rows.length; index++) {
      if (!moving.has(rows[index].node.id)) continue;
      for (let child = index + 1; child < rows.length && rows[child].depth > rows[index].depth; child++) dimmed.add(rows[child].node.id);
    }
    drag = { ids, selected: dimmed,
      label: ids.length > 1 ? `${ids.length} layers` : layerName(roots[0].node) };
    hovered = orderingHovered = undefined;
    syncDisabled();
    updateDragTarget();
    scheduleScroll();
  }

  function focusOrdering(preferred?: OrderingAction): void {
    const action = preferred && orderEnabled(preferred) ? preferred : LAYER_ORDER_ACTIONS.find(orderEnabled);
    if (action && !orderingButtons.get(action)!.hidden) orderingButtons.get(action)!.focus({ preventScroll: true });
    else surface.focus({ preventScroll: true });
  }

  function syncOrdering(current: ReturnType<typeof layout>) {
    const visible = accordion.expanded && state.active !== false && current.orderingClip.height >= 32 && current.orderingClip.width > 12;
    orderingGroup.hidden = !visible;
    if (!visible) fills.clear();
    let restoreFocus = false;
    for (const [action, button] of orderingButtons) {
      const disabled = !visible || !orderEnabled(action);
      if (disabled && document.activeElement === button) restoreFocus = true;
      button.hidden = !visible;
      button.disabled = disabled;
    }
    if (restoreFocus) focusOrdering();
  }

  for (const action of LAYER_ORDER_ACTIONS) {
    const button = document.createElement('button');
    button.id = `editor-${action}`;
    button.type = 'button';
    button.textContent = LAYER_ORDER_LABELS[action];
    button.setAttribute('aria-label', LAYER_ORDER_LABELS[action]);
    const bracket = action === 'send-to-back' || action === 'send-backward' ? '[' : ']';
    const shift = action === 'send-to-back' || action === 'bring-to-front' ? 'Shift+' : '';
    button.setAttribute('aria-keyshortcuts', `${apple ? 'Meta' : 'Control'}+${shift}${bracket}`);
    button.addEventListener('click', () => {
      const keepFocus = document.activeElement === button;
      if (orderEnabled(action)) actions.order(action);
      if (keepFocus) focusOrdering(action);
    }, { signal: events.signal });
    button.addEventListener('focus', () => { orderingFocused = action; }, { signal: events.signal });
    button.addEventListener('blur', () => { if (orderingFocused === action) orderingFocused = undefined; }, { signal: events.signal });
    button.addEventListener('keydown', (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const available = LAYER_ORDER_ACTIONS.filter(orderEnabled);
      const index = available.indexOf(action);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? available.length - 1
        : (index + (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1) + available.length) % available.length;
      if (available[next]) orderingButtons.get(available[next])!.focus({ preventScroll: true });
    }, { signal: events.signal });
    orderingGroup.append(button);
    orderingButtons.set(action, button);
  }

  function createButton(node: SceneNode): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.layerId = node.id;
    button.setAttribute('aria-keyshortcuts', 'F2');
    button.addEventListener('dblclick', (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      beginRename(node.id);
    }, { signal: events.signal });
    button.addEventListener('click', (event) => {
      const keepFocus = document.activeElement === button;
      activate(node.id, { range: event.shiftKey, toggle: event.metaKey || event.ctrlKey });
      if (keepFocus) buttons.get(node.id)?.focus({ preventScroll: true });
    }, { signal: events.signal });
    button.addEventListener('focus', () => {
      focused = node.id;
      rovingId = node.id;
      updateTabStops();
      reveal(node.id);
    }, { signal: events.signal });
    button.addEventListener('blur', () => { if (focused === node.id) focused = undefined; }, { signal: events.signal });
    button.addEventListener('keydown', (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const index = nodes.findIndex((candidate) => candidate.id === node.id);
      const row = rows[index];
      if (event.key === 'ArrowLeft') {
        if (row.node.type === 'frame' && !collapsed.has(node.id)) toggleExpanded(node.id);
        else if (row.parentId) buttons.get(row.parentId)?.focus({ preventScroll: true });
        return;
      }
      if (event.key === 'ArrowRight') {
        if (row.node.type === 'frame') {
          if (collapsed.has(node.id)) toggleExpanded(node.id);
          else if (rows[index + 1]?.parentId === node.id) buttons.get(nodes[index + 1].id)?.focus({ preventScroll: true });
        }
        return;
      }
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? nodes.length - 1
        : Math.max(0, Math.min(nodes.length - 1, index + (event.key === 'ArrowUp' ? -1 : 1)));
      buttons.get(nodes[next]?.id)?.focus({ preventScroll: true });
    }, { signal: events.signal });
    return button;
  }

  function updateHover(point: Point): void {
    if (drag || !accordion.expanded) { hovered = orderingHovered = undefined; return; }
    const current = layout();
    const index = pickLayerRow(current, point);
    hovered = state.gesture === null && index !== undefined ? nodes[index]?.id : undefined;
    orderingHovered = state.gesture === null ? pickLayerOrderButton(current, point) : undefined;
  }

  window.addEventListener('blur', () => {
    finishRename(true);
    release();
    hovered = focused = undefined;
    orderingHovered = orderingFocused = undefined;
    pointer = undefined;
  }, { signal: events.signal });
  window.addEventListener('pointerdown', (event) => {
    if (rename && event.target !== rename.input) finishRename(true);
  }, { signal: events.signal, capture: true });
  window.addEventListener('resize', positionRename, { signal: events.signal });
  surface.addEventListener('dblclick', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const point = pointFromEvent(event);
    const current = layout();
    const index = pickLayerRow(current, point);
    if (index === undefined) return;
    const bounds = layerRowBounds(current, index);
    if (point.x < bounds.x + 8 + rowIndent(index) || point.x >= bounds.x + bounds.width - 8) return;
    event.preventDefault();
    beginRename(nodes[index].id);
  }, { signal: events.signal });
  window.addEventListener('keydown', (event) => {
    if (event.key === 'F2' && !event.defaultPrevented && !event.isComposing && !event.repeat
      && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable
        || target.closest('input,textarea,select,[role="combobox"],[role="listbox"],#theme-panel,[data-theme-panel]'))) return;
      const activeElement = document.activeElement;
      const id = activeElement instanceof HTMLButtonElement && semanticList.contains(activeElement)
        ? activeElement.dataset.layerId : selectedIds.length === 1 ? selectedIds[0] : undefined;
      if (id && state.active !== false && state.gesture === null && !drag && !pressed && !rename) {
        event.preventDefault();
        accordion.setExpanded(true);
        beginRename(id);
      }
      return;
    }
    if (event.key === 'Escape' && pressed) {
      event.preventDefault();
      release();
      hovered = undefined;
      orderingHovered = undefined;
    }
  }, { signal: events.signal });

  return {
    trigger: accordion.trigger,
    get expanded(): boolean { return accordion.expanded; },
    get expansion(): number { return accordion.expansion; },
    get visibleRowCount(): number { return nodes.length; },
    get isDragging(): boolean { return drag !== undefined; },
    cancelDrag(): boolean {
      const wasDragging = drag !== undefined;
      if (pressed?.rowId) release();
      hovered = orderingHovered = undefined;
      pointer = undefined;
      return wasDragging;
    },
    update(scene: Scene, nextSelectedIds: readonly string[], nextState: EditorViewState): void {
      if (nextState.active === false) rowFills.clear();
      if (rename && (scene !== rename.scene || nextState.active === false || nextState.gesture !== null
        || nextState.tool !== 'select' || nextSelectedIds.length !== 1 || nextSelectedIds[0] !== rename.id)) finishRename(false);
      const selectionChanged = nextSelectedIds.length !== selectedIds.length || nextSelectedIds.some((id) => !selected.has(id));
      const nextRows = flattenRows(scene);
      const sceneChanged = nodes.length !== nextRows.length || nodes.some((node, index) => node !== nextRows[index]?.node);
      if (pressed?.rowId && (sceneChanged || selectionChanged || nextState.active === false || nextState.gesture !== null || nextState.tool !== state.tool)) release();
      const addedId = [...nextSelectedIds].reverse().find((id) => !selected.has(id));
      const activeId = document.activeElement instanceof HTMLButtonElement && semanticList.contains(document.activeElement)
        ? document.activeElement.dataset.layerId : undefined;
      currentScene = scene;
      if (selectionChanged) revealAncestors(scene, nextSelectedIds);
      selectedIds = [...nextSelectedIds];
      selected = new Set(selectedIds);
      const selectedId = addedId ?? selectedIds.at(-1);
      state = nextState;
      const changedIds = refreshRows();
      const ids = new Set(nodes.map((node) => node.id));
      if ((!selectingLayers && selectionChanged) || (anchorId && !ids.has(anchorId))) {
        anchorId = [...selectedIds].reverse().find((id) => ids.has(id));
      }
      if (!rovingId || !ids.has(rovingId) || selectionChanged) rovingId = selectedId && ids.has(selectedId) ? selectedId : nodes[0]?.id;
      updateTabStops();
      if (activeId && (changedIds || state.gesture !== null)) {
        if (state.gesture === null) (buttons.get(activeId) ?? buttons.get(rovingId ?? ''))?.focus({ preventScroll: true });
        else surface.focus({ preventScroll: true });
      }
      if (focused && !ids.has(focused)) focused = undefined;
      if (pressed && (state.gesture !== null || (pressed.rowId && !ids.has(pressed.rowId)) || (pressed.order && !orderEnabled(pressed.order)))) release();
      const current = layout();
      accordion.update(state.active !== false ? current.header : undefined);
      syncOrdering(current);
      // History can change selection while a different row retains keyboard focus.
      // Keep that focus visible so the next key press has an on-screen target.
      if (!drag) {
        if (focused) reveal(focused);
        else if ((selectionChanged || changedIds) && selectedId) reveal(selectedId);
      }
      if (pointer) updateHover(pointer);
    },
    hit(point: Point): boolean { return containsPoint(layout().panel, point); },
    clearHover(): void { hovered = orderingHovered = undefined; pointer = undefined; },
    handlePointer(event: PointerEvent): boolean {
      if (pressed && event.pointerId !== pressed.pointerId) return true;
      if (pressed && event.type === 'pointerdown') release();
      const current = layout();
      const point = pointFromEvent(event);
      const inside = containsPoint(current.panel, point);
      if (!accordion.expanded) return inside;
      pointer = inside || pressed ? point : undefined;
      updateHover(point);
      if (pressed && event.type === 'pointermove' && (event.buttons & 1) === 0) {
        release();
        return true;
      }
      if (!drag && pressed?.rowId && !pressed.disclosure && (event.type === 'pointermove' || event.type === 'pointerup')
        && Math.hypot(point.x - pressed.start.x, point.y - pressed.start.y) >= DRAG_THRESHOLD) startDrag();
      if (drag) {
        updateDragTarget();
        if (event.type === 'pointerup') {
          const ids = drag.ids;
          const target = drag.target;
          release();
          if (target) {
            const accepted = actions.moveLayers(ids, target.parentId, target.insertionIndex);
            // The selected IDs may be unchanged, so explicitly reveal a new
            // parent after the synchronous document update has accepted the drop.
            if (accepted) {
              revealAncestors(currentScene, ids);
              refreshRows();
              if (buttons.has(ids[0])) rovingId = ids[0];
              updateTabStops();
              reveal(ids[0]);
            }
          }
        } else if (event.type === 'pointercancel' || event.type === 'lostpointercapture') {
          release();
          pointer = undefined;
        } else scheduleScroll();
        return true;
      }
      if (inside || pressed) surface.style.cursor = hovered || orderingHovered && orderEnabled(orderingHovered) ? 'pointer' : 'default';

      if (event.type === 'pointerdown') {
        if (!inside) return false;
        if (event.isPrimary && event.button === 0) {
          event.preventDefault();
          surface.focus({ preventScroll: true });
          pressed = { pointerId: event.pointerId, start: point, rowId: hovered,
            disclosure: hovered !== undefined && disclosureHit(nodes.findIndex((node) => node.id === hovered), point), range: event.shiftKey, toggle: event.metaKey || event.ctrlKey,
            order: orderingHovered && orderEnabled(orderingHovered) ? orderingHovered : undefined };
          if (state.gesture === null && current.scroll.track && current.scroll.thumb && containsPoint(current.rowClip, point) && containsPoint(current.scroll.track, point)) {
            const onThumb = containsPoint({ ...current.scroll.thumb, x: current.scroll.track.x, width: current.scroll.track.width }, point);
            pressed.thumbGrab = onThumb ? point.y - current.scroll.thumb.y : current.scroll.thumb.height / 2;
            offset = scrollOffsetFromThumb(current.scroll, point.y - pressed.thumbGrab);
          }
          surface.setPointerCapture(event.pointerId);
        }
        return true;
      }
      if (event.type === 'pointermove' && pressed?.thumbGrab !== undefined) {
        offset = scrollOffsetFromThumb(current.scroll, point.y - pressed.thumbGrab);
        updateHover(point);
        return true;
      }
      if (event.type === 'pointerup' && pressed) {
        const id = pressed.rowId;
        const disclosure = pressed.disclosure;
        const toggle = pressed.toggle;
        const range = pressed.range;
        const order = pressed.order;
        const activateRow = id !== undefined && id === hovered;
        const activateOrder = order !== undefined && order === orderingHovered && orderEnabled(order);
        release();
        if (activateRow) {
          if (disclosure && disclosureHit(nodes.findIndex((node) => node.id === id), point)) toggleExpanded(id);
          else if (!disclosure) activate(id, { range, toggle });
        }
        if (activateOrder) actions.order(order);
        return true;
      }
      if ((event.type === 'pointercancel' || event.type === 'lostpointercapture') && pressed) {
        release();
        hovered = undefined;
        orderingHovered = undefined;
        return true;
      }
      return inside || pressed !== undefined;
    },
    handleWheel(event: WheelEvent): boolean {
      const point = pointFromEvent(event);
      const current = layout();
      if (!containsPoint(current.panel, point)) return false;
      event.preventDefault();
      if (!accordion.expanded || state.gesture !== null || drag) return true;
      release();
      const delta = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? LAYER_ROW_STRIDE
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? current.scroll.viewport.height : 1);
      offset = clampScrollOffset(offset + delta, current.scroll.contentHeight, current.scroll.viewport.height);
      pointer = point;
      updateHover(point);
      surface.style.cursor = hovered || orderingHovered && orderEnabled(orderingHovered) ? 'pointer' : 'default';
      return true;
    },
    get overlay(): UiOverlay {
      positionRename();
      const current = layout();
      if (drag) updateDragTarget();
      accordion.update(state.active !== false ? current.header : undefined);
      const header = accordion.layer;
      const panel = { ...header, rectangles: [surfaceRect('ui-layers-panel', current.panel, 10), ...header.rectangles], clip: current.panel };
      if (accordion.expansion === 0) return panel;
      if (accordion.expanded && orderingGroup.hidden && current.orderingClip.height >= 32) syncOrdering(current);
      const orderRectangles: UiRect[] = [];
      const orderIcons: UiIcon[] = [];
      const ordering: UiLayer = { rectangles: orderRectangles, labels: [], icons: orderIcons, clip: current.orderingClip };
      const tooltipTargets: TooltipTarget[] = [];
      for (const button of current.orderingButtons) {
        const enabled = orderAvailable(button.action);
        const element = orderingButtons.get(button.action)!;
        const focusVisible = orderingFocused === button.action && element.matches(':focus-visible');
        const id = `ui-${button.action}`;
        const visible = !element.hidden && current.orderingClip.height >= button.height && button.width > 0;
        if (!visible) fills.clear(id);
        const drawing = renderButton({ id, bounds: button, icon: button.action, motion: visible ? fills : undefined,
          iconSize: Math.max(0, Math.min(inspectorIconSize, button.width - 4, button.height - 4)), cornerRadius: 4 }, {
          disabled: !enabled, hovered: orderingHovered === button.action,
          pressed: (pressed?.order === button.action && orderingHovered === button.action) || element.matches(':active'),
          focused: focusVisible,
        });
        orderRectangles.push(...drawing.rectangles);
        orderIcons.push(...drawing.icons);
        if (enabled && visible && accordion.expanded && !pressed) {
          tooltipTargets.push({ id: `editor-${button.action}`, anchor: button, label: LAYER_ORDER_LABELS[button.action],
            shortcut: layerOrderShortcut(button.action, apple),
            hovered: orderingHovered === button.action, focused: focusVisible });
        }
      }
      const rowsLayer: UiLayer = { rectangles: [], labels: [], icons: [], clip: { ...current.rowClip, width: current.rowsWidth } };
      const rowsLayerIcons: UiIcon[] = [];
      rowsLayer.icons = rowsLayerIcons;
      const rectangles: RectNode[] = [];
      const font = listRowFont();
      const labels = [];
      const { first, end } = visibleLayerRange(current);
      const visibleIds = new Set<string>();
      for (let index = first; index < end; index++) {
        const node = nodes[index];
        const indent = rowIndent(index);
        const bounds = layerRowBounds(current, index);
        const id = `ui-layer-${node.id}`;
        const visible = accordion.expanded && state.active !== false && bounds.width > 0 && bounds.y + bounds.height > current.rowClip.y;
        if (visible) visibleIds.add(id);
        const row = renderListRow(id, bounds, fitLabel(layerName(node), Math.max(0, current.rowsWidth - 16 - indent), font), {
          selected: drag ? drag.selected.has(node.id) : selected.has(node.id), hovered: node.id === hovered,
          pressed: !drag && node.id === pressed?.rowId && node.id === hovered,
          focused: node.id === focused, disabled: state.gesture !== null || drag?.selected.has(node.id) === true,
        }, visible ? rowFills : undefined);
        rectangles.push(...row.rectangles);
        if (rename?.id !== node.id) labels.push(...row.labels.map((label) => ({ ...label, x: label.x + indent })));
        if (node.type === 'frame') {
          const x = bounds.x + 6 + rows[index].depth * INDENT;
          const y = bounds.y + (bounds.height - 16) / 2;
          rowsLayerIcons.push({ source: iconCatalog['chevron-down'], x, y, width: 16, height: 16,
            color: themeColor('text'),
            transform: collapsed.has(node.id) ? compose(translation(x + 8, y + 8), compose(rotation(-Math.PI / 2), translation(-x - 8, -y - 8))) : undefined });
        }
      }
      rowFills.retain(visibleIds);
      if (nodes.length === 0) labels.push({
        text: 'No layers', font, x: current.scroll.viewport.x + 8,
        y: current.scroll.viewport.y + LAYER_ROW_HEIGHT / 2, color: UI_MUTED_COLOR,
      });
      rowsLayer.rectangles = rectangles;
      rowsLayer.labels = labels;
      const layers: UiLayer[] = [ordering, rowsLayer];
      if (drag && pointer && current.rowsWidth > 0 && current.rowClip.height > 0) {
        const viewport = { ...current.rowClip, width: current.rowsWidth };
        const preview: UiLayer = { rectangles: [], labels: [], icons: [], clip: viewport };
        const feedback: UiRect[] = [];
        const parent = drag.target?.parentId ? findNode(currentScene, drag.target.parentId) : undefined;
        const destination = drag.target ? parent ? layerName(parent) : 'Scene' : undefined;
        const label = destination ? `${drag.label} → ${destination}` : drag.label;
        const width = Math.min(viewport.width, Math.max(80, Math.min(240, label.length * 7 + 16)));
        const height = Math.min(24, viewport.height);
        const x = Math.max(viewport.x, Math.min(pointer.x + 12, viewport.x + viewport.width - width));
        const y = Math.max(viewport.y, Math.min(pointer.y + 12, viewport.y + viewport.height - height));
        feedback.push({ type: 'rect', id: 'ui-layer-drag-preview', x, y, width, height, cornerRadius: 4,
          fill: { type: 'solid', color: themeColor('surface') },
          stroke: { width: 1, paint: { type: 'solid', color: themeColor('accent') } },
        });
        // Keep the destination visible even when the preview reaches a clip edge.
        if (drag.target?.kind === 'between') {
          const indent = Math.min(drag.target.depth * INDENT, viewport.width);
          feedback.push({ type: 'rect', id: 'ui-layer-insertion', x: viewport.x + indent,
            y: layerInsertionY(current, drag.target.gap) - 1, width: Math.max(0, viewport.width - indent), height: 2,
            fill: { type: 'solid', color: themeColor('accent') } });
        } else if (drag.target?.kind === 'inside') {
          const bounds = layerRowBounds(current, drag.target.row);
          feedback.push({ type: 'rect', id: 'ui-layer-parent-target', ...bounds, cornerRadius: 4,
            stroke: { width: 2, paint: { type: 'solid', color: themeColor('accent') } },
          });
        }
        preview.rectangles = feedback;
        preview.labels = [{ text: fitLabel(label, width - 16, font), font,
          x: x + 8, y: y + height / 2, color: themeColor('text') }];
        layers.push(preview);
      }
      if (current.scroll.thumb) layers.push({
        rectangles: [{
          type: 'rect', id: 'ui-layers-scrollbar', ...current.scroll.thumb, cornerRadius: 2,
          fill: { type: 'solid', color: { r: 1, g: 1, b: 1, a: pressed?.thumbGrab !== undefined ? 0.65 : 0.3 } },
        }],
        labels: [], icons: [], clip: current.rowClip,
      });
      return { ...panel, layers, tooltipTargets };
    },
    destroy(): void {
      fills.clear();
      rowFills.clear();
      finishRename(false);
      events.abort();
      release();
      semanticList.replaceChildren();
      buttons.clear();
      host.append(semanticList);
      accordion.destroy();
    },
  };
}
