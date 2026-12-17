import { basePath } from "../base-path.ts";

export const galleryApi = basePath + "/api/gallery";
export const galleryPath = basePath + "/gallery/";
export const reviewApi = basePath + "/api/review";
export const publicTag = "public";
export const galleryTags = ["me", "liked", publicTag] as const;
export const reservedTags = new Set<string>([...galleryTags, "others"]);
export const publicTagApi = basePath + "/api/tags/" + publicTag;
export type TagInfo = {
  name: typeof publicTag;
  owned: boolean;
  claimed: boolean;
  pending?: number;
};
// A single path segment covers generated UUIDs and existing gallery slugs.
export const galleryId = "[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?";
export const submissionLimits = { title: 100, description: 300 };

export type Submission = { title: string; description: string };
export type PreviewSize = { width: number; height: number };
export type Profile = { id: string; username: string };
export const systemProfile: Profile = { id: "gpui", username: "gpui" };
export const usernameHint =
  "Use 3–24 characters (a–z, 0–9, and single hyphens between words). Names are saved in lowercase.";

export function normalizeUsername(input: unknown) {
  if (typeof input !== "string") return;
  const name = input.trim();
  if (
    name.length < 3 ||
    name.length > 24 ||
    !/^[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*$/.test(name)
  )
    return;
  return name.toLowerCase();
}

export function isProfileId(tag: string) {
  return (
    tag === systemProfile.id ||
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
      tag,
    )
  );
}
export function isCreatorTag(tag: string) {
  return (
    isProfileId(tag) ||
    (!reservedTags.has(tag) && normalizeUsername(tag) === tag)
  );
}
export function profilePath(profile: Profile) {
  return basePath + "/?tags=" + encodeURIComponent(profile.username);
}
export type CommunityItem = Submission & { id: string; creator: Profile };
export type CommunityPage = {
  creators?: Profile[];
  pending?: number;
  items: (CommunityItem & { preview?: PreviewSize })[];
  next: number | null;
};
export type SubmissionState = "pending" | "published" | "rejected";
export type SubmissionStatus = {
  revision: number;
  submission:
    (CommunityItem & { state: SubmissionState; revision: number }) | null;
};

export function submissionFields(input: unknown): Submission | undefined {
  if (!input || typeof input !== "object") return;
  const { title, description = "" } = input as Partial<Submission>;
  if (
    typeof title !== "string" ||
    !title.trim() ||
    typeof description !== "string"
  )
    return;
  if (
    title.length > submissionLimits.title ||
    description.length > submissionLimits.description ||
    /\p{Cc}/u.test(title + description.replace(/[\n\r]/g, ""))
  )
    return;
  return {
    title: title.trim(),
    description: description.trim(),
  };
}

export type Creation = {
  id: string;
  publishedId?: string;
  title?: string;
  description?: string;
  revision: number;
  modified: number;
  liked: boolean;
  thumbnail?: number;
  preview?: PreviewSize;
};
export type Library = { boards: Creation[]; likes: string[] };
