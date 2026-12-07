import './style.css';
import { AFTERGLOW_COLLAPSED_FRAMES, AFTERGLOW_COVER_ID, EXAMPLE_SCENE_BOUNDS, scene } from './example-scene';
import afterglowCoverUrl from './assets/pigment.jpeg';
import { createBundledGlyphFonts } from './bundled-glyph-fonts';
import { createLiquidGlassScene } from './liquid-glass-scene';
import { createRenderer } from './renderer';
import { createFrameClock } from './core/frame-clock';
import { createMotion } from './core/motion';
import { observeFrameInputs } from './app-invalidation';
import { createEditor } from './editor/editor';
import { initialSceneCamera } from './editor/initial-camera';
import { createTextWorkspace } from './screens/text-workspace';
import { createIconCatalog } from './screens/icon-catalog';
import { createIconEditor } from './screens/icon-editor';
import { createComponentsScreen } from './screens/components';
import { componentPageNames, type ComponentPage } from './screens/component-navigation';
import { createThemePanel } from './ui/theme-panel';
import { createThemeToolbar } from './ui/theme-toolbar';
import { loadThemeOverrides } from './ui/theme-overrides';
import { uiLayers } from './ui';
import { createLabelShaper, drawGlyphLabels } from './ui/glyph-labels';
import { setUiLabelShaper, shapeUiLabel } from './ui/text';
import { createTooltipController } from './ui/tooltip';
import { createScreenNavigation } from './screen-navigation';
import { appToolbarFrame, layoutComponentWorkspace, type Screen } from './app-layout';
import { isIconId } from './icons';
import type { IconId } from './icons';
import { colorTokenIds, themeColor, themeRevision } from './theme';
import { DEFAULT_FONT_FAMILY, DEFAULT_TEXT_FAMILY } from './font';
import { setDocumentTextFaces } from './text-layout';

type Route = { screen: Screen; icon?: IconId; page?: ComponentPage };

function readRoute(): Route {
  if (location.hash === '#colors' || location.hash === '#components' || location.hash.startsWith('#components/')) {
    const page = location.hash.slice('#components/'.length);
    return { screen: 'components', page: Object.hasOwn(componentPageNames, page) ? page as ComponentPage : 'button' };
  }
  if (location.hash === '#text') return { screen: 'text' };
  if (location.hash === '#icons') return { screen: 'icons' };
  if (location.hash.startsWith('#icons/')) {
    const id = location.hash.slice('#icons/'.length);
    return { screen: 'icons', icon: isIconId(id) ? id : undefined };
  }
  return { screen: 'editor' };
}

function showError(error: unknown): void {
  console.error(error);
  const message = document.querySelector<HTMLParagraphElement>('#error')!;
  message.textContent = error instanceof Error ? error.message : String(error);
  message.hidden = false;
}

