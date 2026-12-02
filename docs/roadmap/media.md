# Images and video

## 1. Draw a full-color image anywhere in the scene

Add an image node that references an asset by ID and supplies a destination rectangle. Decode the source into a color texture, respect its orientation and color profile, and composite it in painter’s order alongside text, icons, and shapes.

## 2. Give images a predictable crop

Measure from the image’s oriented aspect ratio and support fit, fill, and a focal point in source coordinates. Show the crop on the canvas so a portrait keeps its subject in view as a card changes from square to widescreen.

## 3. Load the resolution the view needs

Use the projected size and pixel density to choose a source or decode size. Reserve the image’s layout space while a preview loads, prioritize visible images, and bound the memory occupied by decoded pixels and GPU textures.

## 4. Composite video on its own clock

Bring each decoded video frame into the scene when it is ready to present. Keep captions and controls in Pigment’s layout and focus order, and let a paused frame sit under a moving overlay without decoding it again.

## 5. Explore images larger than a GPU texture

Request visible tiles from a multiresolution image pyramid as the camera pans and zooms. Keep a coarser tile in place until its sharper children arrive so a floor plan remains legible throughout a pinch gesture.
