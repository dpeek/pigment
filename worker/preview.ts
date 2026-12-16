import {
  SOCIAL_IMAGE_SIZE,
  SOCIAL_IMAGE_VERSION,
} from "../src/board/image-assets.ts";
import { ImageStorageError, readSocialImage } from "./image-storage.ts";
import { json } from "./json.ts";

type Preview = { revision: number; id: string; version?: number };

export class BoardPreviews {
  constructor(
    private readonly ctx: DurableObjectState,
    private readonly bucket: R2Bucket,
    private readonly revision: () => number,
  ) {}

  private key(id: string) {
    return this.ctx.id.toString() + "/previews/" + id;
  }

  private stored() {
    return this.ctx.storage.kv.get<Preview>("preview");
  }

  current() {
    const preview = this.stored();
    if (preview?.revision === this.revision()) return preview;
  }

  // Older previews remain readable until an editor copies the link again.
  private reusable() {
    const current = this.current();
    return current?.version === SOCIAL_IMAGE_VERSION ? current : undefined;
  }

  async update(request: Request, url: URL) {
    if (request.method === "GET")
      return json({ revision: this.reusable()?.revision ?? null });
    if (request.method !== "PUT")
      return json({ error: "Method not allowed." }, 405, { Allow: "GET, PUT" });
    const revision = this.revision();
    const conflict = () => json({ error: "Revision changed." }, 409);
    if (url.searchParams.get("revision") !== String(revision))
      return conflict();
    if (this.reusable()) return json({ revision });
    const id = crypto.randomUUID();
    try {
      const image = await readSocialImage(request);
      if (this.revision() !== revision) return conflict();
      if (this.reusable()) return json({ revision });
      await this.bucket.put(this.key(id), image.bytes, {
        httpMetadata: { contentType: image.type },
      });
    } catch (error) {
      if (error instanceof ImageStorageError)
        return json({ error: error.message }, error.status);
      throw error;
    }
    // An edit or another tab's upload can win while R2 is writing.
    const previous = this.stored();
    if (this.revision() !== revision || this.reusable()) {
      this.ctx.waitUntil(this.bucket.delete(this.key(id)));
      return this.revision() !== revision ? conflict() : json({ revision });
    }
    this.ctx.storage.kv.put("preview", {
      id,
      revision,
      version: SOCIAL_IMAGE_VERSION,
    });
    if (previous) this.ctx.waitUntil(this.bucket.delete(this.key(previous.id)));
    return json({ revision }, 201);
  }

  async image(request: Request, id: string) {
    if (request.method !== "GET" && request.method !== "HEAD")
      return json({ error: "Method not allowed." }, 405, {
        Allow: "GET, HEAD",
      });
    const missing = () => json({ error: "Preview not found." }, 404);
    if (this.stored()?.id !== id) return missing();
    const image = await this.bucket.get(this.key(id));
    if (!image) return missing();
    return new Response(request.method === "HEAD" ? null : image.body, {
      headers: {
        "Content-Type": "image/jpeg",
        "Content-Length": String(image.size),
        "Cache-Control": "public, max-age=86400",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    });
  }
}

function escape(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function socialTags({
  image,
  canonical,
  title = "GPUI artboard",
  description = "Open this shared artboard in GPUI.",
  fullSize = true,
}: {
  image: string;
  canonical?: string;
  title?: string;
  description?: string;
  fullSize?: boolean;
}) {
  const tags = {
    "og:type": "website",
    "og:site_name": "GPUI",
    "og:title": title,
    "og:description": description,
    ...(canonical && { "og:url": canonical }),
    "og:image": image,
    ...(fullSize && {
      "og:image:type": "image/jpeg",
      "og:image:width": String(SOCIAL_IMAGE_SIZE.width),
      "og:image:height": String(SOCIAL_IMAGE_SIZE.height),
    }),
    "og:image:alt": title,
    "twitter:card": "summary_large_image",
    "twitter:title": title,
    "twitter:description": description,
    "twitter:image": image,
  };
  return Object.entries(tags)
    .map(
      ([key, value]) =>
        `<meta ${key.startsWith("og:") ? "property" : "name"}="${key}" content="${escape(value)}">`,
    )
    .join("\n");
}
