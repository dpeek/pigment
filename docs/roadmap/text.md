# Text layout and editing

## 1. Lay out a paragraph once

Replace the hidden wrapping probes with a paragraph layout that resolves bidirectional text, shapes runs, and breaks lines at legal boundaries. Return source ranges, visual runs, and baselines so drawing and all three text sizing modes agree even when Arabic, digits, and emoji share a line.

## 2. Put the caret where the user points

Map paragraph coordinates to grapheme boundaries, recording both caret positions where writing direction changes or a line wraps. Use that map for hit testing, arrow-key movement, selection highlights, and drag handles, and check that deleting a family emoji removes it in one step.

## 3. Keep system text entry in sync

Use a focused browser editing host for composition, clipboard, and mobile keyboard input while Pigment paints the selection and composing range from paragraph geometry. Keep the host’s caret aligned through zoom and scrolling so an input method can place its candidate window at the current word.

## 4. Compose rich text and inline objects

Give a paragraph styled ranges and inline objects with an advance, baseline, and accessible description. Exercise wrapping and selection with a sentence containing a link, a superscript, and an icon that moves with its word.

## 5. Edit long documents without reflowing every line

Cache line breaks by paragraph and width, and reshape an edited paragraph from a safe shaping boundary until the old and new lines converge. Prioritize visible paragraphs and keep the top visible character anchored when a font change moves the lines above it.

## 6. Support vertical writing and ruby

Express paragraph geometry along inline and block axes so vertical Japanese can advance down a column with upright ideographs and rotated Latin runs. Lay out ruby annotations alongside their base characters and keep each pair together across breaks.
