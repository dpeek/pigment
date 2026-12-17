# GPUI

Open [GPUI](https://gpui.app/) to browse the full-screen gallery.
Choose **Create** to start an empty shared artboard, or bookmark
[gpui.app/?new](https://gpui.app/?new) to start one directly.
To work with an agent, choose **Copy agent prompt** beside **Create**, then
paste it into your agent’s chat with a description of what to build.
Use **Copy edit link** in the
top-left toolbar to invite someone to edit in GPUI or through the HTTP API.
Use **Copy share link** to share a read-only view of the live canvas. The button
briefly shows a check mark when the copy succeeds. Both links work without accounts.

Both copy buttons generate a 1200 × 630 JPEG of the saved artwork in your
browser. The artwork reaches the edges along one axis. A soft background
drawn from its colors fills any remaining space. GPUI uploads the result
to R2 once per shared revision and preview format. The image has
its own random URL. Anyone with that URL can see the preview without access
to the board. Editing alone never uploads a preview. Copy again after changes
to refresh the image and the `?v=` hint for chat apps. The link still opens
the live board. Empty boards and unavailable previews use a GPUI card.

A view link opens the artwork fitted to the screen. Drag to pan, pinch to zoom,
or use the top-right zoom toolbar. Click the percentage or press **Home** on the canvas
to fit the current artwork again.
The viewer’s position and zoom stay local as edits come in. Each artboard gets
one stable view link the first time an editor requests it.
Committed edits are stored in the artboard’s Cloudflare Durable Object and reach
other open editors over WebSocket. Camera, selection, and drag previews are local.
Undo applies to your own edits. A tab retries unacknowledged edits with the same
request ID, including after a reload in that tab. Shared boards also support image
fills on rectangles and frames. Choose **Image** in the Fill picker to upload a PNG,
JPEG, or WebP. Editors and live viewers can see it as soon as the fill is committed.
The image bytes live in a private R2 bucket. The document stores the asset ID and
placement. Each file can be up to 8 MiB, with 64 MiB of distinct uploads per board.
Replacing a fill retains its previous image for duplicates and undo.

### Finding artboards

Click **Home** at the top left of an artboard to open the gallery in the same tab.
Use your browser’s Back button to return to the artboard.
Click **+** beside Home to create a blank shared canvas directly in the same tab.
The gallery at `/` and the older `/?home` bookmark both open without creating a board.

GPUI automatically gives this browser a random ID and a generated name such as
`quiet-orchid`. New boards, duplicates and remixes show the creator's username
under **Tags**. Select a username in Properties, the viewer or a gallery card to
filter the gallery by that creator. Anyone with a link can see the creator tag.
Collaborators can edit the artwork and submit it without changing its credit.

Home shows your creations, recently opened boards and published artwork in a single gallery.
Select your username to see your saved creations and published snapshots.
When a creation and its latest publication both match, one tile opens the
editable board. Select the eye on that tile to view the published snapshot.
Use **liked** for favorites and **public** for approved snapshots. Combining filters
includes matches from any of them. Clear the filters to see everything, including
older and shared links. Opening an edit link never claims the board. The URL
records the filters (for example, `/?tags=liked,public,quiet-orchid`). Old `me` links select
your current username and old `others` links open **public**.
Sharing that URL shares the filter only. Each browser uses its own saved links.
Creator tags use the current username. Older links with a public profile ID
still open the same creator and update to show their current username.
Existing gallery snapshots belong to the reserved [gpui](https://gpui.app/?tags=gpui)
system profile. It has no login or moderation privileges.

A cookie keeps your identity for up to a year and renews on visits after 30 days.
Open the arrow beside your username to see how many artboards are in your
library and how many snapshots you've published. Select **Save identity**
to create a passkey. Creation and sharing still work without one.

After saving, choose **Change username** in the same dialog. Use 3–24 English
letters or digits, with optional single hyphens between words. Names are unique
and saved in lowercase. GPUI reserves `gpui` and the gallery filter names.
Your new name appears on existing work. Your old name is available immediately.
Links containing that name will show the new holder's work if someone claims it.

Choose **Restore identity** on another browser with access to that passkey.
Your editable creations, previews, likes, username, public credit and any tag
ownership follow you. You can start creating before you set up a passkey.
Restoring replaces the current identity in that browser. Save it first if
you want to switch back. **Sign out** ends the current browser session only.
Private links shared with you and likes on those shared boards stay on that
device. Keep copies of important links. Signing out leaves local history and
already opened links accessible to people using this browser.

Each identity currently supports one passkey. Without access to the passkey
or an active session, there is no recovery option. For local passkey testing
open [localhost](http://localhost:5173/) from the start. The numeric loopback
address and localhost have separate cookies and local storage.

Click the heart on any preview to like or unlike it. Likes on public artwork
and your own creations are private to your identity. GPUI imports older public
likes and verifies ownership of earlier creations in your browser history.
Older boards without a recorded creator remain accessible by link.

Open any preview to view the artwork without an account.
Try [Afterglow](https://gpui.app/gallery/afterglow)
for the music app or [Blue hour](https://gpui.app/gallery/blue-hour) for a radial
gradient study. Choose **Remix** in the top-left toolbar to create an editable board with its own layers,
images and sharing links. The remix appears under your username.

Choose **Duplicate** in the top-left toolbar of an editable or view-only board to open an
editable copy in the same tab. It starts with the latest saved scene and its
own copies of the images used by active and alternate fills. Unused uploads
and edit history stay with the original. Share the new board’s links to
collaborate on the copy.

With no layers selected, edit **Title** and **Description** under
**Properties**. These details sync with collaborators and appear in the lower
left on view links. Home shows the title and preview from your last visit.
Copies and remixes start with an empty title and description.

The Account Durable Object stores a private index of your creations and likes,
including thumbnails rendered by the editor. The Artboard object holds the
original scene and checks the creator before returning an edit link. Home
caches library details locally and retries pending likes after reconnecting.
The browser keeps up to 24 ordinary recent links plus local favorites.
That limit does not apply to your account library.
Older local names and generated copy names stay private to the browser.
If you open both links for the same board,
Home keeps the edit link. Anyone using this browser profile can reopen it.
Choose **Forget** in the top-left toolbar to hide your own creation across
devices or remove someone else's shared link from this browser. The shared
artboard stays intact. Reopening your creation by link adds it back.

For boards you opened on dpeek.com, use [Recent on dpeek.com](https://dpeek.com/pigment/?recent)
in the same browser profile. Open each board you want in your gpui.app history.
Names, previews and likes belong to each site's local storage.

The Gallery Durable Object stores each published scene and preview. R2 stores
copies of referenced images. Gallery links use a single path segment under
`/gallery/`, so existing slugs and generated UUIDs open the same way.
New local databases start with an empty gallery.

### Submitting and publishing

Open an editable board and clear the selection. Enter a title and an optional
description in **Properties**. Under **Tags**, choose **+ public**,
check the saved details and confirm **Submit for review**. Anyone
with an edit link can submit the board. Only submit work you have permission
to share. Review the entire document, including hidden layers, alternate
fills and original image files, before submitting.

GPUI saves a snapshot of that revision for moderation. Later edits, unused
uploads and the original links stay separate. The **public** chip shows the latest
decision. Select it to check the status or open the published link. Each board can have one pending
submission. After a decision, a new revision can be submitted as a separate
entry. Approved work appears in the gallery under **public**, newest publication
first. Anyone can open it read-only and choose **Remix**.

### Managing the public tag

Open [gallery review](https://gpui.app/?review) and enter the moderator key.
Under **Public tag owner**, choose **Assign to this identity**. Anyone signed
in to that identity can then see the pending count on **public** and select it
to review submissions at the top of the gallery. Signing out of the moderator
page clears the key and leaves this assignment in place.
Use the key to remove or transfer ownership, including after a lost session.
Only the key can manage ownership and refresh previews.

Choose **Approve** or **Reject** on a pending card, or select the artwork
to inspect the rendered scene, every referenced image and the layer data.
Approval makes that snapshot, its gallery preview and a separate
social preview public. The renderer fits the visible artwork into a JPEG up to
1200 pixels on its longest side. The gallery uses the saved dimensions to lay
out each row before the images load. Choose **Update gallery previews** to
replace older fixed-size thumbnails. **Update link previews** regenerates
missing or outdated 1200 × 630 social cards independently. Both actions use
the published snapshots and preserve the artwork and publication order.
**Reject** discards the snapshot and its image copies. The queue retains
the submission details and decision for the original editors. The review
page keeps the key in memory until sign-out or reload.

Set `GALLERY_MODERATOR_TOKEN` to a private random value in the local,
Git-ignored `.dev.vars` file and restart the dev server. Configure a separate
secret with the same name on the Cloudflare Worker for production. With no
key configured, submissions and moderation are closed. Browsing and remixing
published artboards remain available.

### Artboard components

Choose **Insert Select** in the bottom-left toolbar of a shared artboard. If a frame is
selected, GPUI inserts the component inside it. Drag either side handle to resize its width. Select the layer to open its
**Select** panel above Properties. Set its **Label**, **Placeholder**, **Selection**,
icon visibility, and disabled state there. Each **Items** row
has an icon picker, an editable label, and a delete button. The closed picker shows
the icon, and the menu shows the icon names. Each edit is undoable. Text edits
commit on Enter or blur.

Use **Insert Checkbox** in the same toolbar to place a Checkbox. Its panel lets you edit
**Label**, **Initially checked**, and **Disabled**. The board API supports both components
and includes a batch example that inserts them together.

Use **Insert Text Input** to add a single-line field. Its panel lets you edit the
accessible **Label**, **Placeholder**, input type, and **Disabled** state. Email
mode uses the email keyboard on touch devices, and password mode masks the
value. Text entered during playback stays in that session. Use **Insert Text
Field** to group an input with a visible label. Its **Label** names both the
visible label and the input, and **Show label** toggles the visible row. Click
the label in playback to focus its input.

Use **Insert Button** to add a button with an editable **Label**, **Primary** or
**Secondary** style, and a **Disabled** state. Buttons respond to click, Enter,
and Space in playback. The board API includes a login dialog example with email
and password fields, a Remember me checkbox, and a Sign in button.

Toggle the **Preview** eye beside **Snap** or open the board’s view link to try the controls.
Choices made in playback belong to that viewing session. The authored defaults come
back when you start another preview.

### Editing from an agent

The [agent guide](https://gpui.app/agent) supplies the workflow, schema, examples
and verification steps. Add your design brief after the copied line.

- **Home** copies `Follow https://gpui.app/agent?new=KEY`. This private prompt
  lets its holder create one board for your current identity, even before
  you save a passkey. It expires one hour after copying. Reading it creates
  nothing. An empty POST to the same URL creates the board and returns its
  edit link in `url`. Retrying within the hour returns the same board.
- **Editor** copies `Follow https://gpui.app/agent?edit=KEY`. This grants
  ongoing edit access to that board. Only send it to a trusted agent.
- **View links** advertise `/agent?view=KEY` for read-only inspection.

Edit and view links use separate keys at `/b/KEY`. Existing two-UUID links still
work. Use the returned `boardId` for stable board identity and `url` for access.
The ID alone cannot open a board. Creator tags use the current username.

GPUI issues new-board prompts through a same-origin POST to `/api/agent` with
the browser session and matching `X-GPUI-Account` header. The agent needs
neither the session cookie nor the user ID. The scene includes `creatorId`
only for the owner. Its public `creator` object contains the profile ID and
username. Boards created without an account get a guest profile.

The artboard advertises its agent guide through a `rel="help"` HTTP link and
HTML metadata. The JSON response includes `agentGuideUrl`. You can also append
`?view=agent` to the artboard URL to open the guide directly. A view link shows
read-only instructions.

Fetch the edit URL with `Accept: application/json` to get the layer outline and
links to the full scene, edit endpoint, and JSON Schema. To obtain a view link,
POST to the returned `viewLinkUrl` and read `url` from the response. Either link
also provides a `duplicateUrl`. POST to it without a body to create an independent
artboard at revision zero. The response contains its edit link in `url`. Fetching
a view URL as JSON returns the outline, scene and sync links with `access: "view"`. The links are relative
to the site origin. For example, after setting `BOARD_URL` to your edit link:

```sh
curl -fsS -H 'Accept: application/json' "$BOARD_URL"
curl -fsS -X POST "$BOARD_URL/operations" \
  -H 'Content-Type: application/json' -H 'Prefer: return=minimal' \
  -d '{"requestId":"first-card-1","operations":[
    {"op":"create","parentId":null,"node":{"id":"card","type":"frame","name":"Card","x":320,"y":160,"width":180,"height":100}},
    {"op":"create","parentId":"card","node":{"id":"accent","type":"rect","x":16,"y":16,"width":40,"height":8}}
  ]}'
```

Layer `x` and `y` are measured from the top-left of the parent frame, or from
the canvas origin for a root layer. Setting a frame’s `x` or `y` carries its
children. The optional `transform` supplies `a`, `b`, `c`, and `d` for rotation,
scale, or skew about the layer’s top-left. Use `x` and `y` for translation.

Send a new request ID for each batch. Reuse it for a retry. An optional
`baseRevision` makes a batch conditional on the revision you read. A stale
revision returns HTTP 409. Use `set` to change fields, including a layer’s
position or fill, `move` for parenting and sibling order, and `delete` to remove
a layer. All edits in a batch commit together.

To insert a Select from an agent, use a `create` operation with a node like this.
The schema also includes this component. To change its configuration, use `set`
with the complete `values.props` object.

```json
{
  "id": "size", "type": "component", "component": "select", "version": 1,
  "x": 24, "y": 24, "width": 160, "height": 32,
  "props": {
    "label": "Size", "initialValue": "s",
    "options": [{ "value": "s", "label": "Small" }, { "value": "m", "label": "Medium" }]
  }
}
```

To upload an image, POST its raw bytes to the edit link's `assetsUrl`. This example uploads `cover.png`.

```sh
curl -fsS -H 'Content-Type: image/png' --data-binary @cover.png "$BOARD_URL/assets"
```

Use the returned `assetId` in a rectangle or frame fill, for example
`{"type":"image","assetId":"<returned ID>","fit":"contain","position":{"x":0.5,"y":0.5}}`.
A `set` or `create` batch attaches the image to the scene. Re-uploading identical
bytes on the same board reuses the asset. Either link can GET the bytes at its
own `assetsUrl/{assetId}`. Assets belong to the board and count toward its
storage allowance even after a layer is deleted.

### Renderer playground

Open [the playground](https://gpui.app/playground) for **Afterglow**, an editable album page for GPUI. The title, artist, release details, and Play button sit over the
full-bleed cover, with glass Back, Share, and More controls in the upper corners.
Below the artwork, a two-line album note introduces eight tracks, with the last row
partly visible at the bottom edge. Three dots mark the playing track in the number column. Circular Home and
Search buttons flank a floating glass player with artwork, title, artist, and pause.
Resize the outer **Afterglow** frame to see the full-bleed cover, track columns,
and playback controls reflow. The player stays at the bottom, and its cover and
pause icon keep their size while the label area takes the available width. To
move or resize the player independently, set **Playback controls → Layout** to
**Free**. Drag **Glass playback bar** over the cover to see the artwork refract beneath it.
The album opens centered in the canvas with a 24 px inset and rounded corners.
Double-click a frame to edit its contents, or expand it in Layers. Select **Album
artwork** and open its Fill picker to replace or reposition the cover.
The editor supports frames, rectangles, text, and icons from the shared catalogue.

See the [GPUI roadmap](docs/roadmap/README.md) for the proposed direction of the runtime and editor.

Open [Liquid glass](https://gpui.app/?demo=glass) for the editable material study. Drag the rounded
card, pill, or orb across the colorful artwork to see the background bend through it.
To apply the effect to your own rectangle or frame, choose **Glass** in its
Fill or Stroke picker. The shader adapts [Glissé](https://glisse.kelvinzhang.com/)'s
circular bevel, inward refraction and spectral color separation. It samples scene
pixels behind the shape. A glass stroke can also sample the shape's fill.
See the [Glissé attribution and MIT notice](docs/licenses/glisse.txt).

The picker exposes **Depth**, **Bend**, **Dispersion**, **Zoom**, **Frost**, and **Rim**.
Depth sets the width of the bend as a fraction of half the shorter side.
Bend scales the pull with that depth. A negative Bend reverses the pull.
Dispersion sets color separation, Zoom magnifies around the center, Frost softens
the backdrop in local pixels, and Rim controls the highlight. Use the shape's
Width and Height to resize the lens.
Picker changes preview on canvas and commit as one undo step with **Done**.

The scene API accepts `{ type: 'liquid-glass', color, lens: { depth: 0.55, bend: 1.7, dispersion: 1.4, zoom: 1.29, frost: 0, rim: 0.8 } }`.
Omit `lens` to use those defaults. The renderer translates older glass fields
into lens settings. Explicit `lens` values take precedence.

White tint preserves the backdrop; colored tints dye transmission before highlights.
Each visible lens snapshots the layers behind it and prefilters the region it can
sample at progressively smaller resolutions. The shader measures how much of the
backdrop each screen pixel covers after refraction, separately for the red, green,
and blue rays.
The flat interior keeps fine detail. A curved rim that compresses lettering
averages the pixels along that bend. The material's blur radius controls
additional frost in local pixels, so the appearance follows the artwork when zooming.
Reloading restores the demo, and **Reset** restores its initial scene through the usual
undo history. Open [the playground](https://gpui.app/playground) to return to Afterglow. Reset restores the original album
document and opening camera; the zoom percentage button still returns to 100%.

Use the **Editor / Icons / Components / Text** icon buttons in the floating top-left glass toolbar to switch screens; hover
to see their labels or use Left/Right while focused to switch. Its hit areas meet without gaps,
and the canvas extends to the left edge below it. **Icons** shows the
shared icon catalog in a responsive grid, with semantic names below each icon.
The icon catalog, editor controls, and component previews paint their labels from
bundled Katagami outlines using the same WebGPU path renderer as the icons.
All icons are stored as editable path data. Each card shows one icon and its
lower-kebab-case ID, such as `corner-radius` or `align-center-x`. Components and
layouts reference these same IDs, checked by the `IconId` type and resolved through
the shared `iconCatalog` in `src/icons/index.ts`.
Open [the text specimen](https://gpui.app/#text) to edit a resizable, zoomable paragraph. Drag its blue right edge
to change the width. The focused handle also accepts arrow keys, with Shift for
ten-pixel increments. The Text properties panel controls Katagami family, weight,
size, line height, and guides. GPUI uses the bundled face to measure and shape
each line and paints it through the active path backend (direct Slug by default).

The outline layout preserves hard breaks and blank lines. It can wrap at spaces or after
a visible hyphen (- or ‐) between letters, keeping the hyphen on the first line.
Long words can also wrap at grapheme boundaries. Trailing spaces stay on the preceding
line and contribute to its advance. Each line has cap-height and baseline guides.
Hovering a glyph shows its ID and source offset. Click in the preview to type. Double-click selects a word,
and triple-click selects a paragraph including its hard break. Drag after either
gesture to extend in whole words or paragraphs. Shift-click extends the selection
from its anchor. Resizing and zoom preserve the selected source range.

Left and Right move by grapheme. Up, Down, Page Up and Page Down retain the
horizontal caret position across visual lines. Home and End move to visual line
boundaries, as do Command+Left and Command+Right on macOS. Hold Shift to extend
any movement. Word navigation and deletion use the platform shortcuts, including
Option+Arrow on macOS and Ctrl+Arrow on Windows and Linux.

The preview uses a hidden textarea for typing, composition, clipboard events,
and accessibility. GPUI owns editing and undo history and draws the glyphs,
caret, and selection. Graphemes outside the supported face appear as missing-glyph
boxes. The editor uses the same outline layout for text layers.

The navigation icons use Lucide's [pencil-ruler](https://lucide.dev/icons/pencil-ruler)
and [shapes](https://lucide.dev/icons/shapes), catalogued as `editor` and `icons`.
The component page dropdown uses these shared, editable Lucide icons.

| Component | Catalog icon |
| --- | --- |
| Typography | [case-sensitive](https://lucide.dev/icons/case-sensitive) |
| Button | [square-mouse-pointer](https://lucide.dev/icons/square-mouse-pointer) |
| Select | [chevrons-up-down](https://lucide.dev/icons/chevrons-up-down) |
| Accordion | [list-collapse](https://lucide.dev/icons/list-collapse) |
| Numeric Field | [hash](https://lucide.dev/icons/hash) |

The album artwork uses the shared `play`, `back`, `share`, and `more` icons.
Its bottom controls use `home`, `pause`, and `search`. The catalogue uses filled shapes for all four
playback icons (`play`, `pause`, `skip-back`, and `skip-forward`).

Scroll with the wheel, arrow keys, Page Up/Down, or Home/End in shorter windows.
Click a catalog card to edit its path anchors and Bézier handles on a fixed fitted
artboard. The visible grid uses one icon unit per cell; snapping is on by default.
Hold **Alt/Option** to bypass snapping, or toggle the magnet button in the bottom-left
mode toolbar alongside Select and Pen. Available selection actions, handle modes, and history
appear in the bottom-right toolbar. Both glass pills use the same shared toolbar component as
the rectangle editor, including shortcut tooltips and keyboard navigation.
Selecting an anchor reveals its curve handles. **Shift-click** toggles anchors in
the selection; drag empty space to marquee-select, holding Shift to add. Dragging
selected anchors moves them together with their attached handles, preserving their
spacing. Arrow keys nudge the selection
(Shift for 10 units, Alt or Snap off for 0.1 units). Hold **Space** and drag to pan,
or use the wheel/trackpad; **Shift+wheel** pans horizontally. On a touchscreen, pinch
to zoom around the midpoint of your fingers, or drag both fingers in the same direction
to pan. A trackpad pinch or **Ctrl/⌘+wheel** zooms around the pointer. The top-right
glass zoom toolbar uses the same animated controls as the editor, from **10% to 800%**.
**100%** is the fitted artboard size.
Click the percentage to reset zoom while preserving the panned center. Camera changes
leave path selection and undo history intact; opening another icon starts from its fitted view.

Choose **Pen** or press **P** to draw a new path in the current icon. Click to place
corners; click-drag to place curve anchors with mirrored handles. A blue preview
connects the last anchor to the pointer. Click the first anchor to close, or press
**Enter** (or choose **Select / V**) to finish an open path. **Escape** discards the
unfinished path. New paths need at least two distinct anchors, start with a round
2-unit stroke and no fill, and become one undo step when finished. Switching icons
or screens cancels unfinished paths. Completed paths return to Select with their
anchors selected. Grid snapping and Alt/Option bypass also apply while drawing.

On wide screens, the floating **Preview** and **Properties** accordions can be collapsed independently.
On phones, each opens from its icon beside the artboard.
Their headers and controls share the editor's 2px inset and nested corner radii. Opening or
closing them, or changing the available actions, keeps the artboard fixed. **Properties**
controls the paths owning the selected anchors or handles. Fill and Stroke can be toggled independently. Stroke width
supports decimals from 0.1 to 1,000 units: type a value or scrub its icon. Switching
a paint off remembers its fill rule or stroke settings. Mixed selections show
mixed values, and an edit applies to every selected path. Icons remain monochrome;
their consumers supply the tint. Filling an open path uses an implicit straight
edge between its endpoints; closing with the pen makes that edge editable.

When selected anchors have two curve handles, three mode buttons appear in the
selection toolbar. **Free** moves handles independently; **Aligned** keeps them opposite
with independent lengths; **Mirrored** keeps them opposite with equal lengths.
Modes apply to the selected anchors, or to the anchor owning a selected handle.
They govern both dragging and nudging and are undoable even if the outline does
not change. Changing mode keeps the outgoing handle in place by default, or the
selected handle when editing one directly. Existing catalog points start free.

**Double-click a segment** to insert an anchor exactly on its line or curve without
changing the outline, even when snapping is enabled. New curve anchors start aligned.
If subdivision shortens only one side of a mirrored neighbor, that neighbor becomes
aligned so its geometry stays unchanged. **Delete**, **Backspace**, or
the trash button removes selected anchors in one undo step. Remaining neighbors
reconnect, retaining their attached curve handles; deletion can change the outline.
Closed contours stay closed with two or more anchors. One remaining anchor becomes
a move-only contour; deleting every anchor removes the contour. Selecting only a
curve handle does not enable anchor deletion.

Each drag is one undo step. **⌘/Ctrl+Z** undoes, **Shift+⌘/Ctrl+Z** redoes, and **Reset**
restores the built-in icon as an undoable change. **Escape** cancels a drag, clears
point selection, or returns to the catalog. Edits immediately update every control
that uses the icon's semantic ID. Each icon keeps its own history across screen
changes. Icon edits are session-only: reloading restores the built-in catalog.

Switching back to the rectangle editor restores its document, selection, camera,
and undo history. Active transforms and appearance edits commit on leaving;
unfinished pen paths are discarded.
The `#icons` URL opens the catalog, and `#icons/rectangle` opens that icon's editor.
Browser Back/Forward switches screens. Reloading also resets the example document.

**Layers** sits between the navigation and creation toolbars on the left.
**Properties** or **Arrange** sits below Zoom on the right, above the selection
and history toolbar. Each panel grows to fit its contents and scrolls when it
runs out of vertical space.
On screens at least 560px wide, all three panels start expanded. Below 560px,
accordions across the app use fixed icon buttons. Tap a button to open its titled
popover beside it. Tap the button again, tap outside, or press Escape to close it.
Opening another popover closes the previous one and keeps the other buttons in place.
Click a heading, or focus it and press Enter or Space, to collapse or reopen it.
On wide screens, each accordion has one rounded background that grows from the trigger to enclose
the expanded content. The header and content sit 2px inside the panel edges.
Hover and press highlights stay within the header.
The canvas remains usable around and between panels.
In **Components**, the dropdown above the preview shows the current page’s icon and name.
Choose **Typography**, **Button**, **Select**, **Accordion**, or **Numeric Field** there.
Returning to Components restores the last selected page. On phones, the **Colors**,
**Spacing**, and **Typography** triggers sit at the top right and open their controls in popovers.
The inspector groups **Colors**, **Spacing**, and **Typography** into separate
floating panels, with 8px gaps and 2px header/content insets. On wide screens, each section
can be collapsed independently. Their controls use the same nested corner radii as the editor. **Colors** edits nine named tokens.
`canvas-background`, `surface`, `field-background`, `hover`, `pressed`, `accent`,
`text`, `text-muted`, and `border`. The shared color picker previews changes live.
**Typography** selects the Body, Heading, and Mono font families and a 14–28px base
size. The **Scale** dropdown offers **Standard** and **Subtle**. Body defaults to Katagami Sans for UI text, buttons,
and captions. Heading follows Body until you choose a separate family. Mono
defaults to Katagami Mono for code, numeric fields, and color
values. The menus include system fonts. At the default 14px,
**Standard** gives 12px captions and labels, 14px body text, and 16px titles.
**Subtle** brings those sizes closer together at 13px, 14px, and 15px. The
Components explorer previews the roles as you edit.
In **Spacing**, **Control radius** rounds buttons, select fields, and numeric fields. **List item radius**
rounds list rows and select menu options and defaults to 2px. Padding and **Icon / label gap**
use em units relative to each control's label font size and round to the nearest pixel.
At a 12px label size, the defaults give 10px of
horizontal padding (0.83em), 8px of vertical padding (0.67em), and a 6px gap
between icon and label (0.5em). Toolbar padding and gaps between controls use pixels.

The panel automatically saves committed color, typography, and spacing edits in
this browser's local storage. It stores only values that differ from the built-in
theme. On reload, GPUI applies valid overrides to the current defaults and skips
retired settings. Choose Done or click outside to commit a color edit. Escape cancels
the active edit. The glass toolbar at the bottom right shows available Undo, Redo, and Reset
actions and disappears when none are available. Undo and Redo update the saved overrides. Reset clears them and
restores the built-in theme, and can itself be undone during the session.
The old `#colors` URL opens Components with its Theme panels.

The same tokens appear as swatches in the shape paint picker. Choosing one copies
its current color and opacity into the solid paint or selected gradient stop.
Later theme edits do not change document paints. Components resolve token names
through `themeColor()` in `src/theme.ts`; document paints remain plain RGBA data.

**Typography** (`#components/typography`) previews Title, Body, Label, Caption, and Code.
Each specimen shows its resolved family, size, weight, and line height. The Body example
uses two lines so you can see the baseline spacing.

**Button** (`#components/button`, also the default for `#components`) opens a comparison
grid with variants across the columns and states down the rows. Use the Columns
and Rows menus to compare any two of Variant, State, and Size. Selecting the
dimension on the other axis swaps them. The arrows beside the fixed value cycle
through the third dimension. Each cell shows a static specimen of the same Duplicate
action. The grid scrolls in both directions when the specimens need more room.

Hover either fixed-value arrow or hold it down to try the live button feedback.
The background eases into the hover color over 110 ms and into the pressed
color over 60 ms. Moving away or releasing mid-transition starts from the
displayed color. The app navigation, toolbars, list items, selects, and inspector controls share
these timings. Focus, selection, and edits update immediately. With reduced motion
enabled, the background switches to its target color in one frame.

Buttons come in Small, Medium, and Large. Medium uses the theme's label size.
Small and Large use the neighboring steps on the type scale, so their padding
and icon-to-label gaps scale with their labels. The examples,
app navigation, and shared action toolbars all use `renderButton()` from `src/ui/button.ts`
and reflect theme and catalog icon edits. Button icons are four-thirds of the
label font size, rounded to the nearest pixel.
At the default 12px label size and 8px vertical padding, both icon-only and
icon + text buttons have a 16px icon and a 32px preferred height. Icon-only
buttons are square. Labeled buttons add vertical padding to the taller of the
font’s cap height and the icon, and their width includes the label advance,
horizontal padding, and any icon and gap. The preferred size has a 24px
minimum on each axis. The painted button and its native hit area use the same bounds.

Button, Select, and Numeric Field share a focus glow in the theme’s accent color.
Their **Focus** examples show the same glow. Accordion uses a 2px inset accent ring
for keyboard focus.

**Select** (`#components/select`) shows one live field with controls for icons
and disabled state. The field fits its selected value or placeholder. The menu
fits its widest option, including icons and the checkmark slot, up to the
available viewport width. Open the field and use the arrow keys or type to move
the highlight. Enter applies the highlighted choice and Escape dismisses it.

**Accordion** (`#components/accordion`) previews the disclosure control used in the
theme inspector. Click a header or focus it and press Enter or Space to toggle
its content. Below 560px, the examples open to the right of their icon buttons.
On wide screens the shared background expands with the body, and the header and content share
a 2px panel inset. The body opens or closes over 140 ms, moving the sections below it.
Toggling again reverses the transition from its current position. Collapsing
a section returns focus to its header if a control inside had focus. With
reduced motion enabled, the layout settles immediately.

**Numeric Field** (`#components/numeric-field`) compares unitless values (`20`), pixels
(`20 px`), and em units (`1.4 em`). Columns show Default, Hover, Focus, Invalid, and
Disabled. Invalid values give the field a red glow, even while it has focus.
Correcting the value restores the focus glow. Use the Columns or Rows menu to swap
state and value format. Each cell holds its state so the examples can be compared side by side.

## Local development

Requires Bun 1.4.4 or later, a Node.js version supported by the Cloudflare CLI (22.23+, 24.22+, or 26.12+ within those major versions), and a browser with WebGPU support.

```sh
bun run orumai:setup
bun run dev
```

The Vite development server serves the gallery at `/`. Choose **Create**
or open `/?new` to create an artboard. For the playground at `/playground`, edit `src/example-scene.ts` to change the
background, rectangle geometry, corner radii, strokes, transforms, colors, or order. The scene is plain data, with
no GPU resources embedded in its nodes.

Scene text defaults to Katagami Sans at weight 400. The app loads the bundled Latin
subsets of Katagami Sans, Serif, and Mono alongside WebGPU before measuring the
document. Scene text and UI labels draw glyph outlines through the path renderer.

The runtime assets are checked in. To regenerate them from the vendored source,
run `bun run fonts:build` with `uv` installed. Use `bun run fonts:build --check`
to verify the generated files. See the [font assets and licenses](public/fonts/README.md).

Hold **Space** and drag the canvas to pan, or use the wheel/trackpad to scroll in
either direction. **Shift+wheel** scrolls horizontally. On a touchscreen, pinch the
canvas to zoom from 10% to 800%, or drag two fingers in the same direction to pan. A trackpad
pinch or **Ctrl/⌘+wheel** zooms around the pointer. The glass zoom toolbar in the top-right
corner shows the current percentage. **−** and **+** step through
zoom levels around the canvas center; click the percentage to return to **100%**.
Toolbar zooms ease over 180 ms using the shared motion system, with immediate changes
when reduced motion is enabled. Repeated clicks advance from the pending zoom level;
direct canvas input interrupts the animation at the displayed view.
Unavailable zoom actions hide at the limits. When the zoom controls and screen
switcher cannot fit side by side, the zoom controls move below the switcher.
The mode toolbar sits in the bottom-left corner of the canvas. Selection actions,
Undo, Redo, and Reset sit in the bottom-right corner, aligned with the zoom controls.
In both editors, the mode buttons form a horizontal row at every width. The selection
and history buttons form a row at 560px and wider, and a vertical column on narrower screens.
In the icon editor, Preview and Properties stack along the right edge between the zoom
controls and the selection toolbar. In Components, wide layouts keep the toolbars
8px clear of the inspector column.
All toolbar backgrounds use liquid glass to blur and refract the canvas beneath them.
Hovered tools catch a translucent light highlight and a soft halo behind the icon;
pressing strengthens the highlight, while the selected tool retains its accent fill.
These remain fixed, and
selection handles and hit areas retain their screen size. Wheel input
over the layers panel scrolls its list; input over UI never moves the camera.
Camera motion stays outside document history. **Escape** cancels an active pan;
releasing Space during a pan lets that drag finish normally.

Choose **Rectangle** or press **R**, then drag in any direction to draw a new rectangle.
Hold **Shift** to draw a square. Release to finish and return to selection with the new
rectangle selected. Both edges must be at least 8 CSS pixels; a click or tiny drag
does not create a shape. **Escape** cancels drawing and returns to selection;
**V** or the **Select** button also activates selection.

Choose **Text** or press **T**. Click to start an **Auto width** layer that grows
to fit its longest line, or drag to draw a **Fixed size** text box. **Auto height**
keeps the chosen width and grows vertically as text wraps. Fixed boxes retain both
dimensions and show text that flows below their bottom edge.

Text bounds run from the first line’s cap height to the last line’s alphabetic
baseline. Line spacing is preserved between rows, and accents and descenders
can extend beyond the box.

Switch modes in Properties. Dragging a side handle or editing **W** gives auto-width
text a wrapping width. Resizing the height or dragging a corner sets a fixed box.
These operations preserve the font size. **Enter** adds a line break. Click outside the text or
press **⌘/Ctrl+Enter** to finish. **Escape** cancels the session. Double-click
a text layer to edit it again, or press **Enter** with the layer selected.
In **Properties**, choose a font family and type or scrub its weight. Katagami Sans
and Serif support weights from 100 to 900. Katagami Mono supports 100 to 700.
Family and weight belong to the selected layer. The editor uses one outline layout
for drawing, wrapping, and caret placement. Undo restores the previous setting. Properties
also lets you change its font size, line height, position, rotation, fill color, and opacity.
The **Line height** field beside font size sets the distance between baselines in pixels.
Auto follows the font size at 120%. Type or scrub a pixel value for fixed spacing,
or clear the field to return to Auto. The first and last lines keep their trimmed edges.
Creating a layer or editing its contents takes one document undo step. While
editing, undo and redo operate on the text in that session.

Choose **Icon** or press **I**. Click to place a 24 × 24 check icon, or drag to
set its size. The catalogue selector in **Properties** swaps the artwork. Use
**Fill** to change this copy’s solid colour and opacity. Dragging any resize
handle or editing **W** or **H** keeps the view square. Editing the original
artwork in **Icons** updates every view that uses it.

**Duplicate** or **⌘/Ctrl+D** copies the selected layers, including their appearance
and rotation, and places the copies 20 document units down and right. Copies retain
their relative stacking order and become the new selection.
**Delete** (or **Backspace**) removes the selection. Each creation, duplication, or
deletion is one undo step, and undo restores the previous selection as well.

Click within a layer's bounds or choose it in **Layers** to select it.
**Shift-click** a canvas shape to add it to or remove it from the selection.
In **Layers**, **Shift-click** selects the range from the last clicked row, and
**⌘/Ctrl-click** adds or removes individual layers.
Drag empty canvas to draw a marquee that selects intersecting shapes; **Shift-drag**
adds those shapes to the existing selection. Marquee selection follows each shape's
rotated logical bounds, including unfilled interiors. It is independent of camera zoom.
A shared outline surrounds multiple selected shapes. Drag any selected shape to
move the whole selection, keeping its spacing and each shape's appearance intact.
Selection changes do not create undo steps; **Escape** during a marquee restores
the previous selection. With nothing selected, open **Fill** in **Properties**
to choose a solid canvas colour or edit a gradient’s stops and position. Selecting a layer shows its
properties and transform handles.

While moving a selection, edges and centers snap to nearby visible shapes within
**6 screen pixels**, at every zoom level. Multiple selections snap using their shared
document-space bounds, keeping their internal spacing intact. Pink smart guides show
the active horizontal and vertical alignments. Snapping considers targets within
160 screen pixels along the other axis, so distant shapes do not attract the drag.
Snapping starts on. Click the magnet in the bottom-left toolbar to toggle it.
Hold **Alt/Option** to bypass snapping temporarily. The magnet and drag preview
update immediately, even without pointer movement. A selection click never snaps the shape.
Guides disappear when the drag finishes or is canceled. A snapped move is still one
undo step; rotation, keyboard nudges, and numeric edits retain their existing behavior.

Corner and edge resizing use the same nearby targets, guides, and **Alt/Option**
bypass. Free corners snap their dragged point to target edges or centers. Edge
resizers snap along their permitted resize axis, preserving the entire opposite edge
and the other dimension, including on rotated shapes. **Shift** keeps a corner resize
proportional; its snaps follow that diagonal. Snapping never overrides minimum sizes
or reports a guide that the constrained geometry did not reach. Alt/Option and Shift
update the preview immediately when pressed or released. Clicking a handle or moving
along an edge without resizing does not pull the shape into a snap.

With two or more shapes selected, the **Arrange** panel on the right aligns their left,
horizontal center, right, top, vertical center, or bottom against the selection's
combined bounds. Bounds follow each shape's transformed geometry in document space.
With three or more selected, **Distribute horizontal spacing** and **Distribute vertical
spacing** create equal edge-to-edge gaps, accounting for different shape sizes.
The first and last shapes along that axis stay fixed. Overlapping shapes can keep
equal negative gaps; arrangements that would reverse their order are left unchanged.
Alignment and distribution only translate shapes, preserving rotation, dimensions,
paint, and stacking order. Each action creates one undo step; repeating an already
applied arrangement does not add an undo step. Camera pan and zoom have no effect.

With one shape selected, drag a square corner handle to resize both dimensions, drag an edge to resize
one dimension, or drag near any corner to rotate
about the rectangle's center. Each selected corner has a fixed 24-CSS-pixel hit
radius: the inner 12 pixels resize, and the surrounding ring rotates. These areas
stay the same size as the rectangle changes size, orientation, or camera zoom. The nearest
corner wins when areas overlap; the cursor shows the action before dragging.
Resize cursors use a black SVG double arrow with a white outline, rotated to the
handle's orientation. Corner arrows bisect the two adjoining edges. On text boxes
and rectangles, they stay at 45° or 135° relative to the box as it resizes.
The browser draws the cursor with a centered hotspot. The editor caches generated
angles and supplies native resize cursors as fallbacks.
The rotation cursor uses the same black stroke and white outline.
Edges have a fixed 6-screen-pixel hit band on either side, outside the corner hit
regions. Their midpoint handles appear when there is room between the corners.
Dragging left/right changes only width; dragging top/bottom changes only height,
following the shape's orientation and holding the opposite edge fixed. Grabbing
slightly off an edge does not make the shape jump, and moving along the edge does
not resize it. Corner resizing holds the opposite corner fixed. **Shift** preserves
proportions for corner resizing and snaps rotation to 15° steps; edge resizing
always stays on one axis. Shapes cannot be resized
through their opposite corner; each edge has a minimum length of 8 screen pixels.
An edge already smaller than that, set numerically, can grow smoothly without
jumping to the drag minimum.

The resize handles edit the rectangle's local width and height, adjusting its local
origin when needed to keep the opposite corner or edge fixed. Corner radius and stroke
width retain their values, and the node's existing transform stays unchanged.
Fill and stroke gradient endpoints adjust proportionally to the new bounds.
The renderer still clamps the effective radius to half the shorter side, so small
rectangles remain valid without losing their stored radius when enlarged again.
Selection and dragging
use the full rectangle bounds, including rounded cutouts and empty outline interiors,
regardless of paint opacity. These bounds follow the node's rotation and transform;
they are not a larger screen-aligned bounding box. Overlapping rectangles are picked
from front to back. Selection does not change painter order.

Arrow keys nudge the entire selection by 1 document unit, or 10 with **Shift**. **Escape** cancels an active
gesture or exits the rectangle tool, otherwise clears selection; clicking empty
canvas with the selection tool also clears selection.
Use **Undo / Redo**, **⌘/Ctrl+Z**, or **⌘/Ctrl+Shift+Z** to step through edits.
Each completed document drag is one undo step. **Reset** restores the example and
the initial camera. Its document changes can be undone; undo never restores camera
position or zoom. Edits and the last 100 undo steps live in memory; reloading returns to
the example scene.

If a document drag loses pointer capture or window focus, the last visible edit is
kept as one undo step. A release outside the interaction surface can still supply
the final position; a later hover after a missed release never continues the drag.
**Escape** or **Undo** during a drag explicitly cancels that in-progress edit.

Select a rectangle or frame to reveal compact geometry fields in the separate Properties panel.
**X** and **Y** share the first row, **W** and **H** the second, and **Rotation** and **Radius** the third.
The Rotation and Radius fields have inset icons. Click a value to type,
use **Tab** to move through fields, and press **Enter**
or click elsewhere to commit. **Escape** restores the value from before editing.
Valid drafts preview immediately; incomplete or invalid drafts stay in the input
without entering the document. Enter keeps an invalid draft open for correction;
leaving it restores the original value.
Displayed values and newly opened inputs round to whole numbers. The document
retains full precision; opening and closing a field without typing does not change it.
Decimal values can still be entered explicitly.

Drag the inset letter or icon horizontally to scrub its value: one unit per screen
pixel, ten with **Shift**, or one tenth with **Alt/Option**. Each typed edit or scrub
creates one undo step. Clicking a handle without dragging also selects the value's text.
The field and its handle share one background; text editing stays inside the value area.
X and Y position the shape's transformed top-left corner in document coordinates,
moving it along the document axes while preserving its size, rotation, and appearance.
Width and height edit local geometry from its fixed top-left
corner, preserve the node's transform, stroke width, and radius, and resize gradient
coordinates proportionally. Rotation uses clockwise degrees around the shape's
center, preserving its size and appearance; negative angles rotate counterclockwise.
Equivalent turns are displayed between −180° and 180°. Values are independent of
camera zoom. Dimensions must be at least 0.01 and radius at least zero; values may
be up to 1,000,000, with position and rotation also accepting negative values down to −1,000,000.
The stored radius may exceed half the shape size; the renderer clamps its appearance.

**Fill** and **Stroke** each have a checkbox beside the section heading. The paint input
and opacity field sit side by side. Opacity uses a trailing **%** as its scrub handle,
which stays visible during text editing. Stroke width has its own icon as the drag handle.
Turning a paint off retains its colors and width
for the next time it is enabled. Enabling a previously absent paint creates a blue
fill or a white, 2-unit stroke. Tab and Shift+Tab scroll each focused field into
view when the Properties panel is shorter than its contents. The panel keeps its
scroll position separately from document history.

Enable **Drop shadow** below Stroke to cast a shadow from the selected shape's
fill and stroke. Click the swatch to change its color, or edit opacity, X and Y
offsets, and blur. The default is black at 32% opacity, 4 units down, with 12
units of blur. Offsets and blur use the shape's local units and follow its
transform and canvas zoom. Switching the shadow off retains its settings.

Click a Fill or Stroke swatch to open the WebGPU paint editor. Choose **Solid**,
**Glass**, or one of the four gradients. Switching between gradients keeps the
stops, their colors and opacity, the selected stop and the interpolation mode.
Choose **sRGB** (the default) or **OKLab** for perceptual blending in the picker header.
The ramp and canvas use the same mode when you insert a stop.

- **Linear** — Drag either square endpoint to change direction and length. Drag the line to move the gradient.
- **Radial** and **Diamond** — Drag the center to move the gradient. Drag the square at the end of the stop line to rotate and scale the primary radius. Drag the other square to stretch the second radius.
- **Angular** — Drag the center to move the gradient. Drag the square to rotate the seam. Stops run clockwise around the ring. The two pins beside the seam control its start and end colors independently.

With the magnet on, drag an endpoint, center or linear midpoint within **6 screen pixels**
of the shape's edges or center to snap. Background gradients use the viewport.
Pink guides show alignment. Stops snap to quarter intervals and other stops on
the ramp or canvas, including around the angular ring. Hold **Alt/Option** to
bypass the magnet. Hold **Shift** while turning the axis to constrain its angle
to 15° steps. The second radius snaps to the primary length when close, or
whenever **Shift** is held.

Click the stop line, angular ring or picker ramp to insert a stop at the sampled color and opacity.
The **+** button places a stop midway through the largest gap. Drag a circular
stop on the canvas or ramp to reposition it. Use the arrows beside the percentage
to select overlapping stops. Drag the percentage or focus it and use the arrow
keys to adjust the selected position. The color and opacity controls apply to
the selected stop. **−** or **Delete** removes it while keeping at least two stops.
Keyboard focus exposes buttons and native range controls for the same actions.

For a rectangle or frame, choose **Image** in the Fill picker and select a local image file.
Click an existing image fill to preview it and choose **Replace image…**. Importing
preserves fill opacity and commits one undo step. Each replacement affects only the
selected layer, even when other layers use the same artwork. Shared artboards
retain uploaded images across sessions. The playground keeps images in memory
for the current session.

In the image picker, **Fill** covers the shape and crops any overflow.
**Fit** shows the whole image and leaves any extra space transparent. The nine
positions control which part to keep when cropping, or where the image sits in
the extra space. The preview uses the shape's proportions. Image fills default
to centered Fill and keep their placement when the shape is resized or the image is replaced.

Each shape remembers its previous paint separately for Fill and Stroke. Switching
back from a different material restores the previous paint. Visiting a third
mode replaces the older remembered paint. A new gradient fades from the
current color to transparent. Switching from a gradient to Solid or Glass uses
its first stop unless a previous paint is restored. Glass uses the color as a subtle
tint and alpha as the whole effect's opacity. Remembered gradient endpoints resize
with the shape, and duplicates own copies of both paints. Mode memory lives in the document
alongside the active paint and participates in undo; reloading still resets the example.

**Done**, **Enter**, or clicking outside commits the entire paint editor session as
one undo step, including mode changes, positioning and stop edits. **Escape** or **Undo**
cancels the whole session and restores both the visible paint and remembered settings.

The paint opacity field shows the highest stop opacity and scales all gradient
alphas together, preserving their ratios while the original maximum is nonzero.
If all stops are transparent, increasing opacity gives them equal alpha. The picker
can edit each stop's alpha independently. Stroke width changes leave geometry and
corner radius unchanged. Opacity accepts 0–100%, and stroke width accepts 0–1,000,000.

`src/ui/numeric-field.ts` draws both idle values and active drafts in WebGPU,
including the caret, selection, and IME underline. An invisible native input
handles text entry, clipboard, and accessibility. Active drafts are separate from
numeric document state. Inline layer renaming uses the same draft renderer.

`src/ui/select.ts` is a reusable WebGPU select for string values and labels, with
optional icons and a placeholder. Its owner supplies options and `onChange`, updates
the value and field bounds, and paints `popupLayers` above other controls. The
Properties icon picker and the Button preview’s Columns and Rows menus use this component. A semantic combobox and
listbox provide one tab stop; arrows, Home/End, Page Up/Down and typing navigate the
menu, Enter or Space accepts, and Escape cancels. The popup scrolls independently
and closes on outside clicks, focus loss, or changes to its owning selection.

The panels use a small, pure layout engine in `src/core/layout.ts`. Properties'
geometry and paint sections are rows and columns of named boxes, with padding, gaps, and
fixed, content-sized, or remaining-space (`fill`) dimensions. A section's height
comes from its children, so inserting a field also moves later sections and updates
the scrollable content height. The resolved rectangles feed drawing, hit testing,
and native input placement through the existing controls.

```ts
const section = column([
  row([
    box('label', { width: 'fill', height: 20 }),
    box('toggle', { width: 20, height: 20 }),
  ], { width: 'fill', gap: 8 }),
  box('opacity', { width: 'fill', height: 32 }),
], { width: 'fill', gap: 8, padding: 8 });

const size = measureLayout(section);
const result = layout(section, { x: 0, y: 0, width: 200, height: size.height });
const opacityBounds = findLayout(result, 'opacity').bounds;
```

Measurement uses intrinsic sizes supplied by callers, including any text measurements.
Arrangement assigns an exact root rectangle; main-axis `fill` children share the
remaining space equally. Fixed and content-sized children do not automatically shrink
or wrap, and overflow bounds are reported to callers. Alignment controls the cross
axis; justification positions unused main-axis space. Clipping, scrolling, panel and
popup anchoring, focus, interaction, and rendering remain outside the layout core.
The toolbar's action groups and the color picker's color area, sliders, and footer
use that layout engine. Layers and Properties use the shared
Accordion and its 2px inset around the header and content. Layers keeps constant-time row addressing and only
draws visible rows, so offscreen items do not create layout nodes.

The editor owns a cloned scene, while the active tool, selection, pointer gestures, and history
stay outside scene nodes. GPUI draws selection bounds, handles, the marquee, and snap guides
in screen pixels. The toolbar uses the same rectangle pipeline for its panel and button states.
All toolbars share the glass material, subtle shadow, and light hover treatment.
The theme defaults to pill-shaped toolbars with circular tool buttons.
Its monochrome icons live in `src/icons/` and render directly in
the final WebGPU target from plain vector data. Unavailable actions are hidden:
Duplicate and Delete require a selection, Frame and Unframe require an eligible
selection, and Undo and Redo require history in the corresponding direction.
Reset remains available to restore the scene and view. The gap between the two
toolbar panels remains usable canvas. Inside each toolbar, button hit areas fill the
panel and meet halfway across visual gaps, so hovering or clicking between tools
targets the nearest button. Enabled buttons show the action name on hover or keyboard focus.
When an action has a keyboard shortcut, it appears in muted text a small gap
to the right of the name, on the same line. Tooltips have the same height with
or without a shortcut. Shortcuts use Command on macOS and Control elsewhere.
The toolbars, Arrange panel, and app navigation share one tooltip. Hovering an
enabled button for 400 ms opens it. Moving across nearby buttons updates the label
immediately and glides the tooltip to its new position over 140 ms, with 150 ms to
cross gaps. Keyboard focus shows it immediately. Reduced motion skips the glide.
The tooltip tries the opposite side when its preferred side would run past the canvas edge.

`src/raster-renderer.ts` routes icons to direct Slug rendering and draws complete
text runs through a textured-quad pipeline with a bounded texture cache. UI labels center the space between
the font’s cap height and alphabetic baseline in each row. The browser measures
that space with `text-box-trim: trim-both` and `text-box-edge: cap alphabetic`
and caches it per font. Canvas2D shapes each text run and measures its full ink
coverage. The text shader reads cached alpha coverage and applies the current UI
color, so hover and selection changes reuse the texture. Text cache keys include
the source, raster size, backing scale and font settings; entries are invalidated
when fonts load. Direct icons retain prepared curve geometry and evaluate
coverage, tint and opacity in the final render pass. The optional Canvas2D and
Slug mask backends instead cache icon coverage textures for comparison. Icons
require no SVG assets, image decoding, or temporary object URLs.

`src/core/path.ts` defines a small, renderer-independent vector format: `move`,
`line`, `cubic`, and `close` commands, grouped into shapes with optional fill rules
and centered strokes. A graphic has a local viewBox; its source retains the Bézier
control points. `src/core/slug-path.ts` prepares geometry for the Slug backends;
`src/path-raster.ts` is the optional browser adapter. The path data contains no SVG
serialization, image decoding, tessellation, or GPU resources. Geometry and stroke
edits change a canonical content key and rebuild prepared geometry or cached masks;
placement and tint reuse those resources. The icon's viewBox maps into its
requested size and clips at the viewport.
The icon `.ts` files preserve the originals' separate strokes and contours, with
circular arcs approximated by cubic segments of at most 90 degrees. Small authoring
helpers in `src/icons/path-helpers.ts` expand circles and rounded rectangles into
the same editable commands; there is no SVG parsing in the live path pipeline.
Pure point editing, handle constraints, segment insertion, hit testing, and deletion
live in `src/core/path-edit.ts`, `path-handles.ts`, `path-segments.ts`, `path-hit.ts`,
and `path-delete.ts`. `path-pen.ts` builds new contours, and `path-appearance.ts`
edits their paint settings. Handle modes belong to the endpoint of a path command and
travel with its geometry. History includes modes in its edit key; rendering cache
keys exclude them, so a constraint-only change reuses prepared geometry or masks.

The layers panel lists frontmost shapes first. Click a row to select its shape.
Double-click a layer name, or press **F2** with a row focused or one layer selected,
to rename it inline. **Enter** saves, **Escape** cancels, and clicking elsewhere
saves before the next action. Clearing the name restores its generated label.
Custom names are independent of stable layer IDs, survive duplication, and support
undo/redo. Text and icon layers retain their content-based labels until renamed.
**Frame selection** in the toolbar, or **⌘/Ctrl+Alt+G**, wraps selected siblings
in a transparent frame. Free-positioned siblings keep their canvas positions.
The frame takes the frontmost selected layer's stacking position, and its children
retain their relative order. Expand or collapse frames with their disclosure arrows; keyboard
Left/Right collapses, expands, or navigates between parents and children.
Double-click a frame on the canvas to edit inside it, or select a child in Layers.
New shapes are created in the frame being edited. **Escape** returns to its parent.
Moving or rotating a frame carries its contents. Resizing from the top or left
keeps free-positioned children at the same offset from the frame’s top-left.
In **Properties → Layout**, choose **Row** or **Column** to arrange its children.
Set the gap, horizontal and vertical padding, and cross-axis alignment. Use
**Stretch** to size axis-aligned child rectangles and frames across the stack.
In a column, it also stretches Select and Checkbox to the width inside the frame’s padding.
Those layers can also share the remaining space along the stack with **Fill remaining space**.
Choose **Hug contents** to size a column's height or a row's width from its
children, gaps, and padding. The top-left stays anchored and **Stretch** can
still size children across the stack. Fill children use their current size
while the stack hugs. Choose **Fixed** to edit the dimension from its current size.
Layers lists stacked children in canvas order, top to bottom for columns and
left to right for rows. Drag the layer rows to reorder the stack.
Choose **Free** to edit child positions independently from their current positions.
In Properties, **Fill** paints behind the children, **Stroke** draws an inset border
over them, and **Drop shadow** casts from the frame's own fill and stroke.
**Corner radius** rounds that outline. Enable **Clip content** to crop descendants
to the same outline. The frame's shadow can extend outside its own clip. Nested frames apply
their clips in order. Clipped portions are excluded from canvas picking, and
the Layers panel still gives access to every child. New frames start with clipping
off and retain their radius when clipping is toggled. Duplicate creates a complete
independent subtree, and delete, undo, and redo operate on the whole subtree.
**Unframe selection** in the toolbar, or **⌘/Ctrl+Shift+G**, removes selected frames
and promotes their children into each frame's stacking position. A free-positioned
parent preserves their canvas geometry. A stack reflows the promoted children.
The promoted children become selected. Multiple frames can be removed in one undo step; other selected layers
remain selected. If both a frame and its descendant are selected, only the outer
frame is removed, preserving nested frames for another Unframe action. Empty frames
are removed without creating replacement layers.

**Shift-click** selects every row between the anchor and the clicked row, including
both ends, using the currently visible tree rows. Repeated Shift-clicks extend or
shrink the range from the same anchor.
**⌘/Ctrl-click** toggles an individual row and sets a new anchor;
**⌘/Ctrl+Shift-click** adds a range to the existing selection.
Scroll the list or drag its scrollbar when it overflows. Its heading stays fixed
while rows and text clip to the list's viewport. Keyboard focus
can move through rows with the arrow keys, Home, and End; Enter or Space selects.
The layer-ordering actions in the bottom-right selection toolbar change stacking order:
**⌘/Ctrl+]** brings the selection forward one step, and **⌘/Ctrl+[** sends it backward.
Add **Shift** to bring it to the front or send it to the back. Multiple selected layers
keep their relative order; each selected run moves past one neighboring layer for a
single step. Ordering preserves geometry and selection and takes one undo step.
Ordering actions are hidden when they cannot change the order. Framing and the ordering commands
require selected layers to share a parent; selected descendants of a selected frame
travel with that frame and are not transformed a second time.
Drag a layer row to reorder it at the insertion line. Dragging a selected row moves
the entire selection together in its existing stacking order; dragging an unselected
row moves just that layer. Hold near the top or bottom of the list to scroll while
dragging. The canvas keeps its current order until release, and the drop takes one
undo step. **Escape**, **Undo** during the drag, or releasing outside the list cancels
the move without changing the document or selection.

Drop onto the middle of a frame row to move layers inside it. They go at the end
of a stack or in front of the existing contents of a free frame. The frame
highlights and the drag badge names the destination. Drop near
the top or bottom of a frame row to place layers before or after its whole subtree.
Between rows, the insertion line shows the destination hierarchy level; move left
at a shared boundary to move layers out to a parent or the scene root. A collapsed
destination expands after a successful drop. Selected layers can come from different
parents and move together in their existing painter order. Reparenting preserves
the complete canvas transform, including rotation, scale, and shear. Frames carry
all their descendants, and drops into their own descendants are rejected. Each drop
is one undo step, restoring hierarchy, selection, and editing scope together.
Layers, dropdown options, and component navigation share the list-row renderer
and content sizing in `src/ui/`. Rows support leading and trailing icons, fitted
labels, and the live list-item radius. Layer rows use an 8px radius to nest inside
the 10px accordion panel with its 2px inset. Each layer has an icon for its type:
rectangle, text, frame, or icon. Frame disclosure arrows remain separate, and
inline renaming stays aligned with the label beside the type icon. Each host
retains its own selection and keyboard behavior. Scrolling uses the shared
scroll-container helpers and stays outside the document and undo history.

UI pointer hit regions come from the same layout as their drawing lists and
take priority over document picking. Captured presses stay with the control where
they started, even when dragged across other panels. Visually hidden semantic buttons
supply keyboard focus and accessibility. WebGPU renders their focus indicators.
Panel, popup, and tooltip footprints mask the editor overlay. Glass samples the
backdrop before GPUI composites the editor marks. A transparent textarea receives
keyboard, clipboard, and IME input while GPUI paints the text caret, selection,
and composition underline with the document's rounded frame clips. Hit testing
and transform calculations in `src/editor/geometry.ts` share the renderer's core
affine, shape, and paint functions.

Document coordinates correspond to CSS pixels at 100% zoom. The camera maps them
to screen coordinates as `screen = document * zoom + cameraOffset`; its offset is
in CSS pixels. Pure conversions, anchored zoom, and pan calculations live in
`src/core/camera.ts`. Pointer editing converts back to document coordinates, while
the renderer composes the camera outside each node's transform without changing
the stored scene. Property values remain independent of camera zoom.

Screen coordinates use CSS pixels from the top-left. The backing resolution follows
device pixel ratio. The background is an implicit viewport-sized rectangle;
children render over it in array order. UI follows in ordered layers, each drawing
its rectangles, icons, and text. A layer can clip all its content to a CSS-pixel
rectangle, converted to a framebuffer scissor using the actual backing scale.
Geometry and raster instances upload once per frame; draw ranges preserve layer order.

For a document frame with `clipContent: true`, the renderer copies the current
backdrop into a temporary texture, draws the children, then composites them
through the frame's antialiased outline. This lets glass children sample preceding
layers and applies edge coverage once even where children overlap. Each active
level of nested clipping uses one canvas-sized texture, reused across siblings.

`src/core/` contains pure types and calculations with no browser or GPU dependencies.
`RectNode` combines the core `Rect` geometry with paint, identity, and an optional
`Affine2D` transform. The transform maps the rectangle's local coordinates into
the scene; omitting it means identity. The viewport background always uses identity.

Set `cornerRadius: 24` on a rectangle to round all four corners. The radius is in
local CSS pixels, defaults to zero, and clamps between zero and half the shorter
side. Zero-width or zero-height rectangles have no filled area. Singular transforms
are skipped by the vertex shader.

Each rectangle still uses two triangles. The fragment shader evaluates a rounded-box
signed distance and uses screen-space derivatives (`fwidth`) to estimate edge coverage.
That coverage weights the premultiplied paints, including their alpha. The quad expands
to contain the antialiasing fringe, accounting for the transform and actual backing
resolution; gradient coordinates stay attached to the original shape. This is an
approximation to pixel coverage, with limitations for very small or severely distorted
shapes, rather than exact area integration.

Transforms use column vectors and the matrix `[a c tx; b d ty; 0 0 1]`.
`compose(outer, inner)` applies `inner` first, then `outer`. Positive rotation is
clockwise in our downward-increasing screen coordinates. For example:

```ts
// Rotate around the local origin by 15 degrees, then move to (220, 180).
transform: compose(translation(220, 180), rotation(Math.PI / 12))
```

The CPU reference uses JavaScript numbers. The renderer converts data to `f32`
when packing GPU buffers. The shared WGSL affine helper is used by both the vertex
shader and a compute-based comparison test; numerical agreement is checked with
an explicit tolerance, not assumed to be bit-for-bit identical.

Fills and strokes support solid colors, multi-stop linear, radial, angular and diamond gradients, and liquid glass.
Rectangle fills also support registered images. Here is a three-stop gradient.

```ts
fill: {
  type: 'linear-gradient',
  start: { x: 0, y: 0 },
  end: { x: 240, y: 160 },
  stops: [
    { offset: 0, color: { r: 1, g: 0.78, b: 0.3, a: 1 } },
    { offset: 0.35, color: { r: 0.95, g: 0.22, b: 0.12, a: 1 } },
    { offset: 1, color: { r: 0.46, g: 0.12, b: 0.72, a: 0.6 } },
  ],
}
```

Supply at least two stops ordered by offset from 0 to 1. The first and last
colors extend beyond their stops. Equal offsets create a hard edge, with the
last stop at that offset taking effect there. The older `colors: [start, end]`
form still works for linear stops at 0 and 1. The editor switches to `stops` when
you change a stop position, add a stop or choose another gradient type.

Gradient endpoints use CSS pixels relative to the rectangle's top-left, before
its node transform. Moving or rotating a node carries its paint with it; editor
resizing updates gradient endpoints to retain their relative positions in the bounds.
The background uses the viewport's top-left.

For `linear-gradient`, the renderer projects onto the segment from `start` to
`end`. For `radial-gradient`, `angular-gradient` and `diamond-gradient`, `start`
is the center and `end` is the primary radius endpoint. The optional `secondary`
point specifies the second radius endpoint. It defaults to a clockwise quarter
turn from the first. The two radii define local coordinates for elliptical distance,
angle or diamond distance. The angular seam follows the primary radius. A collapsed
axis or singular pair of radii selects the first color.

Scene colors use straight alpha and sRGB channels from 0 to 1. Set the optional
`interpolation` field on any gradient to `"srgb"` (default) or `"oklab"`.
Adjacent colors are premultiplied by alpha in the selected space, so a fully
transparent stop contributes no color. OKLab samples are converted back to sRGB
and clipped to its gamut. The renderer blends premultiplied sRGB samples using
source-over compositing.

The renderer represents solid paints with identical stops and a zero-length axis.
Solids and gradients use the same pipeline and sampling helper. Glass uses a
separate fragment entry point with the preceding scene as a sampled texture.
The fragment shader reduces visible bands in gradients and soft shadows with
ordered dithering. An 8×8 pattern of physical pixels mixes neighboring color
levels to approximate intermediate shades. The pattern stays fixed between frames.

To fill a rectangle or frame with an image, register a decoded bitmap under an asset ID
and reference that ID in the scene. This example uses an image `File` named `file`.

```ts
const bitmap = await createImageBitmap(file);
try {
  renderer.registerImage('album-cover', bitmap);
} finally {
  bitmap.close();
}
rect.fill = { type: 'image', assetId: 'album-cover', opacity: 1 };
renderer.render(scene);
```

Images scale uniformly. The optional `fit` field accepts `'cover'` (the default)
or `'contain'`. A normalized `position` aligns the image along each axis,
from `{ x: 0, y: 0 }` at the top left to `{ x: 1, y: 1 }` at the bottom right.
Both axes default to 0.5. Rotation and zoom carry the image with the shape.
Opacity defaults to 1 and multiplies the image's own alpha. All layers with
the same ID share one upload. Registering a new bitmap under that ID replaces it
on the next render. `renderer.removeImage('album-cover')` releases its texture
and makes that fill transparent on the next render.

Rectangles and frames can also have an inset solid, gradient, or glass stroke.

```ts
stroke: {
  width: 6,
  paint: { type: 'solid', color: { r: 0.5, g: 0.92, b: 1, a: 0.8 } },
}
```

Stroke widths use local CSS pixels and stay unchanged during editor resizing.
An explicit node transform still applies to all local coordinates. The border sits inside
the existing boundary, so adding a stroke leaves the outer geometry unchanged.
Its inner radius shrinks with the inset and bottoms out at zero. Negative or zero
width draws no border; a width reaching half the shorter side consumes the interior.
Stroke gradients use the same original top-left coordinates as fill gradients.

Omit `fill` for an outline with a transparent center. A stroke paints over any fill
beneath it, so translucent strokes reveal the fill. The shader partitions the outer
coverage between the interior and border before combining their colors, avoiding a
seam or doubled opacity at the outer antialiased edge. Omit both paints for an invisible
node that remains selectable through its bounds or the layer list. Solid and gradient
borders add no triangles or draw calls.

```sh
bun run oru commands --json  # Discover commands and tool versions
bun run oru verify           # Check formatting, types, lint, tests and build
bun run oru browser guide    # Test with the managed or local Chrome session
```

[DevTools](docs/devtools.md) provides the same verification locally and in the
Orumai runner. Use `bun run oru format` to apply formatting. The standalone
`bun run check` covers both the app and Worker, `bun run test` isolates test
files, and `bun run build` checks types before building to `.cloudflare/output/`.

Use `bun run deploy` to build and publish GPUI at [gpui.app](https://gpui.app/). Run
`bun run deploy:check` to build and check the deployment without uploading it.
The Cloudflare CLI needs Node.js to load `cloudflare.config.ts` and Cloudflare
credentials for the configured account. The Worker uses the `BOARD_IMAGES`
binding for the private `pigment-board-images` R2 bucket. The local dev server
uses emulated R2 and Durable Object storage.
The deployment disables `workers.dev` and its preview URLs. The same Worker
redirects browser visits under `dpeek.com/pigment` to gpui.app, preserving
board IDs, access tokens and query strings. Existing API clients and open
editors can continue using the old HTTP and WebSocket endpoints.

With the dev server running, open `/test/gpu.html` to compare actual GPU transform,
paint, rounded-shape, and stroke calculations against the CPU references. This page reports failures when WebGPU is
unavailable and reads results back from the GPU; it does not emulate the shader.
It checks representative finite inputs, not universal equivalence. Shape comparisons
use explicit pixel widths; they do not test rasterizer derivatives or exact pixel coverage.
The same page also checks rendered gradient and shadow pixels, their local average
color, and consistency across frames.

Icons use **Slug direct rendering** by default, preparing paths in TypeScript and
evaluating coverage with WGSL in the final WebGPU render target. Open `/#icons`
for the catalogue. Compound icons combine coverage before applying tint and
opacity once, avoiding per-icon mask textures and their resolution cap, including
under rotation and shear. For comparison, `/?new&paths=canvas` selects Canvas2D masks,
`/?new&paths=slug` selects Slug masks, and `/?new&paths=slug-direct` explicitly selects the
default. Ordinary editor/UI text still uses browser layout and rasterization in
all three modes.

Open `/test/slug.html` for the three-way fixture deck, zoom/rotation/opacity controls,
magnified edges, shaped Inter glyphs, correctness checks and bounded CPU/GPU benchmarks.
GPU timings use optional asynchronous timestamp queries and explicitly report
unavailability; they sum render-pass execution, excluding transfers and presentation.
Its **Benchmark fixed-size strokes** button isolates 100 unique 72px strokes that
fit the caches. `bun run bench:slug-strokes` measures pure geometry preparation
separately, without GPU packing or rendering.
**Benchmark accordion motion** compares a fixed and a rotating chevron over the
same 100 or 1,000 static icons. It reports CPU submission and control-update
time, optional GPU pass timings, cache misses, and uploaded instance bytes.
Coverage and Slug geometry use byte-budget LRU caches (32 MiB and 16 MiB by
default), protecting the submitted frame's working set before evicting inactive
resources. Renderer statistics expose retained/accounted bytes, evictions and
transient work; the GPU checks include 1,000-path reuse and low-budget pressure.
Use `?dpr=1` or `?dpr=2` on that page to compare fixed backing scales. Its font
specimen uses `text-shaper` and bundled font bytes, without DOM text measurement.
The general GPU verification page also runs the Slug correctness checks at both
backing scales. See [the POC report](docs/slug-poc.md) for scope, measurements and
remaining work; [Slug attribution](docs/licenses/slug.txt) and the font's
[OFL license](public/fonts/Inter-OFL.txt) accompany the sources.

- `src/core/geometry.ts` — Points, rectangles, affine transforms and inverses, bounds, and intersections.
- `src/core/camera.ts` — Document/screen conversion, panning, and anchored zoom.
- `src/core/layout.ts` — Pure row/column measurement and arrangement into named rectangles.
- `src/core/snapping.ts` — Pure movement snapping and document-space alignment guides.
- `src/core/color.ts` — Color data, RGB/HSV conversion, premultiplication, and interpolation.
- `src/core/paint.ts` — Paint types, gradient projection, and CPU paint sampling.
- `src/core/shapes.ts` — Corner-radius clamping, signed distance, and edge coverage.
- `src/core/stroke.ts` — Inset stroke data, inner distance, coverage partition, and compositing.
- `src/scene.ts` — `Scene` and `RectNode` types.
- `src/example-scene.ts` — Editable example content.
- `src/liquid-glass-scene.ts` — Editable liquid-glass demo, opened with `?demo=glass`.
- `src/editor/geometry.ts` — Pure picking and gesture transforms.
- `src/editor/resize-snapping.ts` — Constraint-aware corner and edge resize snapping.
- `src/editor/selection.ts` — Combined selection bounds and transformed marquee intersections.
- `src/editor/arrangement.ts` — Pure alignment and equal-gap distribution.
- `src/editor/arrangement-panel.ts` — Contextual GPU arrangement controls and tooltips.
- `src/editor/arrangement-layout.ts` — Measured arrangement controls and hit regions.
- `src/editor/editor.ts` — Pointer/keyboard interactions, editable scene, and undo history.
- `src/editor/view.ts` — Editor overlays, UI composition, and input routing.
- `src/editor/layers-panel.ts` — GPU layer picker and scrolling.
- `src/editor/scene-tree.ts` — Hierarchy traversal, world transforms, framing, and subtree edits.
- `src/editor/layer-drop.ts` — Frame nesting and hierarchy-aware insertion targets.
- `src/editor/layers-layout.ts` — Panel layout, visible layer ranges, and row hit testing.
- `src/editor/panel-layout.ts` — Top-panel anchoring and shared heading/body layout.
- `src/editor/toolbar-layout.ts` — Measured action groups, shortcut labels, and toolbar hit testing.
- `src/editor/properties.ts` — Numeric parsing, limits, and geometry property updates.
- `src/editor/properties-inspector.ts` — Scrollable geometry and appearance controls.
- `src/editor/properties-layout.ts` — Declarative geometry and paint sections, panel bounds, and scroll extent.
- `src/editor/appearance.ts` — Paint mode memory, fill, stroke, and drop shadow updates.
- `src/editor/paint-controls.ts` — Fill, stroke, and drop shadow controls and their shared color picker.
- `src/ui/color-picker.ts` — GPU Solid/Linear paint editor with native keyboard semantics.
- `src/ui/color-picker-layout.ts` — Measured paint popup content, anchoring, and control bounds.
- `src/ui/select.ts` — Generic GPU select, keyboard navigation, scrolling, and combobox semantics.
- `src/ui/select-layout.ts` — Anchored select popup placement, visible rows, and hit testing.
- `src/ui/tooltip.ts` — App-wide tooltip timing, positioning, and drawing.
- `src/ui/numeric-field.ts` — GPU numeric fields and drafts, native text input, and label scrubbing.
- `src/ui/checkbox.ts` — Native checkbox input and shared rendering with an optional label on either side.
- `src/ui.ts` — Ordered UI drawing layers with optional clipping.
- `src/renderer.ts` — GPU resources, canvas sizing, and rendering.
- `src/rect.wgsl` — Padded rectangle quads, antialiased coverage, and paint sampling.
- `src/shaders/affine.wgsl` — Shared GPU implementation of the affine calculation.
- `src/shaders/paint.wgsl` — Shared GPU gradient projection and color interpolation.
- `src/shaders/glass.wgsl` — Backdrop refraction, softening, and glass edge lighting.
- `src/shaders/shapes.wgsl` — Shared GPU rounded-shape distance and coverage.
- `src/shaders/stroke.wgsl` — Shared GPU inset geometry, coverage, and compositing.
- `src/main.ts` — Startup, frame loop, and errors.
- `src/style.css` — Full-window canvas layout.
- `index.html` — Page entry point.

If WebGPU initialization fails, the page shows the error.
