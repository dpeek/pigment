import {
  isCreatorTag,
  type Profile,
  galleryId,
  galleryPath,
  galleryTags,
  publicTag,
  type CommunityPage,
  type PreviewSize,
} from "./community.ts";
import { boardName, browserStorage, type RecentBoard } from "./recents.ts";

export type GalleryTag = string;
type Profiles = ReadonlyMap<string, Profile>;

export function resolveTag(tag: GalleryTag, profileId?: string) {
  if (tag === "me" && profileId) return profileId;
  return tag === "others" ? publicTag : tag;
}

// Resolve current names to stable IDs. The gallery request looks
// up unfamiliar names together with their first page of artwork.
export function readGalleryTags(
  url: URL,
  profileId?: string,
  profiles?: Profiles,
) {
  const tags = url.searchParams
    .getAll("tags")
    .flatMap((value) => value.split(","))
    .map((tag) => resolveTag(tag.toLowerCase(), profileId))
    .map((tag) => profiles?.get(tag)?.id ?? tag);
  return [
    ...galleryTags.filter((tag) => tags.includes(tag)),
    ...new Set(tags.filter(isCreatorTag)),
  ];
}

export function galleryTagUrl(
  url: URL,
  selected: string[],
  profiles?: Profiles,
) {
  const next = new URL(url);
  next.searchParams.delete("tags");
  if (selected.length) {
    const tags = selected.map((tag) =>
      encodeURIComponent(profiles?.get(tag)?.username ?? tag),
    );
    next.search += (next.search ? "&" : "?") + "tags=" + tags.join(",");
  }
  return next;
}

export function toggleGalleryTag(
  url: URL,
  tag: GalleryTag,
  profileId?: string,
  profiles?: Profiles,
) {
  const active = readGalleryTags(url, profileId, profiles);
  const target = profiles?.get(tag)?.id ?? resolveTag(tag, profileId);
  const selected = [...new Set([...galleryTags, ...active, target])].filter(
    (key) => active.includes(key) !== (key === target),
  );
  return galleryTagUrl(url, selected, profiles);
}

export type GalleryCard = {
  id: string;
  source: "board" | "gallery";
  title: string;
  creator?: Profile;
  description?: string;
  path: string;
  publishedPath?: string;
  image?: string;
  preview?: PreviewSize;
  liked: boolean;
  owned?: boolean;
};

export function galleryCards(
  boards: RecentBoard[],
  published: CommunityPage["items"],
  tags: GalleryTag[],
  liked: (id: string) => boolean,
  identityId?: string,
  profileId?: string,
) {
  const cards: GalleryCard[] = [];
  const represented = new Set<string>();
  for (const board of boards) {
    const mine = identityId && board.creatorId === identityId;
    if (
      tags.length &&
      !(board.creator && tags.includes(board.creator.id)) &&
      !(mine && tags.includes(profileId ?? "me")) &&
      !(tags.includes("liked") && board.liked)
    )
      continue;
    // Only fold a snapshot into an editable tile that passed the filters.
    const publication = mine && board.access === "edit" && board.publishedId;
    if (publication) represented.add(publication);
    const publishedPath = publication ? galleryPath + publication : undefined;
    cards.push({
      source: "board",
      owned: !!mine,
      id: board.id,
      path: board.path,
      publishedPath,
      title: boardName(board),
      creator: board.creator,
      description: board.description,
      image: board.thumbnail ?? (publishedPath && publishedPath + "/preview"),
      preview: board.preview,
      liked: board.liked,
    });
  }
  const showPublic = !tags.length || tags.includes(publicTag);
  if (showPublic || tags.includes("liked") || tags.some(isCreatorTag)) {
    for (const item of published) {
      if (represented.has(item.id)) continue;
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
        preview: item.preview,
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
