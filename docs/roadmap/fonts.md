# Fonts and typography

## 1. Share font selection across measurement and drawing

Introduce a font descriptor for family, weight, width, and style that scene text and UI labels can share. Resolve it to a browser-managed font request or a specific face from a bundled file, and pass the same result to measurement and drawing.

## 2. Choose fallback faces by language and script

Resolve fallback over a shaping run and keep joining scripts and emoji sequences together when a face lacks coverage. Use language-specific fallbacks for shared Han characters and expose the chosen face in the inspector wherever the browser or font backend can identify it.

## 3. Give controls a scalable type system

Define roles such as body, caption, title, and code with a face, size, leading, and tracking. Apply a user-selected text scale to these roles and feed the resolved metrics into layout so a large caption can grow its row and keep its baseline aligned with its icon.

## 4. Load custom fonts with predictable reflow

Register font assets with a known fallback and estimated metrics so a label can be measured on first paint. When a face becomes available, invalidate only its dependent paragraphs and textures, and preserve the reader’s position if lines wrap differently.

## 5. Put variable axes and OpenType features in the inspector

Read supported axes and feature tags from bundled font files and carry their values in the resolved font instance. Offer optical sizing that follows the rendered type size, tabular digits for changing numeric fields, and live previews for custom axes.