async function start(): Promise<void> {
  loadThemeOverrides();
  const canvas = document.querySelector<HTMLCanvasElement>('#canvas')!;
  const editorScreen = document.querySelector<HTMLElement>('#editor-screen')!;
  const catalogScreen = document.querySelector<HTMLElement>('#icon-catalog-screen')!;
  const iconEditorScreen = document.querySelector<HTMLElement>('#icon-editor-screen')!;
  const textScreen = document.querySelector<HTMLElement>('#text-screen')!;
  const componentsScreen = document.querySelector<HTMLElement>('#components-screen')!;
  const themeSurface = document.querySelector<HTMLElement>('#theme-panel')!;
  const navigationElement = document.querySelector<HTMLElement>('#screen-navigation')!;
  const events = new AbortController();
  const clock = createFrameClock(frame);
  const motion = createMotion(clock.invalidate);
  let activeScreen: Screen | undefined;
  const glyphFonts = createBundledGlyphFonts(events.signal, (loaded) => {
    if (loaded) setUiLabelShaper(createLabelShaper(glyphFonts.faces));
    if (activeScreen) clock.invalidate();
  });

  function stop(): void {
    clock.destroy();
    motion.destroy();
    events.abort();
    setUiLabelShaper(undefined);
    setDocumentTextFaces(undefined);
  }

  const params = new URLSearchParams(location.search);
  const paths = params.get('paths');
  // Resolve document fonts before measuring the initial scene and storing its bounds.
  const fontReady = document.fonts.load(`16px "${DEFAULT_FONT_FAMILY}"`).catch((error) => {
    console.warn('Using the system font because the default font failed to load.', error);
  });
  const outlinesReady = Promise.all([glyphFonts.load(DEFAULT_TEXT_FAMILY), glyphFonts.load('katagami-mono'), glyphFonts.load('katagami-serif')]);
  const renderer = await createRenderer(canvas, (error) => {
    stop();
    showError(error);
  }, { pathBackend: paths === 'canvas' || paths === 'slug' || paths === 'slug-direct' ? paths : undefined,
    gpuTiming: params.get('gpuTiming') === '1' });
  await Promise.all([fontReady, outlinesReady]);
  if (events.signal.aborted) { renderer.destroy(); return; }
  if (!glyphFonts.faces[DEFAULT_TEXT_FAMILY]) {
    renderer.destroy();
    stop();
    throw new Error('Could not load the Katagami Sans outlines needed for document text.');
  }
  setDocumentTextFaces(glyphFonts.faces);
  const preference = matchMedia('(prefers-reduced-motion: reduce)');
  motion.setReducedMotion(preference.matches);
  preference.addEventListener('change', () => motion.setReducedMotion(preference.matches), { signal: events.signal });
  document.body.dataset.pathBackend = renderer.getStats().pathBackend;
  const glassDemo = params.get('demo') === 'glass';
  async function uploadImage(assetId: string, blob: Blob, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    const bitmap = await createImageBitmap(blob);
    try {
      signal.throwIfAborted();
      renderer.registerImage(assetId, bitmap);
    } finally {
      bitmap.close();
    }
  }
  const editor = createEditor(canvas, glassDemo
    ? createLiquidGlassScene(canvas.clientWidth, canvas.clientHeight) : scene, {
      motion, clock,
      async importImage(file, signal) {
        const assetId = `image-${crypto.randomUUID()}`;
        await uploadImage(assetId, file, signal);
        return assetId;
      },
      removeImage: renderer.removeImage,
      initialCamera: glassDemo ? undefined : initialSceneCamera(EXAMPLE_SCENE_BOUNDS, canvas.clientWidth, canvas.clientHeight),
      initialCollapsedFrameIds: glassDemo ? undefined : AFTERGLOW_COLLAPSED_FRAMES,
    });
  const catalog = createIconCatalog(catalogScreen, (icon) => navigate({ screen: 'icons', icon }), undefined, motion);
  const iconEditor = createIconEditor(iconEditorScreen, () => navigate({ screen: 'icons' }), motion);
  const theme = createThemePanel(themeSurface, motion);
  const themeToolbar = createThemeToolbar(themeSurface, theme, motion);
  const components = createComponentsScreen(componentsScreen, (page) => navigate({ screen: 'components', page }), motion,
    () => themeToolbar.top);
  const textWorkspace = createTextWorkspace(textScreen, glyphFonts, clock.invalidate, events.signal, motion);
  let appliedThemeRevision = -1;
  let activeIcon: IconId | undefined;
  let activePage: ComponentPage | undefined;
  const navigation = createScreenNavigation(navigationElement,
    (screen) => navigate(screen === 'components' ? { screen, page: activePage ?? 'button' } : { screen }), motion, () => {
      const width = canvas.clientWidth, height = canvas.clientHeight;
      if (activeScreen === 'components') return layoutComponentWorkspace(width, height).toolbarFrame;
      return appToolbarFrame(width, height);
    }, () => navigate({ screen: 'icons' }));
  const tooltips = createTooltipController(window, events.signal, motion);

  let coverRequested = false;
  async function loadAfterglowCover(): Promise<void> {
    coverRequested = true;
    try {
      const response = await fetch(afterglowCoverUrl, { signal: events.signal });
      if (!response.ok) throw new Error(`Could not load the Afterglow cover (HTTP ${response.status}).`);
      await uploadImage(AFTERGLOW_COVER_ID, await response.blob(), events.signal);
      clock.invalidate();
    } catch (error) {
      if (!events.signal.aborted) showError(error);
    }
  }

  function navigate(route: Route): void {
    switchScreen(route);
    const detail = route.icon ?? route.page;
    const hash = `#${route.screen}${detail ? `/${detail}` : ''}`;
    if (location.hash !== hash) location.hash = hash;
  }

  function switchScreen({ screen, icon, page = 'button' }: Route): void {
    const changed = activeScreen !== screen || activeIcon !== icon;
    const pageChanged = screen === 'components' && (changed || activePage !== page);
    if (!changed && !pageChanged) return;
    tooltips.reset();
    clock.invalidate();
    if (pageChanged) {
      activePage = page;
      components.setPage(page);
      document.title = `${componentPageNames[page]} · Components · Renderer playground`;
    }
    // A page change keeps the component library and its theme inspector mounted.
    if (!changed) return;
    const focused = document.activeElement;
    // Paint controls and native editing inputs can live outside the screen wrapper.
    const restoreFocus = focused !== null && focused !== document.body && focused !== document.documentElement
      && !navigationElement.contains(focused);
    theme.finishEditing();
    const isEditor = screen === 'editor';
    const isIconEditor = screen === 'icons' && icon !== undefined;
    const isCatalog = screen === 'icons' && !isIconEditor;
    const isComponents = screen === 'components';
    const isText = screen === 'text';
    // End edits before hiding their controls; keep each screen's state alive.
    if (!isEditor) editor.setActive(false);
    if (!isIconEditor) iconEditor.setActive(false);
    if (!isComponents) components.setActive(false);
    if (!isText) textWorkspace.deactivate();
    theme.setActive(isComponents);
    themeToolbar.setActive(isComponents);
    editorScreen.hidden = !isEditor;
    editorScreen.inert = !isEditor;
    catalogScreen.hidden = !isCatalog;
    catalogScreen.inert = !isCatalog;
    iconEditorScreen.hidden = !isIconEditor;
    iconEditorScreen.inert = !isIconEditor;
    componentsScreen.hidden = !isComponents;
    componentsScreen.inert = !isComponents;
    textScreen.hidden = !isText;
    textScreen.inert = !isText;
    if (isText) void textWorkspace.activate();
    catalog.setActive(isCatalog);
    if (isIconEditor) { iconEditor.open(icon); iconEditor.setActive(true); }
    if (isEditor) {
      editor.setActive(true);
      if (!glassDemo && !coverRequested) void loadAfterglowCover();
    }
    if (isComponents) components.setActive(true);
    activeScreen = screen;
    activeIcon = isIconEditor ? icon : undefined;
    navigation.setScreen(screen);
    navigation.setBackVisible(isIconEditor);
    document.body.dataset.screen = screen;
    if (!isComponents) document.title = isEditor ? 'Renderer playground'
      : isText ? 'Text · Renderer playground' : isIconEditor ? `${icon} · Icon editor` : 'Icons · Renderer playground';
    canvas.setAttribute('aria-label', isEditor ? 'WebGPU canvas'
      : isIconEditor ? `Editing ${icon} path points`
      : isText ? 'Text specimen' : isComponents ? 'Component explorer' : 'Icon catalog');
    if (restoreFocus) {
      (isEditor ? editorScreen.querySelector<SVGSVGElement>('#editor-surface')!
        : isText ? textScreen : isIconEditor ? iconEditorScreen : isComponents ? componentsScreen : catalogScreen)
        .focus({ preventScroll: true });
    }
  }
  window.addEventListener('hashchange', () => switchScreen(readRoute()), { signal: events.signal });
  observeFrameInputs(canvas, clock.invalidate, events.signal);
  switchScreen(readRoute());

  function frame(timestamp: number): void {
    try {
      motion.sample(timestamp);
      editor.updateMotion();
      iconEditor.updateMotion();
      if (appliedThemeRevision !== themeRevision()) {
        for (const id of colorTokenIds) {
          const { r, g, b, a } = themeColor(id);
          document.documentElement.style.setProperty(`--theme-${id}`, `rgb(${r * 255} ${g * 255} ${b * 255} / ${a})`);
        }
        appliedThemeRevision = themeRevision();
      }
      const themeOverlay = theme.overlay;
      const dock = navigation.overlay;
      const current = activeScreen === 'editor' ? editor
        : activeScreen === 'text' ? textWorkspace
        : activeScreen === 'components' ? components : activeIcon ? iconEditor : catalog;
      const overlay = current.overlay;
      const layers = [...uiLayers(overlay), dock, ...uiLayers(themeToolbar.overlay), ...uiLayers(themeOverlay)];
      const target = tooltips.resolve(layers.flatMap((layer) => layer.tooltipTargets ?? []), timestamp);
      clock.wakeAt(tooltips.nextDeadline);
      const isText = activeScreen === 'text';
      const tooltip = target && tooltips.render(target, canvas.clientWidth, canvas.clientHeight);
      if (tooltip) layers.push(...uiLayers(tooltip));
      if (activeScreen === 'editor') {
        editor.setUiOccluders(overlay, [...dock.rectangles, ...(tooltip?.rectangles ?? [])]);
      }
      renderer.render(current.scene, {
        rectangles: [], labels: [], icons: [],
        layers: drawGlyphLabels(layers, shapeUiLabel),
      }, activeScreen === 'editor' ? editor.camera : isText ? textWorkspace.camera : undefined,
      isText ? textWorkspace.glyphRuns : undefined);
    } catch (error) {
      stop();
      showError(error);
    }
  }

  import.meta.hot?.dispose(() => {
    stop();
    navigation.destroy();
    catalog.destroy();
    iconEditor.destroy();
    components.destroy();
    themeToolbar.destroy();
    theme.destroy();
    editor.destroy();
    renderer.destroy();
  });
}

start().catch(showError);
