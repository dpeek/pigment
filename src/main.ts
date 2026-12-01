import './style.css';
import { scene } from './example-scene';
import { createRenderer } from './renderer';
import { createEditor } from './editor/editor';
import { createIconCatalog } from './screens/icon-catalog';
import { createIconEditor } from './screens/icon-editor';
import { createScreenNavigation } from './screen-navigation';
import type { Screen } from './app-layout';
import { isIconId } from './icons';
import type { IconId } from './icons';

type Route = { screen: Screen; icon?: IconId };

function readRoute(): Route {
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
  const navigationElement = document.querySelector<HTMLElement>('#screen-navigation')!;
  const events = new AbortController();
  let frameId = 0;
  let stopped = false;

  function stop(): void {
    stopped = true;
    cancelAnimationFrame(frameId);
  }

  const renderer = await createRenderer(canvas, (error) => {
    stop();
    showError(error);
  });
  const editor = createEditor(canvas, scene);
  const catalog = createIconCatalog(catalogScreen, (icon) => navigate({ screen: 'icons', icon }));
  const iconEditor = createIconEditor(iconEditorScreen, () => navigate({ screen: 'icons' }));
  let activeScreen: Screen = 'editor';
  let activeIcon: IconId | undefined;
  const navigation = createScreenNavigation(navigationElement, (screen) => navigate({ screen }));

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
    const isEditor = screen === 'editor';
    const isIconEditor = !isEditor && icon !== undefined;
    // End edits before hiding their controls; keep both screens' state alive.
    if (!isEditor) editor.setActive(false);
    if (!isIconEditor) iconEditor.setActive(false);
    editorScreen.hidden = !isEditor;
    editorScreen.inert = !isEditor;
    catalogScreen.hidden = isEditor || isIconEditor;
    catalogScreen.inert = isEditor || isIconEditor;
    iconEditorScreen.hidden = !isIconEditor;
    iconEditorScreen.inert = !isIconEditor;
    catalog.setActive(!isEditor && !isIconEditor);
    if (isIconEditor) { iconEditor.open(icon); iconEditor.setActive(true); }
    if (isEditor) editor.setActive(true);
    activeScreen = screen;
    activeIcon = isIconEditor ? icon : undefined;
    navigation.setScreen(screen);
    document.body.dataset.screen = screen;
    document.title = isEditor ? 'Renderer playground'
      : isIconEditor ? `${icon} · Icon editor` : 'Icons · Renderer playground';
    canvas.setAttribute('aria-label', isEditor ? 'WebGPU canvas'
      : isIconEditor ? `Editing ${icon} path points` : 'Icon catalog');
    if (restoreFocus && changed) {
      (isEditor ? editorScreen.querySelector<SVGSVGElement>('#editor-surface')!
        : isIconEditor ? iconEditorScreen : catalogScreen)
        .focus({ preventScroll: true });
    }
  }
  window.addEventListener('hashchange', () => switchScreen(readRoute()), { signal: events.signal });
  switchScreen(readRoute());

  function frame(): void {
    if (stopped) return;

    try {
      const navigationOverlay = navigation.overlay;
      editor.setUiOccluders(navigationOverlay.rectangles);
      const current = activeScreen === 'editor' ? editor : activeIcon ? iconEditor : catalog;
      const overlay = current.overlay;
      renderer.render(current.scene, {
        ...overlay, layers: [...(overlay.layers ?? []), navigationOverlay],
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
    editor.destroy();
    renderer.destroy();
  });

  frame();
}

start().catch(showError);
