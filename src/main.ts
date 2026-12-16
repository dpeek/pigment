import "./style.css";
import {
  connectBoard,
  openBoard,
  requestViewLink,
  rootPage,
  subscribeBoardView,
} from "./board/client";
import { showBoardHome, showGalleryItem, trackBoard } from "./board/home";
import { openIdentity } from "./board/identity";
import { createGalleryCaption } from "./board/gallery-caption";
import { createPublicTag } from "./board/submission";
import { createSharePreview, renderShareImage } from "./board/preview";
import { createBoardShareToolbar } from "./board/share";
import { createBoardImages, withImageBitmap } from "./board/image-client";
import { boardBounds, createBoardViewer } from "./board/viewer";
import {
  AFTERGLOW_COLLAPSED_FRAMES,
  AFTERGLOW_COVER_ID,
  EXAMPLE_SCENE_BOUNDS,
  scene,
} from "./example-scene";
import afterglowCoverUrl from "./assets/pigment.jpeg";
import { createBundledGlyphFonts } from "./bundled-glyph-fonts";
import { createLiquidGlassScene } from "./liquid-glass-scene";
import { createRenderer } from "./renderer";
import { createFrameClock } from "./core/frame-clock";
import type { Camera } from "./core/camera";
import type { Scene } from "./scene";
import { createMotion } from "./core/motion";
import { observeFrameInputs } from "./app-invalidation";
import { createEditor } from "./editor/editor";
import { initialCopyCamera, initialSceneCamera } from "./editor/initial-camera";
import { createZoomToolbar } from "./editor/zoom-toolbar";
import {
  componentPageNames,
  type ComponentPage,
} from "./screens/component-navigation";
import { createThemePanel } from "./ui/theme-panel";
import { createThemeToolbar } from "./ui/theme-toolbar";
import { loadThemeOverrides } from "./ui/theme-overrides";
import { uiLayers, type UiLayer, type UiOverlay } from "./ui";
import { createLabelShaper, drawGlyphLabels } from "./ui/glyph-labels";
import { setUiLabelShaper, shapeUiLabel } from "./ui/text";
import { createTooltipController } from "./ui/tooltip";
import { createScreenNavigation } from "./screen-navigation";
import {
  appToolbarFrame,
  layoutComponentWorkspace,
  type Screen,
} from "./app-layout";
import { isIconId } from "./icons";
import type { IconId } from "./icons";
import { colorTokenIds, themeColor, themeRevision } from "./theme";
import { DEFAULT_FONT_FAMILY, DEFAULT_TEXT_FAMILY } from "./font";
import { setDocumentTextFaces } from "./text-layout";

type Route = { screen: Screen; icon?: IconId; page?: ComponentPage };

function readRoute(): Route {
  if (
    location.hash === "#colors" ||
    location.hash === "#components" ||
    location.hash.startsWith("#components/")
  ) {
    const page = location.hash.slice("#components/".length);
    return {
      screen: "components",
      page: Object.hasOwn(componentPageNames, page)
        ? (page as ComponentPage)
        : "button",
    };
  }
  if (location.hash === "#text") return { screen: "text" };
  if (location.hash === "#icons") return { screen: "icons" };
  if (location.hash.startsWith("#icons/")) {
    const id = location.hash.slice("#icons/".length);
    return { screen: "icons", icon: isIconId(id) ? id : undefined };
  }
  return { screen: "editor" };
}

function showError(error: unknown): void {
  console.error(error);
  const message = document.querySelector<HTMLParagraphElement>("#error")!;
  message.textContent = error instanceof Error ? error.message : String(error);
  message.hidden = false;
}

function showBoardStatus(output: HTMLOutputElement, message: string): void {
  const visible =
    !!message &&
    message !== "Saved" &&
    message !== "Live" &&
    message !== "Connecting…";
  output.hidden = !visible;
  output.value = visible ? message : "";
}

