import {
  isCreatorTag,
  type Profile,
  galleryId,
  galleryPath,
  publicTag,
  type CommunityPage,
  type PreviewSize,
} from "./community.ts";
import { boardName, browserStorage, type RecentBoard } from "./recents.ts";

export const galleryTags = ["me", "liked", publicTag] as const;
export type GalleryTag = string;

export function resolveTag(tag: GalleryTag, profileId?: string) {
  if (tag === "me" && profileId) return profileId;
  return tag === "others" ? publicTag : tag;
}

export function readGalleryTags(url: URL, profileId?: string) {
  const tags = url.searchParams
    .getAll("tags")
    .flatMap((value) => value.split(","))
    .map((tag) => resolveTag(tag, profileId));
  return [
    ...galleryTags.filter((tag) => tags.includes(tag)),
    ...new Set(tags.filter(isCreatorTag)),
  ];
}

export function toggleGalleryTag(
  url: URL,
  tag: GalleryTag,
  profileId?: string,
) {
  const next = new URL(url);
  const active = readGalleryTags(url, profileId);
  const target = resolveTag(tag, profileId);
  const selected = [...new Set([...galleryTags, ...active, target])].filter(
    (key) => active.includes(key) !== (key === target),
  );
  if (selected.length) next.searchParams.set("tags", selected.join(","));
  else next.searchParams.delete("tags");
  return next;
}

export type GalleryCard = {
  id: string;
  source: "board" | "gallery";
  title: string;
  creator?: Profile;
  description?: string;
  path: string;
  image?: string;
  preview: PreviewSize;
  liked: boolean;
};

const legacySize = { width: 448, height: 280 };

export function galleryCards(
  boards: RecentBoard[],
  published: CommunityPage["items"],
  tags: GalleryTag[],
  liked: (id: string) => boolean,
  identityId?: string,
  profileId?: string,
) {
  const cards: GalleryCard[] = [];
  for (const board of boards) {
    const mine = identityId && board.creatorId === identityId;
    if (
      tags.length &&
      !(board.creator && tags.includes(board.creator.id)) &&
      !(mine && tags.includes(profileId ?? "me")) &&
      !(tags.includes("liked") && board.liked)
    )
      continue;
    cards.push({
      source: "board",
      id: board.id,
      path: board.path,
      title: boardName(board),
      creator: board.creator,
      description: board.description,
      image: board.thumbnail,
      preview: board.preview ?? legacySize,
      liked: board.liked,
    });
  }
  const showPublic = !tags.length || tags.includes(publicTag);
  if (showPublic || tags.includes("liked") || tags.some(isCreatorTag)) {
    for (const item of published) {
      const heart = liked(item.id);
      if (
        !showPublic &&
        !(heart && tags.includes("liked")) &&
        !tags.includes(item.creator.id)
      )
        continue;
      const path = galleryPath + item.id;
      cards.push({
        source: "gallery",
        id: item.id,
        path,
        title: item.title,
        creator: item.creator,
        description: item.description,
        image: path + (item.preview ? "/preview?gallery=1" : "/preview"),
        preview: item.preview ?? legacySize,
        liked: heart,
      });
    }
  }
  return cards;
}

// Published snapshots have independent IDs and never store a private board link.
export const likePrefix = "gpui.like.v1.";
const validId = new RegExp("^" + galleryId + "$");
export function createPublicLikes(storage = browserStorage()) {
  const memory = new Map<string, boolean>();
  return {
    get persistent() {
      return !!storage;
    },
    ids() {
      if (storage) {
        try {
          const ids: string[] = [];
          for (let index = 0; index < storage.length; index++) {
            const key = storage.key(index);
            if (!key?.startsWith(likePrefix) || storage.getItem(key) !== "1")
              continue;
            const id = key.slice(likePrefix.length);
            if (validId.test(id)) ids.push(id);
          }
          return ids;
        } catch {
          storage = undefined;
        }
      }
      return [...memory.keys()].filter(
        (id) => memory.get(id) && validId.test(id),
      );
    },
    has(id: string) {
      try {
        if (storage) return storage.getItem(likePrefix + id) === "1";
      } catch {
        storage = undefined;
      }
      return memory.get(id) ?? false;
    },
    set(id: string, liked: boolean) {
      memory.set(id, liked);
      try {
        if (liked) storage?.setItem(likePrefix + id, "1");
        else storage?.removeItem(likePrefix + id);
      } catch {
        storage = undefined;
      }
    },
  };
}
