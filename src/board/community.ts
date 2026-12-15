import { basePath } from "../base-path.ts";

export const galleryApi = basePath + "/api/gallery";
export const galleryPath = basePath + "/gallery/";
export const reviewApi = basePath + "/api/review";
// A single path segment covers generated UUIDs and existing gallery slugs.
export const galleryId = "[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?";
export const submissionLimits = { title: 100, author: 64, description: 300 };

export type Submission = { title: string; author: string; description: string };
export type CommunityItem = Submission & { id: string };
export type CommunityPage = { items: CommunityItem[]; next: number | null };
export type SubmissionState = "pending" | "published" | "rejected";
export type SubmissionStatus = {
  revision: number;
  submission:
    (CommunityItem & { state: SubmissionState; revision: number }) | null;
};

export function submissionFields(input: unknown): Submission | undefined {
  if (!input || typeof input !== "object") return;
  const { title, author = "", description = "" } = input as Partial<Submission>;
  if (
    typeof title !== "string" ||
    !title.trim() ||
    typeof author !== "string" ||
    typeof description !== "string"
  )
    return;
  if (
    title.length > submissionLimits.title ||
    author.length > submissionLimits.author ||
    description.length > submissionLimits.description ||
    /\p{Cc}/u.test(title + author + description.replace(/[\n\r]/g, ""))
  )
    return;
  return {
    title: title.trim(),
    author: author.trim(),
    description: description.trim(),
  };
}
