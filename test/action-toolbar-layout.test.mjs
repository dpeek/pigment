import assert from "node:assert/strict";
import test from "node:test";
import {
  layoutActionToolbarAtCorner,
  layoutSplitActionToolbarInFrame,
  pickActionToolbarButton,
} from "../src/ui/action-toolbar-layout.ts";

const center = (rect) => ({
  x: rect.x + rect.width / 2,
  y: rect.y + rect.height / 2,
});
const near = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

function contiguous(current, panel, buttons) {
  near(buttons[0].hitBounds.x, panel.x);
  for (const [index, button] of buttons.entries()) {
    const hit = button.hitBounds;
    near(hit.y, panel.y);
    near(hit.height, panel.height);
    assert.equal(
      pickActionToolbarButton(current, center(hit))?.action,
      button.action,
    );
    if (index) {
      const previous = buttons[index - 1].hitBounds;
      near(previous.x + previous.width, hit.x);
      assert.equal(
        pickActionToolbarButton(current, { x: hit.x, y: panel.y })?.action,
        button.action,
      );
    }
  }
  const last = buttons.at(-1).hitBounds;
  near(last.x + last.width, panel.x + panel.width);
}

test("all four toolbar corners use the supplied frame edges without adding a margin", () => {
  const frame = { x: 23, y: 37, width: 420, height: 260 };
  const groups = [
    { actions: ["one", "two"], gapBefore: 0 },
    { actions: ["three"], gapBefore: 12 },
  ];
  for (const corner of [
    "top-left",
    "top-right",
    "bottom-left",
    "bottom-right",
  ]) {
    const current = layoutActionToolbarAtCorner(frame, groups, corner, {
      two: 64,
    });
    const { panel, buttons } = current;
    assert.equal(panel.width, 158);
    assert.equal(panel.height, 46);
    assert.equal(
      panel.x,
      corner.endsWith("right") ? frame.x + frame.width - panel.width : frame.x,
    );
    assert.equal(
      panel.y,
      corner.startsWith("bottom")
        ? frame.y + frame.height - panel.height
        : frame.y,
    );
    assert.deepEqual(
      buttons.map(({ width, height }) => [width, height]),
      [
        [32, 32],
        [64, 32],
        [32, 32],
      ],
    );
    assert.equal(buttons[0].x, panel.x + 7);
    assert.equal(buttons[0].y, panel.y + 7);
    assert.equal(buttons[1].x - buttons[0].x - buttons[0].width, 4);
    assert.equal(buttons[2].x - buttons[1].x - buttons[1].width, 12);
    contiguous(current, panel, buttons);
  }
});

test("opposite toolbar corners share proportional sizing and retain an open gap between hit cells", () => {
  const frame = { x: 11, y: 17, width: 84, height: 96 };
  const left = [{ actions: ["select", "draw"], gapBefore: 0 }];
  const right = [{ actions: ["percentage"], gapBefore: 0 }];
  for (const edge of ["top", "bottom"]) {
    const current = layoutSplitActionToolbarInFrame(frame, left, right, {
      edge,
      widths: { percentage: 56 },
    });
    const [modes, actions] = current.panels;
    assert.equal(current.iconSize, 8);
    assert.equal(modes.width, 41);
    assert.equal(actions.width, 35);
    assert.equal(modes.height, 23);
    assert.equal(actions.height, 23);
    assert.equal(modes.x, frame.x);
    assert.equal(actions.x + actions.width, frame.x + frame.width);
    assert.equal(
      modes.y,
      edge === "top" ? frame.y : frame.y + frame.height - modes.height,
    );
    assert.equal(actions.y, modes.y);
    assert.equal(actions.x - modes.x - modes.width, 8);
    assert.deepEqual(
      current.buttons.map(({ width }) => width),
      [16, 16, 28],
    );
    assert.equal(current.buttons[0].x - modes.x, 3.5);
    assert.equal(
      current.buttons[1].x - current.buttons[0].x - current.buttons[0].width,
      2,
    );
    contiguous(current, modes, current.buttons.slice(0, 2));
    contiguous(current, actions, current.buttons.slice(2));
    assert.equal(
      pickActionToolbarButton(current, {
        x: modes.x + modes.width + 4,
        y: modes.y + 2,
      }),
      undefined,
    );
  }
  const capped = layoutSplitActionToolbarInFrame(
    { ...frame, width: 500 },
    left,
    right,
    { widths: { percentage: 56 }, maxScale: 0.25 },
  );
  assert.equal(capped.iconSize, 4);
  assert.equal(capped.panels[0].height, 11.5);
  const single = layoutActionToolbarAtCorner(
    { ...frame, width: 500 },
    right,
    "top-right",
    { percentage: 56 },
    0.25,
  );
  assert.equal(single.panel.height, capped.panels[1].height);
  assert.equal(single.buttons[0].width, capped.buttons.at(-1).width);
});

