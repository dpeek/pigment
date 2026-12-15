import test from "node:test";
import assert from "node:assert/strict";
import {
  colorPickerPosition,
  layoutColorPicker,
  pickColorPickerPart,
} from "../src/ui/color-picker-layout.ts";
import { colorTokenIds } from "../src/theme.ts";

test("rectangle image fills have a preview and replacement action within the panel at desktop and mobile sizes", () => {
  for (const [width, height] of [
    [1280, 720],
    [320, 240],
  ]) {
    const anchor = { x: width - 120, y: 60, width: 100, height: 24 };
    const image = layoutColorPicker(width, height, anchor, "image", {
      allowImage: true,
      imageError: true,
    });
    assert.ok(image.preview.width > 0 && image.preview.height > 0);
    assert.ok(image.replace.y > image.preview.y + image.preview.height);
    assert.ok(image.error.y > image.replace.y + image.replace.height);
    assert.equal(image.sv, undefined);
    assert.deepEqual(image.swatches, []);
    for (const part of [
      "solid",
      "linear",
      "glass",
      "image",
      "replace",
      "done",
    ]) {
      const bounds = image[part];
      assert.equal(
        pickColorPickerPart(image, {
          x: bounds.x + bounds.width / 2,
          y: bounds.y + bounds.height / 2,
        }),
        part,
      );
      assert.ok(bounds.y + bounds.height <= image.panel.y + image.panel.height);
    }
    assert.ok(
      layoutColorPicker(width, height, anchor, "solid", { allowImage: true })
        .image,
    );
    assert.equal(
      layoutColorPicker(width, height, anchor, "solid").image,
      undefined,
    );
  }
});

test("image sizing, nine alignment targets, replacement and error feedback fit together on compact viewports", () => {
  for (const [width, height] of [
    [1280, 720],
    [320, 568],
    [320, 240],
    [120, 200],
  ]) {
    const anchor = { x: width - 50, y: 70, width: 40, height: 24 };
    const options = {
      allowImage: true,
      imagePlacement: true,
      imageError: true,
    };
    const image = layoutColorPicker(width, height, anchor, "image", options);
    const { grid, controls, sizingLabel, alignmentLabel } = image.placement;
    assert.equal(controls.length, 11);
    assert.ok(
      image.preview.height > 0 &&
        image.preview.y + image.preview.height < sizingLabel.y,
    );
    assert.ok(sizingLabel.x + sizingLabel.width < alignmentLabel.x);
    assert.ok(sizingLabel.y + sizingLabel.height < image.replace.y);
    assert.ok(image.replace.x + image.replace.width < grid.x);
    assert.ok(
      Math.max(grid.y + grid.height, image.replace.y + image.replace.height) <
        image.error.y,
    );
    assert.ok(image.error.y + image.error.height < image.done.y);
    for (const { bounds, part } of controls) {
      assert.ok(bounds.width > 0 && bounds.height > 0);
      assert.ok(bounds.x >= image.panel.x && bounds.y >= image.panel.y);
      assert.ok(
        bounds.x + bounds.width <= image.panel.x + image.panel.width + 1e-9,
      );
      assert.ok(
        bounds.y + bounds.height <= image.panel.y + image.panel.height + 1e-9,
      );
      assert.equal(
        pickColorPickerPart(image, {
          x: bounds.x + bounds.width / 2,
          y: bounds.y + bounds.height / 2,
        }),
        part,
      );
    }
    assert.equal(
      layoutColorPicker(width, height, anchor, "image", { allowImage: true })
        .placement,
      undefined,
    );
    assert.equal(
      layoutColorPicker(width, height, anchor, "solid", options).placement,
      undefined,
    );
  }
});

