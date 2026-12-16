import {
  BOARD_IMAGE_TYPES,
  GALLERY_MAX_EDGE,
  MAX_PREVIEW_BYTES,
  SOCIAL_IMAGE_SIZE,
  MAX_BOARD_IMAGE_BYTES,
  MAX_BOARD_IMAGE_STORAGE_BYTES,
} from "../src/board/image-assets.ts";

type ImageType = (typeof BOARD_IMAGE_TYPES)[number];
type PendingImage = { id: string; size: number; type: ImageType };

export class ImageStorageError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function readImage(
  request: Request,
  limit = MAX_BOARD_IMAGE_BYTES,
): Promise<Uint8Array<ArrayBuffer>> {
  const tooLarge = () =>
    new ImageStorageError(
      413,
      limit === MAX_BOARD_IMAGE_BYTES
        ? "Image exceeds 8 MiB."
        : "Preview exceeds the size limit.",
    );
  if (Number(request.headers.get("Content-Length")) > limit) throw tooLarge();
  if (!request.body)
    throw new ImageStorageError(415, "Choose a PNG, JPEG, or WebP image.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      void reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

// Check the image container before serving untrusted uploads with a fixed raster MIME type.
function imageType(bytes: Uint8Array): ImageType | undefined {
  const length = bytes.byteLength;
  const view = new DataView(bytes.buffer, bytes.byteOffset, length);
  if (
    length >= 57 &&
    view.getUint32(0) === 0x89504e47 &&
    view.getUint32(4) === 0x0d0a1a0a &&
    view.getUint32(8) === 13 &&
    view.getUint32(12) === 0x49484452 /* IHDR */ &&
    view.getUint32(16) > 0 &&
    view.getUint32(20) > 0 &&
    view.getUint32(length - 12) === 0 &&
    view.getUint32(length - 8) === 0x49454e44 /* IEND */
  )
    return "image/png";
  if (
    length >= 12 &&
    view.getUint16(0) === 0xffd8 &&
    bytes[2] === 0xff &&
    view.getUint16(length - 2) === 0xffd9
  )
    return "image/jpeg";
  if (
    length >= 26 &&
    view.getUint32(0) === 0x52494646 /* RIFF */ &&
    view.getUint32(4, true) === length - 8 &&
    view.getUint32(8) === 0x57454250 /* WEBP */ &&
    view.getUint32(16, true) <= length - 20
  ) {
    const chunk = view.getUint32(12);
    if (
      chunk === 0x56503820 /* VP8  */ ||
      chunk === 0x5650384c /* VP8L */ ||
      chunk === 0x56503858 /* VP8X */
    )
      return "image/webp";
  }
}

/** R2 stores immutable bytes. This board's SQLite registry decides which images its links can read or reference. */
export class BoardImageStorage {
  private uploads = Promise.resolve();
  private readonly knownImages = new Set<string>();

  constructor(
    private readonly storage: DurableObjectStorage,
    private readonly bucket: R2Bucket,
    private readonly boardKey: string,
  ) {}

  has(id: string): boolean {
    // Repeated edits can validate the same immutable fill without another SQLite read.
    if (this.knownImages.has(id)) return true;
    if (this.storage.kv.get("image:" + id) === undefined) return false;
    this.knownImages.add(id);
    return true;
  }

  /** The source is a committed scene, so its immutable assets already passed upload validation. */
  async prepareCopy(sourceKey: string, ids: Set<string>) {
    const { types, used } = await copyImages(
      this.bucket,
      sourceKey,
      this.boardKey,
      ids,
    );
    // Publish the registry and quota inside the same transaction as the new scene.
    return () => {
      for (const [id, type] of types) this.storage.kv.put("image:" + id, type);
      this.storage.kv.put("imageBytes", used);
    };
  }

  /** Only used before a new board's edit link has been issued. */
  async discardCopy(ids: Set<string>): Promise<void> {
    await discardImages(this.bucket, this.boardKey, ids);
  }

  upload(request: Request): Promise<string> {
    // Serialize only uploads. While a body streams or R2 writes, document edits and downloads can continue.
    const result = this.uploads.then(() => this.store(request));
    this.uploads = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  private finish(image: PendingImage): void {
    this.storage.transactionSync(() => {
      this.storage.kv.put("image:" + image.id, image.type);
      this.storage.kv.put(
        "imageBytes",
        (this.storage.kv.get<number>("imageBytes") ?? 0) + image.size,
      );
      this.storage.kv.delete("pendingImage");
    });
  }

  private async store(request: Request): Promise<string> {
    const declared = request.headers
      .get("Content-Type")
      ?.split(";")[0]
      .trim()
      .toLowerCase();
    if (!BOARD_IMAGE_TYPES.some((type) => type === declared))
      throw new ImageStorageError(415, "Choose a PNG, JPEG, or WebP image.");
    const bytes = await readImage(request);
    const type = imageType(bytes);
    if (!type || type !== declared)
      throw new ImageStorageError(
        415,
        "The file must match its PNG, JPEG, or WebP content type.",
      );
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const id = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    if (this.has(id)) return id;

    // A restart or interrupted PUT may have left either the intent alone, or both intent and bytes.
    // Resolve it before admitting another upload. Both the registry entry and the charge commit together.
    const pending = this.storage.kv.get<PendingImage>("pendingImage");
    if (pending) {
      if (await this.bucket.head(this.boardKey + "/" + pending.id)) {
        this.finish(pending);
        if (pending.id === id) return id;
      } else this.storage.kv.delete("pendingImage");
    }
    const used = this.storage.kv.get<number>("imageBytes") ?? 0;
    if (used + bytes.byteLength > MAX_BOARD_IMAGE_STORAGE_BYTES) {
      throw new ImageStorageError(413, "64 MiB artboard image limit reached.");
    }
    const image = { id, size: bytes.byteLength, type };
    this.storage.kv.put("pendingImage", image);
    await this.bucket.put(this.boardKey + "/" + id, bytes, {
      httpMetadata: { contentType: type },
    });
    this.finish(image);
    return id;
  }

  async get(id: string): Promise<Response> {
    const type = this.storage.kv.get<ImageType>("image:" + id);
    if (!type) throw new ImageStorageError(404, "Image not found.");
    return serveImage(this.bucket, this.boardKey, id, type);
  }
}

function previewImage(bytes: Uint8Array<ArrayBuffer>) {
  if (bytes.length > MAX_PREVIEW_BYTES)
    throw new ImageStorageError(413, "Preview exceeds 512 KiB.");
  const type = imageType(bytes);
  if (!type) throw new ImageStorageError(415, "Invalid preview.");
  return { type, bytes };
}

// Read dimensions from the encoded JPEG, never from client-supplied layout metadata.
function jpegPreview(bytes: Uint8Array<ArrayBuffer>) {
  const image = previewImage(bytes);
  if (image.type === "image/jpeg") {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    for (let offset = 2; offset + 9 < bytes.length && bytes[offset] === 0xff;) {
      const marker = bytes[offset + 1];
      const size = view.getUint16(offset + 2);
      if (size < 2 || offset + size + 2 > bytes.length || marker === 0xda)
        break;
      if (marker === 0xc0 || marker === 0xc2) {
        const height = view.getUint16(offset + 5);
        const width = view.getUint16(offset + 7);
        if (size >= 11 && width && height)
          return { image, size: { width, height } };
        break;
      }
      offset += 2 + size;
    }
  }
  throw new ImageStorageError(415, "Invalid JPEG preview.");
}

function socialImage(bytes: Uint8Array<ArrayBuffer>) {
  const { image, size } = jpegPreview(bytes);
  if (
    size.width !== SOCIAL_IMAGE_SIZE.width ||
    size.height !== SOCIAL_IMAGE_SIZE.height
  )
    throw new ImageStorageError(415, "Expected a 1200 × 630 JPEG preview.");
  return image;
}

function galleryImage(bytes: Uint8Array<ArrayBuffer>) {
  const { image, size } = jpegPreview(bytes);
  if (Math.max(size.width, size.height) > GALLERY_MAX_EDGE)
    throw new ImageStorageError(
      415,
      "Gallery preview dimensions are too large.",
    );
  return { thumbnail: image, size };
}

export async function readGalleryImage(request: Request) {
  return galleryImage(await readImage(request, MAX_PREVIEW_BYTES));
}

export async function readThumbnail(request: Request) {
  return previewImage(await readImage(request, MAX_PREVIEW_BYTES));
}

export async function readSocialImage(request: Request) {
  return socialImage(await readImage(request, MAX_PREVIEW_BYTES));
}

export async function readPublication(request: Request): Promise<{
  thumbnail: PreviewImage;
  size?: { width: number; height: number };
  social?: PreviewImage;
}> {
  const type = request.headers.get("Content-Type") ?? "";
  if (!type.startsWith("multipart/form-data"))
    return {
      thumbnail: previewImage(await readImage(request, MAX_PREVIEW_BYTES)),
    };
  const body = await readImage(request, 2 * MAX_PREVIEW_BYTES + 4096);
  const form = await new Response(body, { headers: { "Content-Type": type } })
    .formData()
    .catch(() => undefined);
  const thumbnail = form?.get("thumbnail");
  const social = form?.get("social");
  const gallery = form?.get("gallery");
  if (gallery && typeof gallery !== "string") {
    if (typeof social === "string")
      throw new ImageStorageError(415, "Invalid social preview.");
    return {
      ...galleryImage(new Uint8Array(await gallery.arrayBuffer())),
      social: social
        ? socialImage(new Uint8Array(await social.arrayBuffer()))
        : undefined,
    };
  }
  if (
    !thumbnail ||
    typeof thumbnail === "string" ||
    !social ||
    typeof social === "string"
  )
    throw new ImageStorageError(415, "Expected two previews.");
  return {
    thumbnail: previewImage(new Uint8Array(await thumbnail.arrayBuffer())),
    social: socialImage(new Uint8Array(await social.arrayBuffer())),
  };
}
export type PreviewImage = ReturnType<typeof previewImage>;

export async function copyImages(
  bucket: R2Bucket,
  sourceKey: string,
  boardKey: string,
  ids: Set<string>,
) {
  const types = new Map<string, ImageType>();
  let used = 0;
  for (const id of ids) {
    const object = await bucket.get(sourceKey + "/" + id);
    const type = BOARD_IMAGE_TYPES.find(
      (value) => value === object?.httpMetadata?.contentType,
    );
    if (!object || !type) throw new Error("Missing source image.");
    used += object.size;
    if (used > MAX_BOARD_IMAGE_STORAGE_BYTES)
      throw new Error("Artboard image limit exceeded.");
    await bucket.put(boardKey + "/" + id, object.body, {
      httpMetadata: { contentType: type },
    });
    types.set(id, type);
  }
  return { types, used };
}

export async function discardImages(
  bucket: R2Bucket,
  boardKey: string,
  ids: Set<string>,
) {
  const keys = Array.from(ids, (id) => boardKey + "/" + id);
  for (let i = 0; i < keys.length; i += 1000)
    await bucket.delete(keys.slice(i, i + 1000));
}

export async function serveImage(
  bucket: R2Bucket,
  boardKey: string,
  id: string,
  type?: ImageType,
): Promise<Response> {
  const object = await bucket.get(boardKey + "/" + id);
  if (!object)
    throw new ImageStorageError(
      503,
      "Image storage is temporarily unavailable.",
    );
  const contentType =
    type ??
    BOARD_IMAGE_TYPES.find(
      (value) => value === object.httpMetadata?.contentType,
    );
  if (!contentType) throw new ImageStorageError(503, "Image type unavailable.");
  return new Response(object.body, {
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(object.size),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=31536000, immutable",
      "Referrer-Policy": "no-referrer",
    },
  });
}