test("empty toolbar sides reserve no padding or gap and expose no hit target", () => {
  const frame = { x: 5, y: 9, width: 46, height: 120 };
  const tools = [{ actions: ["reset"], gapBefore: 0 }];
  for (const edge of ["top", "bottom"]) {
    for (const side of ["left", "right"]) {
      const current = layoutSplitActionToolbarInFrame(
        frame,
        side === "left" ? tools : [],
        side === "right" ? tools : [],
        { edge },
      );
      const index = side === "left" ? 0 : 1;
      const single = layoutActionToolbarAtCorner(
        frame,
        tools,
        `${edge}-${side}`,
      );
      assert.deepEqual(current.panels[index], single.panel);
      assert.deepEqual(current.buttons, single.buttons);
      assert.equal(current.panels[1 - index].width, 0);
      assert.equal(current.panels[1 - index].height, 0);
    }
  }
  const empty = layoutActionToolbarAtCorner(
    frame,
    [{ actions: [], gapBefore: 50 }],
    "bottom-right",
  );
  assert.deepEqual(empty.panels, []);
  assert.deepEqual(empty.buttons, []);
  assert.equal(empty.panel.width, 0);
  assert.equal(empty.panel.height, 0);
  assert.equal(pickActionToolbarButton(empty, center(empty.panel)), undefined);
});

test("vertical toolbars measure their own columns, tile hit cells and bound both surfaces", () => {
  const left = [
    { actions: ["first", "wide"], gapBefore: 0 },
    { actions: ["last"], gapBefore: 12 },
  ];
  const right = [{ actions: ["undo", "redo"], gapBefore: 0 }];
  for (const edge of ["top", "bottom"]) {
    for (const [width, height, scale] of [
      [200, 180, 1],
      [90, 63, 0.5],
      [70, 300, 0.5],
    ]) {
      const frame = { x: 10, y: 20, width, height };
      const current = layoutSplitActionToolbarInFrame(frame, left, right, {
        orientation: "vertical",
        edge,
        widths: { wide: 64 },
      });
      const [modes, history] = current.panels;
      near(current.iconSize, 16 * scale);
      near(modes.width, 78 * scale);
      near(modes.height, 126 * scale);
      near(history.width, 46 * scale);
      near(history.height, 82 * scale);
      near(modes.x, frame.x);
      near(history.x + history.width, frame.x + frame.width);
      near(current.panel.y, Math.min(modes.y, history.y));
      near(current.panel.height, modes.height);
      const [first, wide, last] = current.buttons;
      near(center(first).x, center(wide).x);
      near(center(last).x, center(wide).x);
      near(wide.y - first.y - first.height, 4 * scale);
      near(last.y - wide.y - wide.height, 12 * scale);
      for (const [panel, buttons] of [
        [modes, current.buttons.slice(0, 3)],
        [history, current.buttons.slice(3)],
      ]) {
        near(
          panel.y,
          edge === "top" ? frame.y : frame.y + frame.height - panel.height,
        );
        let boundary = panel.y;
        for (const button of buttons) {
          const hit = button.hitBounds;
          near(hit.y, boundary);
          near(hit.x, panel.x);
          near(hit.width, panel.width);
          assert.equal(
            pickActionToolbarButton(current, { x: hit.x, y: hit.y })?.action,
            button.action,
          );
          boundary = hit.y + hit.height;
        }
        near(boundary, panel.y + panel.height);
      }
      assert.equal(
        pickActionToolbarButton(current, {
          x: modes.x + modes.width + 1,
          y: center(modes).y,
        }),
        undefined,
      );
    }
  }
});

test("a single vertical column fits a narrow frame at full size with no empty-side reservation", () => {
  const frame = { x: 10, y: 20, width: 46, height: 200 };
  const group = [{ actions: ["select", "draw", "snap"], gapBefore: 0 }];
  const split = layoutSplitActionToolbarInFrame(frame, [], group, {
    orientation: "vertical",
  });
  const single = layoutActionToolbarAtCorner(
    frame,
    group,
    "bottom-right",
    {},
    1,
    "vertical",
  );
  assert.deepEqual(split.panels[1], single.panel);
  assert.deepEqual(split.buttons, single.buttons);
  assert.deepEqual(split.panel, single.panel);
  assert.equal(split.iconSize, 16);
  assert.equal(split.panels[0].height, 0);
});

