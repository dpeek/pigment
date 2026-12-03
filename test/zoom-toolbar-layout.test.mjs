import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_ZOOM, MIN_ZOOM } from '../src/core/camera.ts';
import { appToolbarFrame, layoutScreenNavigation } from '../src/app-layout.ts';
import { layoutToolbar } from '../src/editor/toolbar-layout.ts';
import { layoutEditorPanels } from '../src/editor/panel-layout.ts';
import { floatingPanelViewport, layoutEditorTopChrome, layoutZoomToolbarBounds, resolveZoomToolbarSize } from '../src/editor/top-chrome-layout.ts';
import { layoutZoomToolbar } from '../src/editor/zoom-toolbar-layout.ts';
import { pickActionToolbarButton } from '../src/ui/action-toolbar-layout.ts';
import { resetMetrics, updateMetric } from '../src/ui/metrics.ts';
import { resetTypography, updateTypography } from '../src/ui/typography.ts';

const overlaps = (a, b) => a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0
  && a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

test('zoom anchors above the inspector in the top-right corner and clears navigation on narrow screens', () => {
  const wide = layoutEditorTopChrome(1280, 720);
  assert.deepEqual(wide.toolbarFrame, appToolbarFrame(1280, 720));
  assert.equal(wide.zoomBounds.x + wide.zoomBounds.width, wide.panelViewport.x + wide.panelViewport.width);
  assert.equal(wide.panelViewport.y, wide.zoomBounds.y + wide.zoomBounds.height + 8);
  assert.equal(wide.zoomBounds.width, resolveZoomToolbarSize().width);
  const navigation = layoutScreenNavigation(1280, 720, wide.toolbarFrame).bounds;
  const [modes, actions] = layoutToolbar(1280, 720).panels;
  assert.equal(navigation.x, wide.toolbarFrame.x);
  assert.equal(navigation.y, wide.toolbarFrame.y);
  assert.equal(wide.zoomBounds.y, navigation.y);
  assert.equal(wide.zoomBounds.x + wide.zoomBounds.width, wide.toolbarFrame.x + wide.toolbarFrame.width);
  assert.equal(modes.x, navigation.x);
  assert.equal(actions.x + actions.width, wide.zoomBounds.x + wide.zoomBounds.width);
  assert.equal(modes.y + modes.height, wide.toolbarFrame.y + wide.toolbarFrame.height);
  assert.equal(actions.y + actions.height, modes.y + modes.height);
  assert.equal(wide.panelViewport.y + wide.panelViewport.height + 8, actions.y);

  const narrow = layoutEditorTopChrome(260, 568);
  const narrowNavigation = layoutScreenNavigation(260, 568, narrow.toolbarFrame).bounds;
  assert.ok(narrow.zoomBounds.y >= narrowNavigation.y + narrowNavigation.height + 8);
  assert.equal(narrow.zoomBounds.x + narrow.zoomBounds.width, 252);
  assert.equal(narrow.panelViewport.y, narrow.zoomBounds.y + narrow.zoomBounds.height + 8);
  assert.equal(narrow.panelViewport.y + narrow.panelViewport.height,
    floatingPanelViewport(260, 568).y + floatingPanelViewport(260, 568).height);
  assert.ok(floatingPanelViewport(260, 568).y < narrow.panelViewport.y,
    'screens without zoom retain their original floating stack position');
});