test("all paint modes fit beside their owner or inside compact viewports above the toolbar", () => {
  for (const mode of [
    "solid",
    "linear-gradient",
    "radial-gradient",
    "angular-gradient",
    "diamond-gradient",
    "liquid-glass",
  ]) {
    for (const [width, height] of [
      [320, 568],
      [556, 805],
      [1280, 720],
      [320, 240],
    ]) {
      const margin = width <= 420 ? 8 : 16;
      const anchor = {
        x: width - margin - 220,
        y: height - 40,
        width: 220,
        height: 32,
      };
      const layout = layoutColorPicker(width, height, anchor, mode);
      const panel = layout.panel;
      assert.ok(panel.x >= margin && panel.x + panel.width <= width - margin);
      assert.ok(
        panel.y >= margin && panel.y + panel.height <= height - margin - 54,
      );
      for (const part of [
        "solid",
        "linear",
        "radial",
        "angular",
        "diamond",
        "glass",
        ...(mode.endsWith("-gradient")
          ? ["srgb", "oklab", "start", "end"]
          : []),
        "sv",
        "hue",
        "alpha",
        "done",
      ]) {
        const bounds = layout[part];
        assert.ok(bounds.x >= panel.x && bounds.y >= panel.y);
        assert.ok(bounds.width > 0 && bounds.height > 0);
        assert.ok(bounds.x + bounds.width <= panel.x + panel.width + 1e-9);
        assert.ok(bounds.y + bounds.height <= panel.y + panel.height + 1e-9);
        assert.equal(
          pickColorPickerPart(layout, {
            x: bounds.x + bounds.width / 2,
            y: bounds.y + bounds.height / 2,
          }),
          part,
        );
      }
      assert.deepEqual(
        layout.swatches.map(({ token }) => token),
        colorTokenIds,
      );
      for (const { token, bounds } of layout.swatches) {
        assert.ok(bounds.width > 0 && bounds.height > 0);
        assert.ok(
          bounds.x >= panel.x &&
            bounds.x + bounds.width <= panel.x + panel.width + 1e-9,
        );
        assert.ok(
          bounds.y >= panel.y &&
            bounds.y + bounds.height <= panel.y + panel.height + 1e-9,
        );
        assert.equal(
          pickColorPickerPart(layout, {
            x: bounds.x + bounds.width / 2,
            y: bounds.y + bounds.height / 2,
          }),
          `swatch:${token}`,
        );
      }
      if (width >= 556) assert.ok(panel.x + panel.width < anchor.x);
      assert.equal(
        pickColorPickerPart(layout, { x: panel.x, y: panel.y }),
        "panel",
      );
      assert.equal(
        pickColorPickerPart(layout, { x: panel.x - 1, y: panel.y }),
        undefined,
      );
    }
  }
});

test("color control coordinates clamp captures beyond every edge", () => {
  const bounds = { x: 20, y: 30, width: 100, height: 80 };
  assert.deepEqual(colorPickerPosition(bounds, { x: 45, y: 90 }), {
    x: 0.25,
    y: 0.75,
  });
  assert.deepEqual(colorPickerPosition(bounds, { x: -100, y: 500 }), {
    x: 0,
    y: 1,
  });
  assert.deepEqual(colorPickerPosition(bounds, { x: 500, y: -100 }), {
    x: 1,
    y: 0,
  });
  assert.deepEqual(
    colorPickerPosition({ ...bounds, width: 0, height: 0 }, { x: 80, y: 60 }),
    { x: 0, y: 0 },
  );
});

test("a mobile picker shifts beside action columns and fits above them when both sides are occupied", () => {
  const anchor = { x: 106, y: 360, width: 276, height: 32 };
  const left = { x: 8, y: 505, width: 46, height: 154 };
  const right = { x: 321, y: 281, width: 46, height: 378 };
  const standard = layoutColorPicker(375, 667, anchor, "linear-gradient");
  const moved = layoutColorPicker(375, 667, anchor, "linear-gradient", {
    toolbars: { top: 62, bottomPanels: [left, right] },
  });
  assert.ok(moved.panel.x + moved.panel.width <= right.x - 8);
  assert.ok(moved.panel.x >= left.x + left.width + 8);
  assert.equal(moved.panel.height, standard.panel.height);
  const narrow = layoutColorPicker(260, 320, anchor, "linear-gradient", {
    toolbars: {
      top: 62,
      bottomPanels: [
        { x: 8, y: 230, width: 40, height: 82 },
        { x: 212, y: 170, width: 40, height: 142 },
      ],
    },
  });
  assert.equal(narrow.panel.y, 62);
  assert.equal(narrow.panel.y + narrow.panel.height, 162);
  assert.ok(narrow.done.height > 0 && narrow.sv.height > 0);
  assert.equal(
    pickColorPickerPart(narrow, { x: narrow.done.x + 1, y: narrow.done.y + 1 }),
    "done",
  );
});

