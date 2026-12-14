export function agentGuide(
  path: string,
  access: "edit" | "view",
  schemaUrl: string,
): Response {
  // The board route matches the path as two UUIDs before it reaches this template.
  return new Response(
    `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Agent instructions · Pigment</title>
  <style>
    :root { color-scheme: light dark; }
    body { max-width: 42rem; margin: 3rem auto; padding: 0 1.25rem; font: 1rem/1.6 system-ui, sans-serif; }
    h1, h2 { line-height: 1.2; }
  </style>
</head>
<body>
  <main>
    <a href="${path}">Back to artboard</a>
    <h1>Artboard agent instructions</h1>
    <p>${access === "edit" ? "This link grants edit access to the artboard." : "This link grants read-only access to the artboard."}</p>
    <h2>Read the artboard</h2>
    <ol>
      <li>Open the <a href="${path}?format=json">layer outline and API links</a> to get the current revision, layer IDs, and available endpoints. An HTTP client can also GET the original artboard URL with <code>Accept: application/json</code>.</li>
      <li>Open the <a href="${path}?view=scene&amp;format=json">full scene</a> to inspect layer geometry, text, and appearance.</li>
      <li>For an image fill, GET <code>assetsUrl/{assetId}</code> using the asset ID from the scene and the assets URL from your outline.</li>
    </ol>${
      access === "edit"
        ? `
    <h2>Edit the artboard</h2>
    <ol>
      <li>Read the <a href="${schemaUrl}">edit batch schema</a> for supported layer types, fields, and example JSON. The operations are <code>create</code>, <code>set</code>, <code>move</code>, and <code>delete</code>.</li>
      <li>Use <code>x</code> and <code>y</code> to position a layer in its parent. A child at <code>(16, 16)</code> sits 16 pixels from its frame’s top-left on each axis. Setting the frame’s position moves its children with it.</li>
      <li>Send a POST to the outline's <code>operationsUrl</code> with <code>Content-Type: application/json</code> and a body containing a unique <code>requestId</code>, the revision you read as <code>baseRevision</code>, and an <code>operations</code> array. The batch applies atomically.</li>
      <li>Reuse the same request ID when retrying an identical batch. If the revision changed, reload the outline or scene and prepare a fresh batch.</li>
    </ol>
    <p>Set a stack frame's <code>layout.mainSize</code> to <code>hug</code> to derive its height for a column or its width for a row from its children, gaps, and padding. Use <code>fixed</code> to set the dimension explicitly. The login example hugs the height of its form fields.</p>
    <p>To insert a Select, create a component layer with <code>component: "select"</code>, <code>version: 1</code>, and <code>props</code> containing a label and options. Use a height of 32. Resize the Select through its <code>width</code> field. Set the layer’s <code>props</code> to replace its configuration. The batch schema includes a complete example.</p>
    <p>To insert a Checkbox, create a component layer with <code>component: "checkbox"</code>, <code>version: 1</code>, and <code>props</code> containing a label. Set <code>initialChecked</code> or <code>disabled</code> to true to change the default. Edit its width and use a height of 32 when creating it. The batch schema shows a form with both components.</p>
    <p>To insert a Text Input, create a component layer with <code>component: "text-input"</code>, <code>version: 1</code>, and <code>props</code> containing a label. Optional keys are <code>placeholder</code>, <code>mode</code> (<code>text</code>, <code>email</code>, or <code>password</code>), and <code>disabled</code>. The batch schema includes a login dialog with email and password fields. Text typed in preview stays in that playback session.</p>
    <p>For a visible label joined to its input, create <code>component: "field"</code>, <code>version: 1</code>, with <code>props.control</code> containing <code>{ "component": "text-input", "version": 1, "props": { "label": "Email", "mode": "email" } }</code>. Use height 56. Set <code>showLabel: false</code> in the Field props for a compact height of 36. When editing label visibility, replace <code>props</code> and the Field adjusts its own height. Move or resize the Field as one layer. See the login example.</p>
    <p>To insert a Button, create a component layer with <code>component: "button"</code>, <code>version: 1</code>, and <code>props</code> containing a label. Use a height of 36. Optional keys are <code>style</code> (<code>primary</code> by default or <code>secondary</code>) and <code>disabled</code>. The login example uses a primary Sign in button with press feedback in playback.</p>
    <h2>Use an image fill</h2>
    <ol>
      <li>POST the image file as the raw request body to <code>assetsUrl</code>. Set <code>Content-Type</code> to <code>image/png</code>, <code>image/jpeg</code>, or <code>image/webp</code>. Each file can be up to 8 MiB. The board can hold 64 MiB of distinct uploads.</li>
      <li>Read <code>assetId</code> from the JSON response, then create or update a rectangle or frame with <code>"fill": {"type": "image", "assetId": "…"}</code>. Uploading the file alone leaves the scene as it was.</li>
      <li>Set <code>fit</code> to <code>cover</code> or <code>contain</code>. The optional <code>position</code> uses an <code>x</code> and <code>y</code> between 0 and 1. The default is centered cover.</li>
    </ol>`
        : ""
    }
  </main>
</body>
</html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    },
  );
}
