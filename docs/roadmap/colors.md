# Colors and paint

## 1. Give every paint a defined color space

Treat existing RGBA values as sRGB. Decode them to linear light before premultiplying and compositing, encode for the output surface once, and use a translucent swatch over black and white to check that the CPU sampler and GPU agree.

## 2. Make semantic colors adapt to their surroundings

Extend the nine UI color tokens with light, dark, and increased-contrast palettes that a subtree can override. Give the paint picker separate actions to link a document paint to a role or copy its current swatch.

## 3. Inspect contrast on the painted surface

For a selected label or icon, composite its foreground over the layers behind it and report the lowest contrast across its footprint. Let the designer jump to that location and preview an adjustment to the foreground token across every palette.

## 4. Author gradients with multiple stops

Generalize the two endpoint colors to an ordered list of stops shared by linear, radial, and angular gradients. Let authors drag stops on the canvas and choose perceptual interpolation for a smooth hue ramp or linear-light interpolation for a glow.

## 5. Preview wide-gamut color and HDR highlights

Keep a paint’s source gamut and allow highlight values above reference white. Select an output transform from the display’s capabilities and add a split preview that shows how a vivid accent or luminous highlight maps onto an sRGB screen.