test("rectangle fill modes share a single row above the color controls", () => {
  const result = layoutColorPicker(
    1280,
    720,
    {
      x: 1044,
      y: 236,
      width: 220,
      height: 32,
    },
    "solid",
    { allowImage: true },
  );
  const { swatches, swatchLabel, ...controls } = result;
  assert.deepEqual(controls, {
    panel: { x: 788, y: 236, width: 244, height: 374 },
    scale: 1,
    header: { x: 800, y: 236, width: 220, height: 32 },
    solid: { x: 800, y: 268, width: 28, height: 28 },
    glass: { x: 832, y: 268, width: 28, height: 28 },
    image: { x: 864, y: 268, width: 28, height: 28 },
    linear: { x: 896, y: 268, width: 28, height: 28 },
    radial: { x: 928, y: 268, width: 28, height: 28 },
    angular: { x: 960, y: 268, width: 28, height: 28 },
    diamond: { x: 992, y: 268, width: 28, height: 28 },
    sv: { x: 800, y: 306, width: 220, height: 156 },
    hue: { x: 800, y: 472, width: 220, height: 16 },
    alpha: { x: 800, y: 498, width: 220, height: 16 },
    footer: { x: 800, y: 574, width: 220, height: 28 },
    done: { x: 964, y: 574, width: 56, height: 28 },
  });
  assert.ok(swatchLabel.y > result.alpha.y + result.alpha.height);
  assert.ok(
    swatches.every(
      ({ bounds }) =>
        bounds.y > swatchLabel.y && bounds.y + bounds.height < result.footer.y,
    ),
  );
});

test("linear paint adds a gradient preview and independent stop hit regions in the same popup", () => {
  const result = layoutColorPicker(
    1280,
    900,
    { x: 1044, y: 236, width: 220, height: 32 },
    "linear-gradient",
  );
  assert.equal(result.panel.height, 438);
  assert.deepEqual(result.gradient, { x: 800, y: 306, width: 220, height: 18 });
  assert.deepEqual(result.sv, { x: 800, y: 370, width: 220, height: 156 });
  let x = result.gradient.x;
  for (const part of ["start", "position", "end", "remove", "add"]) {
    const bounds = result[part];
    assert.equal(bounds.x, x);
    assert.equal(bounds.y, 332);
    assert.equal(bounds.height, 28);
    assert.equal(
      pickColorPickerPart(result, {
        x: x + bounds.width / 2,
        y: bounds.y + bounds.height / 2,
      }),
      part,
    );
    x += bounds.width + 4;
  }
  assert.equal(x - 4, 1020);
  assert.equal(pickColorPickerPart(result, { x: 910, y: 315 }), "gradient");
  const solid = layoutColorPicker(1280, 720, result.panel, "solid");
  assert.equal(solid.start, undefined);
  assert.equal(solid.end, undefined);
  assert.equal(solid.gradient, undefined);
});

