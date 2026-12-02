import './style.css';
import { scene } from './example-scene';
import { createLiquidGlassScene } from './liquid-glass-scene';
import { createRenderer } from './renderer';
import { createEditor } from './editor/editor';
import { createIconCatalog } from './screens/icon-catalog';
import { createIconEditor } from './screens/icon-editor';
import { createComponentsScreen } from './screens/components';
import { createThemePanel } from './ui/theme-panel';
import { uiLayers } from './ui';
import { createTooltipController, renderTooltip } from './ui/tooltip';
import type { UiLayer } from './ui';
import { createScreenNavigation } from './screen-navigation';
import type { Screen } from './app-layout';
import { appSidebarBounds } from './app-layout';
import { isIconId } from './icons';
import type { IconId } from './icons';
import { colorTokenIds, themeColor, themeRevision } from './theme';

type Route = { screen: Screen; icon?: IconId };

function readRoute(): Route {
  if (location.hash === '#components') return { screen: 'components' };
  if (location.hash === '#colors') return { screen: 'components' };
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
  const canvas = document.querySelector<HTMLCanvasElement>('#canvas')!;
  const editorScreen = document.querySelector<HTMLElement>('#editor-screen')!;
  const catalogScreen = document.querySelector<HTMLElement>('#icon-catalog-screen')!;
  const iconEditorScreen = document.querySelector<HTMLElement>('#icon-editor-screen')!;
  const componentsScreen = document.querySelector<HTMLElement>('#components-screen')!;
  const themeSurface = document.querySelector<HTMLElement>('#theme-panel')!;
  const navigationElement = document.querySelector<HTMLElement>('#screen-navigation')!;
  const events = new AbortController();
  let frameId = 0;
  let stopped = false;

  function stop(): void {
    stopped = true;
    cancelAnimationFrame(frameId);
  }

  const params = new URLSearchParams(location.search);
  const paths = params.get('paths');
  const renderer = await createRenderer(canvas, (error) => {
    stop();
    showError(error);
  }, { pathBackend: paths === 'canvas' || paths === 'slug' || paths === 'slug-direct' ? paths : undefined,
    gpuTiming: params.get('gpuTiming') === '1' });
  document.body.dataset.pathBackend = renderer.getStats().pathBackend;
  const editor = createEditor(canvas, params.get('demo') === 'glass'
    ? createLiquidGlassScene(canvas.clientWidth, canvas.clientHeight) : scene);
  const catalog = createIconCatalog(catalogScreen, (icon) => navigate({ screen: 'icons', icon }));
  const iconEditor = createIconEditor(iconEditorScreen, () => navigate({ screen: 'icons' }));
  const components = createComponentsScreen(componentsScreen);
  const theme = createThemePanel(themeSurface);
  let appliedThemeRevision = -1;
  let activeScreen: Screen = 'editor';
  let activeIcon: IconId | undefined;
  const navigation = createScreenNavigation(navigationElement, (screen) => navigate({ screen }));
  const tooltips = createTooltipController(window, events.signal);

  function navigate(route: Route): void {
    switchScreen(route);
    const hash = `#${route.screen}${route.icon ? `/${route.icon}` : ''}`;
    if (location.hash !== hash) location.hash = hash;
  }

  function switchScreen({ screen, icon }: Route): void {
    const changed = activeScreen !== screen || activeIcon !== icon;
    const focused = document.activeElement;
    // Paint controls and native editing inputs can live outside the screen wrapper.
    const restoreFocus = focused !== null && focused !== document.body && focused !== document.documentElement
      && !navigationElement.contains(focused);
    if (changed) { tooltips.reset(); theme.finishEditing(); }
    const isEditor = screen === 'editor';
    const isIconEditor = screen === 'icons' && icon !== undefined;
    const isCatalog = screen === 'icons' && !isIconEditor;
    const isComponents = screen === 'components';
    // End edits before hiding their controls; keep each screen's state alive.
    if (!isEditor) editor.setActive(false);
    if (!isIconEditor) iconEditor.setActive(false);
    if (!isComponents) components.setActive(false);
    theme.setActive(isComponents);
    editorScreen.hidden = !isEditor;
    editorScreen.inert = !isEditor;
    catalogScreen.hidden = !isCatalog;
    catalogScreen.inert = !isCatalog;
    iconEditorScreen.hidden = !isIconEditor;
    iconEditorScreen.inert = !isIconEditor;
    componentsScreen.hidden = !isComponents;
    componentsScreen.inert = !isComponents;
    catalog.setActive(isCatalog);
    if (isIconEditor) { iconEditor.open(icon); iconEditor.setActive(true); }
    if (isEditor) editor.setActive(true);
    if (isComponents) components.setActive(true);
    activeScreen = screen;
    activeIcon = isIconEditor ? icon : undefined;
    navigation.setScreen(screen);
    document.body.dataset.screen = screen;
    document.title = isEditor ? 'Renderer playground'
      : isIconEditor ? `${icon} · Icon editor`
      : isComponents ? 'Components · Renderer playground' : 'Icons · Renderer playground';
    canvas.setAttribute('aria-label', isEditor ? 'WebGPU canvas'
      : isIconEditor ? `Editing ${icon} path points`
      : isComponents ? 'Component explorer' : 'Icon catalog');
    if (restoreFocus && changed) {
      (isEditor ? editorScreen.querySelector<SVGSVGElement>('#editor-surface')!
        : isIconEditor ? iconEditorScreen : isComponents ? componentsScreen : catalogScreen)
        .focus({ preventScroll: true });
    }
  }
  window.addEventListener('hashchange', () => switchScreen(readRoute()), { signal: events.signal });
  switchScreen(readRoute());

  function frame(): void {
    if (stopped) return;

    try {
      if (appliedThemeRevision !== themeRevision()) {
        for (const id of colorTokenIds) {
          const { r, g, b, a } = themeColor(id);
          document.documentElement.style.setProperty(`--theme-${id}`, `rgb(${r * 255} ${g * 255} ${b * 255} / ${a})`);
        }
        appliedThemeRevision = themeRevision();
      }
      const themeOverlay = theme.overlay;
      const dock = navigation.overlay;
      const sidebar = appSidebarBounds(canvas.clientWidth, canvas.clientHeight);
      const sidebarOverlay: UiLayer = {
        rectangles: activeScreen === 'editor' || activeScreen === 'components' ? [{
          type: 'rect', id: 'app-sidebar', ...sidebar, fill: { type: 'solid', color: themeColor('surface') },
        }] : [], labels: [], icons: [],
      };
      const current = activeScreen === 'editor' ? editor : activeScreen === 'components' ? components : activeIcon ? iconEditor : catalog;
      const overlay = current.overlay;
      const layers = [sidebarOverlay, ...uiLayers(overlay), dock, ...uiLayers(themeOverlay)];
      const target = tooltips.resolve(layers.flatMap((layer) => layer.tooltipTargets ?? []));
      const tooltip = target && renderTooltip(target, canvas.clientWidth, canvas.clientHeight);
      if (tooltip) layers.push(...uiLayers(tooltip));
      if (activeScreen === 'editor') {
        editor.setUiOccluders(overlay, [...dock.rectangles, ...sidebarOverlay.rectangles, ...(tooltip?.rectangles ?? [])]);
      }
      renderer.render(current.scene, {
        rectangles: [], labels: [], icons: [],
        layers,
      }, activeScreen === 'editor' ? editor.camera : undefined);
    } catch (error) {
      stop();
      showError(error);
      return;
    }

    frameId = requestAnimationFrame(frame);
  }

  import.meta.hot?.dispose(() => {
    stop();
    events.abort();
    navigation.destroy();
    catalog.destroy();
    iconEditor.destroy();
    components.destroy();
    theme.destroy();
    editor.destroy();
    renderer.destroy();
  });

  frame();
}

start().catch(showError);