test('camera limits hide unavailable zoom actions while percentage sizing and the reserved stack stay fixed', () => {
  for (const [width, height] of [[260, 568], [556, 400], [1280, 720]]) {
    const normal = layoutZoomToolbar(width, height);
    const percent = normal.buttons.find(({ action }) => action === 'zoom-reset');
    const right = normal.panel.x + normal.panel.width;
    for (const zoom of [MIN_ZOOM, 0.35, 1, 3.5, MAX_ZOOM]) {
      const current = layoutZoomToolbar(width, height, zoom);
      assert.deepEqual(current.buttons.map(({ action }) => action), [
        ...zoom > MIN_ZOOM ? ['zoom-out'] : [], 'zoom-reset', ...zoom < MAX_ZOOM ? ['zoom-in'] : [],
      ]);
      assert.equal(current.panel.x + current.panel.width, right);
      assert.equal(current.panel.y, normal.panel.y);
      assert.equal(current.panel.height, normal.panel.height);
      assert.equal(current.buttons.find(({ action }) => action === 'zoom-reset').width, percent.width);
      for (const [index, button] of current.buttons.entries()) {
        assert.equal(button.hitBounds.y, current.panel.y);
        assert.equal(button.hitBounds.height, current.panel.height);
        const left = index ? current.buttons[index - 1].hitBounds.x + current.buttons[index - 1].hitBounds.width : current.panel.x;
        assert.equal(button.hitBounds.x, left);
        assert.equal(pickActionToolbarButton(current, { x: left, y: current.panel.y })?.action, button.action);
      }
      const last = current.buttons.at(-1).hitBounds;
      assert.equal(last.x + last.width, right);
    }
    assert.deepEqual(layoutZoomToolbar(width, height, NaN), normal);
  }
});

test('the compact Back navigation leaves room for zoom beside it in a narrow icon editor', () => {
  const frame = appToolbarFrame(300, 568);
  const normal = layoutZoomToolbarBounds(300, 568, frame);
  assert.equal(normal.y, frame.y);
  const navigation = layoutScreenNavigation(300, 568, frame, true);
  assert.deepEqual(navigation.buttons.map(({ action }) => action), ['back']);
  const contextual = layoutZoomToolbarBounds(300, 568, frame, [], navigation.bounds);
  assert.equal(contextual.y, navigation.bounds.y);
  assert.ok(contextual.x >= navigation.bounds.x + navigation.bounds.width + 8);
  assert.equal(contextual.width, resolveZoomToolbarSize().width);
  assert.equal(contextual.x + contextual.width, frame.x + frame.width);
  assert.equal(overlaps(contextual, navigation.bounds), false);
});

test('zoom and accordion bounds stay clear of navigation and bottom actions at live sizes and tiny viewports', (t) => {
  t.after(resetTypography);
  t.after(resetMetrics);
  for (const baseSize of [14, 28]) {
    updateTypography({ baseSize });
    for (const padding of [7, 24]) {
      updateMetric('toolbarPadding', padding);
      for (const [width, height] of [[1280, 720], [704, 805], [556, 400], [390, 720], [260, 568], [180, 240],
        [1280, 100], [320, 80], [12, 20], [0, 0]]) {
        const { panelViewport, toolbarFrame } = layoutEditorTopChrome(width, height);
        const navigation = layoutScreenNavigation(width, height, toolbarFrame).bounds;
        for (const count of [0, 100]) {
          const { layers, detail } = layoutEditorPanels(width, height, count);
          for (const panel of [layers, detail]) {
            assert.ok(Object.values(panel).every(Number.isFinite));
            assert.ok(panel.width >= 0 && panel.height >= 0);
            assert.ok(panel.x >= panelViewport.x && panel.y >= panelViewport.y);
            assert.ok(panel.x + panel.width <= panelViewport.x + panelViewport.width + 1e-9);
            assert.ok(panel.y + panel.height <= panelViewport.y + panelViewport.height + 1e-9);
          }
          assert.ok(layers.y + layers.height <= detail.y);
        }
        for (const zoom of [MIN_ZOOM, 1, MAX_ZOOM]) {
          const current = layoutZoomToolbar(width, height, zoom);
          for (const rect of [panelViewport, current.panel, ...current.buttons.map(({ hitBounds }) => hitBounds)]) {
            assert.ok(Object.values(rect).every(Number.isFinite));
            assert.ok(rect.x >= 0 && rect.y >= 0 && rect.width >= 0 && rect.height >= 0);
            assert.ok(rect.x + rect.width <= width + 1e-9);
            assert.ok(rect.y + rect.height <= height + 1e-9);
            assert.equal(overlaps(rect, navigation), false);
          }
          assert.equal(overlaps(current.panel, panelViewport), false);
          for (const bottom of layoutToolbar(width, height).panels) {
            assert.equal(overlaps(current.panel, bottom), false);
            assert.equal(overlaps(panelViewport, bottom), false);
          }
        }
      }
    }
  }
});