test("short paint editors preserve separation and shrink their color area before other controls", () => {
  for (const mode of [
    "solid",
    "linear-gradient",
    "radial-gradient",
    "angular-gradient",
    "diamond-gradient",
    "liquid-glass",
  ]) {
    for (const viewportHeight of [240, 250, 300, 500]) {
      const result = layoutColorPicker(
        320,
        viewportHeight,
        { x: 164, y: 214, width: 148, height: 20 },
        mode,
      );
      const scale = result.scale;
      const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
      near(result.hue.height, 16 * scale);
      near(result.alpha.height, result.hue.height);
      near(result.hue.y - (result.sv.y + result.sv.height), 10 * scale);
      near(result.alpha.y - (result.hue.y + result.hue.height), 10 * scale);
      near(
        result.swatchLabel.y - (result.alpha.y + result.alpha.height),
        10 * scale,
      );
      near(
        result.footer.y -
          (result.swatches[0].bounds.y + result.swatches[0].bounds.height),
        10 * scale,
      );
      near(
        result.done.y + result.done.height + 8 * scale,
        result.panel.y + result.panel.height,
      );
      near(
        result.done.x + result.done.width,
        result.footer.x + result.footer.width,
      );
      assert.equal(result.done.height, result.footer.height);
      assert.ok(result.sv.height > 0);
      near(result.solid.height, 28 * scale);
      near(result.linear.height, result.solid.height);
      near(result.diamond.y, result.solid.y);
      near(
        result.diamond.x + result.diamond.width,
        result.sv.x + result.sv.width,
      );
      if (mode.endsWith("-gradient")) {
        near(result.start.height, 28 * scale);
        near(result.end.height, result.start.height);
        near(result.sv.y - (result.start.y + result.start.height), 10 * scale);
      }
    }
    const compact = layoutColorPicker(
      320,
      450,
      { x: 164, y: 214, width: 148, height: 20 },
      mode,
    );
    assert.equal(compact.scale, 1);
    assert.ok(compact.sv.height <= 156);
  }
});

test("narrow picker footers keep Done inside the available width", () => {
  for (const mode of [
    "solid",
    "linear-gradient",
    "radial-gradient",
    "angular-gradient",
    "diamond-gradient",
    "liquid-glass",
  ]) {
    for (const viewportWidth of [48, 72, 120, 240]) {
      const result = layoutColorPicker(
        viewportWidth,
        568,
        { x: 8, y: 40, width: viewportWidth - 16, height: 20 },
        mode,
      );
      assert.ok(result.done.x >= result.footer.x);
      assert.ok(result.done.width <= result.footer.width);
      assert.equal(
        result.done.x + result.done.width,
        result.footer.x + result.footer.width,
      );
      assert.equal(result.sv.width, result.footer.width);
      for (const { bounds } of result.swatches) {
        assert.ok(bounds.width >= 0 && bounds.height >= 0);
        assert.ok(
          bounds.x >= result.panel.x &&
            bounds.x + bounds.width <=
              result.panel.x + result.panel.width + 1e-9,
        );
      }
    }
  }
});

test("solid-only pickers omit modes and stops while retaining every color and theme control", () => {
  for (const mode of [
    "solid",
    "linear-gradient",
    "radial-gradient",
    "angular-gradient",
    "diamond-gradient",
    "liquid-glass",
  ]) {
    for (const [width, height] of [
      [1280, 720],
      [320, 240],
      [120, 200],
    ]) {
      const result = layoutColorPicker(
        width,
        height,
        { x: width - 40, y: 40, width: 20, height: 20 },
        mode,
        { solidOnly: true },
      );
      assert.equal(result.solid, undefined);
      assert.equal(result.linear, undefined);
      assert.equal(result.glass, undefined);
      assert.equal(result.gradient, undefined);
      assert.equal(result.start, undefined);
      assert.equal(result.end, undefined);
      assert.equal(result.sv.y, result.header.y + result.header.height);
      for (const bounds of [
        result.sv,
        result.hue,
        result.alpha,
        result.done,
        ...result.swatches.map(({ bounds }) => bounds),
      ]) {
        assert.ok(bounds.width > 0 && bounds.height > 0);
        assert.ok(
          bounds.x >= result.panel.x &&
            bounds.x + bounds.width <=
              result.panel.x + result.panel.width + 1e-9,
        );
        assert.ok(
          bounds.y >= result.panel.y &&
            bounds.y + bounds.height <=
              result.panel.y + result.panel.height + 1e-9,
        );
      }
    }
  }
});