test("a horizontal row and vertical column share scale, keep separate hit regions and bound both corners", () => {
  const row = [{ actions: ["select", "text", "draw"], gapBefore: 0 }];
  const column = [
    { actions: ["back", "front", "undo", "reset"], gapBefore: 0 },
  ];
  for (const edge of ["top", "bottom"]) {
    for (const rowIndex of [0, 1]) {
      const orientations =
        rowIndex === 0
          ? ["horizontal", "vertical"]
          : ["vertical", "horizontal"];
      const [left, right] = rowIndex === 0 ? [row, column] : [column, row];
      for (const [width, height, scale] of [
        [300, 200, 1],
        [90, 154, 0.5],
        [180, 77, 0.5],
      ]) {
        const frame = { x: 10, y: 20, width, height };
        const result = layoutSplitActionToolbarInFrame(frame, left, right, {
          edge,
          orientation: orientations,
        });
        assert.deepEqual(result.panelOrientations, orientations);
        assert.equal(result.orientation, undefined);
        const horizontal = result.panels[rowIndex],
          vertical = result.panels[1 - rowIndex];
        near(horizontal.width, 118 * scale);
        near(horizontal.height, 46 * scale);
        near(vertical.width, 46 * scale);
        near(vertical.height, 154 * scale);
        near(result.panel.x, frame.x);
        near(result.panel.y, vertical.y);
        near(result.panel.width, frame.width);
        near(result.panel.height, vertical.height);
        contiguous(
          result,
          horizontal,
          result.buttons.filter(
            (button) => button.orientation === "horizontal",
          ),
        );
        const stacked = result.buttons.filter(
          (button) => button.orientation === "vertical",
        );
        assert.deepEqual(
          stacked.map((button) => button.action),
          column[0].actions,
        );
        let boundary = vertical.y;
        for (const button of stacked) {
          near(button.hitBounds.y, boundary);
          near(button.hitBounds.width, vertical.width);
          assert.equal(
            pickActionToolbarButton(result, center(button.hitBounds)),
            button,
          );
          boundary = button.hitBounds.y + button.hitBounds.height;
        }
        near(boundary, vertical.y + vertical.height);
        const gap = result.panels[0].x + result.panels[0].width + 5 * scale;
        assert.equal(
          pickActionToolbarButton(result, { x: gap, y: center(horizontal).y }),
          undefined,
        );
      }
    }
  }
});

test("panel orientations describe empty sides and single-orientation callers", () => {
  const frame = { x: 8, y: 16, width: 260, height: 300 };
  const one = [{ actions: ["select"], gapBefore: 0 }];
  for (const [left, right] of [
    [[], []],
    [one, []],
    [[], one],
  ]) {
    const mixed = layoutSplitActionToolbarInFrame(frame, left, right, {
      orientation: ["horizontal", "vertical"],
    });
    assert.deepEqual(mixed.panelOrientations, ["horizontal", "vertical"]);
    assert.deepEqual(
      mixed.buttons.map(({ orientation }) => orientation),
      [...left.map(() => "horizontal"), ...right.map(() => "vertical")],
    );
    for (const side of [0, 1])
      if (![left, right][side].length)
        assert.equal(mixed.panels[side].width, 0);
    for (const orientation of ["horizontal", "vertical"]) {
      const uniform = layoutSplitActionToolbarInFrame(frame, left, right, {
        orientation,
      });
      assert.equal(uniform.orientation, orientation);
      assert.deepEqual(uniform.panelOrientations, [orientation, orientation]);
    }
  }
});

test("frame toolbars remain finite and within tiny frames, including zero-sized controls", () => {
  const groups = [{ actions: ["one", "two"], gapBefore: 0 }];
  for (const width of [0, 1, 12, 48]) {
    for (const height of [0, 0.5, 20]) {
      const frame = { x: 11, y: 13, width, height };
      const single = layoutActionToolbarAtCorner(
        frame,
        groups,
        "bottom-right",
        { two: 100 },
      );
      const split = layoutSplitActionToolbarInFrame(frame, groups, [
        { actions: ["three"], gapBefore: 0 },
      ]);
      for (const current of [single, split]) {
        for (const rect of [
          current.panel,
          ...(current.panels ?? []),
          ...current.buttons.map(({ hitBounds }) => hitBounds),
        ]) {
          assert.ok(Object.values(rect).every(Number.isFinite));
          assert.ok(rect.width >= 0 && rect.height >= 0);
          assert.ok(rect.x >= frame.x - 1e-9 && rect.y >= frame.y - 1e-9);
          assert.ok(rect.x + rect.width <= frame.x + frame.width + 1e-9);
          assert.ok(rect.y + rect.height <= frame.y + frame.height + 1e-9);
        }
        if (!width || !height)
          assert.equal(
            pickActionToolbarButton(current, center(frame)),
            undefined,
          );
      }
    }
  }
});