function applyTheme() {
  for (const id of colorTokenIds) {
    const { r, g, b, a } = themeColor(id);
    document.documentElement.style.setProperty(
      `--theme-${id}`,
      `rgb(${r * 255} ${g * 255} ${b * 255} / ${a})`,
    );
  }
}

async function start(): Promise<void> {
  const identity = openIdentity();
  if (rootPage() === "new") await identity;
  const board = await openBoard();
  if (board)
    document.querySelector<HTMLElement>("#board-header")!.hidden = false;
  loadThemeOverrides();
  const events = new AbortController();
  if (rootPage() === "home") {
    document.body.dataset.screen = "home";
    applyTheme();
    showBoardHome(events.signal, identity);
    // The playground uses hash routes on the same pathname as the gallery.
    window.addEventListener("hashchange", () => location.reload(), {
      signal: events.signal,
    });
    import.meta.hot?.dispose(() => events.abort());
    return;
  }
  const canvas = document.querySelector<HTMLCanvasElement>("#canvas")!;
  const editorScreen = document.querySelector<HTMLElement>("#editor-screen")!;
  const catalogScreen = document.querySelector<HTMLElement>(
    "#icon-catalog-screen",
  )!;
  const iconEditorScreen = document.querySelector<HTMLElement>(
    "#icon-editor-screen",
  )!;
  const textScreen = document.querySelector<HTMLElement>("#text-screen")!;
  const componentsScreen =
    document.querySelector<HTMLElement>("#components-screen")!;
  const themeSurface = document.querySelector<HTMLElement>("#theme-panel")!;
  const navigationElement =
    document.querySelector<HTMLElement>("#screen-navigation")!;
  let drawWorkspace: ((timestamp: number) => void) | undefined;
  const clock = createFrameClock((timestamp) => {
    if (!drawWorkspace) return;
    try {
      motion.sample(timestamp);
      if (appliedThemeRevision !== themeRevision()) {
        applyTheme();
        appliedThemeRevision = themeRevision();
      }
      drawWorkspace(timestamp);
    } catch (error) {
      stop();
      showError(error);
    }
  });
  let appliedThemeRevision = -1;
  const motion = createMotion(clock.invalidate);
  let activeScreen: Screen | undefined;
  const glyphFonts = createBundledGlyphFonts(events.signal, (loaded) => {
    if (loaded) setUiLabelShaper(createLabelShaper(glyphFonts.faces));
    if (drawWorkspace) clock.invalidate();
  });

  function stop(): void {
    clock.destroy();
    motion.destroy();
    events.abort();
    setUiLabelShaper(undefined);
    setDocumentTextFaces(undefined);
  }

  const params = new URLSearchParams(location.search);
  const paths = params.get("paths");
  // Resolve document fonts before measuring the initial scene and storing its bounds.
  const fontReady = document.fonts
    .load(`16px "${DEFAULT_FONT_FAMILY}"`)
    .catch((error) => {
      console.warn(
        "Using the system font because the default font failed to load.",
        error,
      );
    });
  const outlinesReady = Promise.all([
    glyphFonts.load(DEFAULT_TEXT_FAMILY),
    glyphFonts.load("katagami-mono"),
    glyphFonts.load("katagami-serif"),
  ]);
  const renderer = await createRenderer(
    canvas,
    (error) => {
      stop();
      showError(error);
    },
    {
      pathBackend:
        paths === "canvas" || paths === "slug" || paths === "slug-direct"
          ? paths
          : undefined,
      gpuTiming: params.get("gpuTiming") === "1",
    },
  );
  await Promise.all([fontReady, outlinesReady]);
  if (events.signal.aborted) {
    renderer.destroy();
    return;
  }
  if (!glyphFonts.faces[DEFAULT_TEXT_FAMILY]) {
    renderer.destroy();
    stop();
    throw new Error(
      "Could not load the Katagami Sans outlines needed for document text.",
    );
  }
  setDocumentTextFaces(glyphFonts.faces);
  if (rootPage() === "review") {
    document.body.dataset.screen = "review";
    applyTheme();
    const { openReview } = await import("./board/review.ts");
    openReview(renderer, events.signal);
    import.meta.hot?.dispose(() => {
      stop();
      renderer.destroy();
    });
    return;
  }
  const preference = matchMedia("(prefers-reduced-motion: reduce)");
  motion.setReducedMotion(preference.matches);
  preference.addEventListener(
    "change",
    () => motion.setReducedMotion(preference.matches),
    { signal: events.signal },
  );
  document.body.dataset.pathBackend = renderer.getStats().pathBackend;
  observeFrameInputs(canvas, clock.invalidate, events.signal);
  let session: ReturnType<typeof connectBoard> | undefined;
  const gallery =
    board && "community" in board
      ? showGalleryItem(
          canvas,
          board.community,
          clock.invalidate,
          events.signal,
        )
      : undefined;
  const recent =
    board && !("community" in board)
      ? trackBoard(board, renderer, events.signal, () => {
          const snapshot = session?.savedSnapshot;
          if (!snapshot || !boardImages?.hasImages(snapshot.scene)) return;
          return snapshot.revision;
        })
      : undefined;
  const boardImages = board
    ? createBoardImages(
        board,
        renderer,
        () => {
          recent?.schedule();
          clock.invalidate();
        },
        events.signal,
      )
    : undefined;
  function boardToolbar(focusTarget: () => HTMLElement) {
    const controls = document.querySelector<HTMLElement>("#board-controls")!;
    controls.hidden = false;
    return createBoardShareToolbar(
      canvas,
      controls,
      gallery
        ? {
            remix: async () => {
              await identity;
              return gallery.remix();
            },
          }
        : {
            capture: recent!.capture,
            duplicate: async () => {
              await identity;
              return recent!.duplicate(session);
            },
            forget: recent!.forget,
            links:
              board?.access === "edit"
                ? {
                    view: () => requestViewLink(board, events.signal),
                    preview: createSharePreview(
                      location.pathname + "/preview",
                      () => session?.savedSnapshot,
                      boardImages!.hasImages,
                      (scene) => renderShareImage(renderer, scene),
                      events.signal,
                    ),
                  }
                : undefined,
          },
      focusTarget,
      clock.invalidate,
      events.signal,
      motion,
    );
  }
  const tooltips = createTooltipController(window, events.signal, motion);

  function drawOverlay(
    overlay: UiOverlay,
    extra: readonly UiLayer[],
    timestamp: number,
  ) {
    const layers = [...uiLayers(overlay), ...extra];
    const target = tooltips.resolve(
      layers.flatMap((layer) => layer.tooltipTargets ?? []),
      timestamp,
    );
    clock.wakeAt(tooltips.nextDeadline);
    const tooltip =
      target &&
      tooltips.render(target, canvas.clientWidth, canvas.clientHeight);
    if (tooltip) layers.push(...uiLayers(tooltip));
    return {
      rectangles: [],
      labels: [],
      icons: [],
      layers: drawGlyphLabels(layers, shapeUiLabel),
      foreground: overlay.foreground,
    };
  }

  async function createPlayback(
    initial: Scene,
    signal: AbortSignal,
    camera?: Camera,
  ) {
    const { createBoardComponentPlayback } =
      await import("./board/component-playback");
    signal.throwIfAborted();
    const controls = createBoardComponentPlayback(
      canvas,
      clock.invalidate,
      signal,
    );
    const viewer = createBoardViewer(
      canvas,
      initial,
      clock.invalidate,
      signal,
      {
        initialCamera: camera,
        motion,
      },
    );
    return {
      viewer,
      applyBoardScene: viewer.applyBoardScene,
      render(composeOverlay: (overlay: UiOverlay) => UiOverlay) {
        viewer.updateMotion();
        const { overlay, playback } = controls.render(
          viewer.scene,
          viewer.camera,
        );
        renderer.render(
          viewer.scene,
          composeOverlay(overlay),
          viewer.camera,
          undefined,
          playback,
        );
      },
    };
  }

  if (board?.access === "view") {
    editorScreen.hidden = editorScreen.inert = true;
    navigationElement.hidden = true;
    const share = boardToolbar(() => canvas);
    canvas.tabIndex = 0;
    canvas.setAttribute("aria-label", "Read-only artboard");
    document.body.dataset.screen = "viewer";
    const status = document.querySelector<HTMLOutputElement>("#viewer-status")!;
    const playback = await createPlayback(board.scene, events.signal);
    const { viewer } = playback;
    const caption =
      gallery ?? createGalleryCaption(canvas, clock.invalidate, events.signal);
    const zoomToolbar = createZoomToolbar(
      canvas,
      {
        zoomIn: viewer.zoomIn,
        zoomOut: viewer.zoomOut,
        resetZoom: viewer.fit,
      },
      motion,
      {
        parent: document.body,
        semanticPrefix: "viewer",
        id: "viewer-zoom-toolbar",
        resetLabel: "Fit to content",
      },
    );
    events.signal.addEventListener("abort", zoomToolbar.destroy, {
      once: true,
    });
    if ("syncUrl" in board)
      subscribeBoardView(
        board,
        (scene) => {
          boardImages?.hydrate(scene);
          viewer.applyBoardScene(scene);
          recent?.schedule(viewer.scene);
        },
        (message) => {
          showBoardStatus(status, message);
        },
        events.signal,
      );
    drawWorkspace = (timestamp) =>
      playback.render((overlay) => {
        zoomToolbar.update(viewer.camera.zoom, false, viewer.minZoom);
        return drawOverlay(
          overlay,
          [
            ...uiLayers(zoomToolbar.overlay),
            share.overlay,
            ...caption.layers({ ...viewer.scene, creator: board.creator }),
          ],
          timestamp,
        );
      });
    clock.invalidate();
    import.meta.hot?.dispose(() => {
      stop();
      renderer.destroy();
    });
    return;
  }

  const glassDemo = params.get("demo") === "glass";
  async function uploadImage(
    assetId: string,
    blob: Blob,
    signal: AbortSignal,
  ): Promise<void> {
    await withImageBitmap(blob, signal, (bitmap) =>
      renderer.registerImage(assetId, bitmap),
    );
  }
  let preview: Awaited<ReturnType<typeof createPlayback>> | undefined;
  let previewSession: AbortController | undefined;
  let loadingPreview = false;
  const initialScene =
    board?.scene ??
    (glassDemo
      ? createLiquidGlassScene(canvas.clientWidth, canvas.clientHeight)
      : scene);
  // Only remixes and duplicates start at revision zero with artwork.
  const copyBounds = board?.revision === 0 && boardBounds(board.scene);
  const editor = createEditor(canvas, initialScene, {
    motion,
    clock,
    board: board
      ? {
          creator: board.creator,
          publicTag: createPublicTag(
            () => session,
            clock.invalidate,
            events.signal,
            board.creator?.username,
          ),
          commit(operations) {
            boardImages?.hydrate(editor.scene);
            recent?.schedule(editor.scene);
            session?.commit(operations);
          },
        }
      : undefined,
    preview: board
      ? {
          viewport: canvas,
          toggle: togglePreview,
          zoomControls: () => preview?.viewer,
        }
      : undefined,
    importImage:
      boardImages?.importImage ??
      (async (file, signal) => {
        const assetId = `image-${crypto.randomUUID()}`;
        await uploadImage(assetId, file, signal);
        return assetId;
      }),
    removeImage: boardImages?.discardImport ?? renderer.removeImage,
    initialCamera: copyBounds
      ? initialCopyCamera(copyBounds, canvas.clientWidth, canvas.clientHeight)
      : board || glassDemo
        ? undefined
        : initialSceneCamera(
            EXAMPLE_SCENE_BOUNDS,
            canvas.clientWidth,
            canvas.clientHeight,
          ),
    initialCollapsedFrameIds:
      board || glassDemo ? undefined : AFTERGLOW_COLLAPSED_FRAMES,
  });
  async function togglePreview() {
    if (loadingPreview) return;
    if (previewSession) {
      previewSession.abort();
      previewSession = undefined;
      preview = undefined;
    } else {
      const scope = new AbortController();
      const signal = AbortSignal.any([scope.signal, events.signal]);
      loadingPreview = true;
      try {
        preview = await createPlayback(editor.scene, signal, editor.camera);
        previewSession = scope;
      } catch (error) {
        scope.abort();
        if (!events.signal.aborted) showError(error);
        return;
      } finally {
        loadingPreview = false;
      }
    }
    const playing = !!preview;
    editorScreen.hidden = editorScreen.inert = playing;
    editor.setActive(!playing);
    preview?.applyBoardScene(editor.scene);
    if (playing) canvas.tabIndex = 0;
    else canvas.removeAttribute("tabindex");
    canvas.setAttribute(
      "aria-label",
      playing ? "Artboard preview" : "WebGPU canvas",
    );
    document.body.dataset.screen = playing ? "preview" : "editor";
    clock.invalidate();
  }

  if (board) {
    const status = document.querySelector<HTMLOutputElement>("#board-status")!;
    navigationElement.hidden = true;
    editorScreen.setAttribute("role", "region");
    editorScreen.removeAttribute("aria-labelledby");
    editorScreen.setAttribute("aria-label", "Artboard editor");
    activeScreen = "editor";
    document.body.dataset.screen = activeScreen;
    const share = boardToolbar(() =>
      preview
        ? canvas
        : document.querySelector<HTMLElement>("#editor-surface")!,
    );
    session = connectBoard(
      board,
      (scene) => {
        editor.applyBoardScene(scene);
        boardImages?.hydrate(editor.scene);
        recent?.schedule(editor.scene);
        preview?.applyBoardScene(editor.scene);
      },
      (message) => {
        showBoardStatus(status, message);
      },
      events.signal,
    );
    drawWorkspace = (timestamp) => {
      if (preview) {
        preview.render((overlay) =>
          drawOverlay(
            overlay,
            [...uiLayers(editor.overlay), share.overlay],
            timestamp,
          ),
        );
        return;
      }
      editor.updateMotion();
      renderer.render(
        editor.scene,
        drawOverlay(editor.overlay, [share.overlay], timestamp),
        editor.camera,
      );
    };
    clock.invalidate();
    import.meta.hot?.dispose(() => {
      stop();
      editor.destroy();
      renderer.destroy();
    });
    return;
  }

  const [
    { createIconCatalog },
    { createIconEditor },
    { createComponentsScreen },
    { createTextWorkspace },
  ] = await Promise.all([
    import("./screens/icon-catalog"),
    import("./screens/icon-editor"),
    import("./screens/components"),
    import("./screens/text-workspace"),
  ]);
  const catalog = createIconCatalog(
    catalogScreen,
    (icon) => navigate({ screen: "icons", icon }),
    undefined,
    motion,
  );
  const iconEditor = createIconEditor(
    iconEditorScreen,
    () => navigate({ screen: "icons" }),
    motion,
  );
  const theme = createThemePanel(themeSurface, motion);
  const themeToolbar = createThemeToolbar(themeSurface, theme, motion);
  const components = createComponentsScreen(
    componentsScreen,
    (page) => navigate({ screen: "components", page }),
    motion,
    () => themeToolbar.top,
  );
  const textWorkspace = createTextWorkspace(
    textScreen,
    glyphFonts,
    clock.invalidate,
    events.signal,
    motion,
  );
  let activeIcon: IconId | undefined;
  let activePage: ComponentPage | undefined;
  const navigation = createScreenNavigation(
    navigationElement,
    (screen) =>
      navigate(
        screen === "components"
          ? { screen, page: activePage ?? "button" }
          : { screen },
      ),
    motion,
    () => {
      const width = canvas.clientWidth,
        height = canvas.clientHeight;
      if (activeScreen === "components")
        return layoutComponentWorkspace(width, height).toolbarFrame;
      return appToolbarFrame(width, height);
    },
    () => navigate({ screen: "icons" }),
  );
  let coverRequested = false;
  async function loadAfterglowCover(): Promise<void> {
    coverRequested = true;
    try {
      const response = await fetch(afterglowCoverUrl, {
        signal: events.signal,
      });
      if (!response.ok)
        throw new Error(
          `Could not load the Afterglow cover (HTTP ${response.status}).`,
        );
      await uploadImage(
        AFTERGLOW_COVER_ID,
        await response.blob(),
        events.signal,
      );
      clock.invalidate();
    } catch (error) {
      if (!events.signal.aborted) showError(error);
    }
  }

  function navigate(route: Route): void {
    switchScreen(route);
    const detail = route.icon ?? route.page;
    const hash = `#${route.screen}${detail ? `/${detail}` : ""}`;
    if (location.hash !== hash) location.hash = hash;
  }

  function switchScreen({ screen, icon, page = "button" }: Route): void {
    const changed = activeScreen !== screen || activeIcon !== icon;
    const pageChanged =
      screen === "components" && (changed || activePage !== page);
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
    const restoreFocus =
      focused !== null &&
      focused !== document.body &&
      focused !== document.documentElement &&
      !navigationElement.contains(focused);
    theme.finishEditing();
    const isEditor = screen === "editor";
    const isIconEditor = screen === "icons" && icon !== undefined;
    const isCatalog = screen === "icons" && !isIconEditor;
    const isComponents = screen === "components";
    const isText = screen === "text";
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
    if (isIconEditor) {
      iconEditor.open(icon);
      iconEditor.setActive(true);
    }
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
    if (!isComponents)
      document.title = isEditor
        ? "Renderer playground"
        : isText
          ? "Text · Renderer playground"
          : isIconEditor
            ? `${icon} · Icon editor`
            : "Icons · Renderer playground";
    canvas.setAttribute(
      "aria-label",
      isEditor
        ? "WebGPU canvas"
        : isIconEditor
          ? `Editing ${icon} path points`
          : isText
            ? "Text specimen"
            : isComponents
              ? "Component explorer"
              : "Icon catalog",
    );
    if (restoreFocus) {
      (isEditor
        ? editorScreen.querySelector<HTMLElement>("#editor-surface")!
        : isText
          ? textScreen
          : isIconEditor
            ? iconEditorScreen
            : isComponents
              ? componentsScreen
              : catalogScreen
      ).focus({ preventScroll: true });
    }
  }
  window.addEventListener(
    "hashchange",
    () => {
      if (rootPage() === "home") location.reload();
      else switchScreen(readRoute());
    },
    { signal: events.signal },
  );
  drawWorkspace = (timestamp) => {
    editor.updateMotion();
    iconEditor.updateMotion();
    const current =
      activeScreen === "editor"
        ? editor
        : activeScreen === "text"
          ? textWorkspace
          : activeScreen === "components"
            ? components
            : activeIcon
              ? iconEditor
              : catalog;
    const extra = [
      navigation.overlay,
      ...uiLayers(themeToolbar.overlay),
      ...uiLayers(theme.overlay),
    ];
    const isText = activeScreen === "text";
    renderer.render(
      current.scene,
      drawOverlay(current.overlay, extra, timestamp),
      activeScreen === "editor"
        ? editor.camera
        : isText
          ? textWorkspace.camera
          : undefined,
      isText ? textWorkspace.glyphRuns : undefined,
    );
  };
  switchScreen(readRoute());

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
