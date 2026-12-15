import { basePath } from "../base-path.ts";

export const featuredBoards = [
  { slug: "last-light", name: "Last light", medium: "Linear gradient" },
  { slug: "blue-hour", name: "Blue hour", medium: "Radial gradient" },
  { slug: "phase-shift", name: "Phase shift", medium: "Angular gradient" },
  { slug: "event-horizon", name: "Event horizon", medium: "Diamond gradient" },
] as const;

export type FeaturedBoard = (typeof featuredBoards)[number];
export type GalleryItem = {
  slug: string;
  name: string;
  medium: string;
  description?: string;
};
export const galleryPath = `${basePath}/gallery/`;

export function featuredAt(path: string) {
  return featuredBoards.find(({ slug }) => path === galleryPath + slug);
}
