import ReconnectingWebSocket from "partysocket/ws";
import { createMergeableStore } from "tinybase/mergeable-store";
import { createWsSynchronizer } from "tinybase/synchronizers/synchronizer-ws-client";
import { basePath } from "../base-path.ts";
import {
  BOARD_SCHEMA_VERSION,
  applyBoardOperations,
  type BoardOperation,
} from "./document.ts";
import {
  galleryId,
  galleryPath,
  type CommunityItem,
  type Profile,
} from "./community.ts";
import { decodeBoardScene, type BoardScene } from "./scene.ts";
import { readBoardStore, type BoardSnapshot } from "./store.ts";
import type { Scene } from "../scene.ts";

type BoardResources = BoardSnapshot & {
  boardId?: string;
  assetsUrl: string;
  creatorId?: string;
  creator?: Profile;
};
export type EditableBoard = BoardResources & {
  access: "edit";
  syncUrl: string;
  operationsUrl: string;
  viewLinkUrl: string;
};
export type ViewBoard = BoardResources & { access: "view"; syncUrl: string };
export type Board = EditableBoard | ViewBoard;
export type GalleryView = BoardResources & {
  access: "view";
  community: CommunityItem;
};
type ConnectionState = "connecting" | "live" | "reconnecting";
type Batch = { requestId: string; operations: BoardOperation[] };

function decodeSnapshot({
  scene,
  revision,
}: {
  scene: BoardScene;
  revision: number;
}): BoardSnapshot {
  return { scene: decodeBoardScene(scene), revision };
}

async function boardRequest(
  url: string,
  init?: RequestInit,
): Promise<Response> {
  const response = await fetch(url, {
    cache: "no-store",
    ...init,
    headers: { Accept: "application/json", ...init?.headers },
  });
  if (!response.ok)
    throw new Error(
      response.status === 404
        ? "This artboard link is invalid."
        : `Could not open the artboard (HTTP ${response.status}).`,
    );
  return response;
}

export function rootPage() {
  if (location.pathname !== `${basePath}/`) return;
  const params = new URLSearchParams(location.search);
  if (params.has("review")) return "review";
  if (location.hash || params.has("demo")) return;
  return params.has("new") ? "new" : "home";
}

export async function openBoard(): Promise<Board | GalleryView | undefined> {
  if (rootPage() === "new") {
    const params = new URLSearchParams(location.search);
    params.delete("new");
    const creation = await boardRequest(`${basePath}/api/boards`, {
      method: "POST",
    });
    const { url } = await creation.json();
    history.replaceState(null, "", params.size ? `${url}?${params}` : url);
  }
  if (location.pathname.startsWith(galleryPath)) {
    const id = location.pathname.slice(galleryPath.length);
    if (!new RegExp("^" + galleryId + "$").test(id))
      throw new Error("This gallery entry is unavailable.");
    const snapshot = await (
      await boardRequest(location.pathname + "?view=scene")
    ).json();
    if (snapshot.community?.id !== id)
      throw new Error("This gallery entry is unavailable.");
    return {
      access: "view",
      community: snapshot.community,
      assetsUrl: location.pathname + "/assets",
      ...decodeSnapshot(snapshot),
    };
  }
  if (!location.pathname.startsWith(`${basePath}/b/`)) return;
  const board = await (
    await boardRequest(location.pathname + "?view=scene")
  ).json();
  const { access, syncUrl, operationsUrl, viewLinkUrl, assetsUrl } = board;
  if (board.boardUrl && board.boardUrl !== location.pathname) {
    const path = new URL(sameOriginUrl(board.boardUrl)).pathname;
    history.replaceState(
      history.state,
      "",
      path + location.search + location.hash,
    );
  }
  if (
    typeof assetsUrl !== "string" ||
    !assetsUrl ||
    new URL(assetsUrl, location.origin).origin !== location.origin
  ) {
    throw new Error("The artboard returned an invalid image endpoint.");
  }
  const attribution = {
    ...(typeof board.boardId === "string" && { boardId: board.boardId }),
    ...(typeof board.creatorId === "string" && { creatorId: board.creatorId }),
    ...(board.creator && { creator: board.creator as Profile }),
  };
  if (access === "view")
    return {
      access,
      ...attribution,
      ...decodeSnapshot(board),
      assetsUrl,
      syncUrl,
    };
  if (
    access === "edit" &&
    typeof operationsUrl === "string" &&
    typeof viewLinkUrl === "string"
  ) {
    return {
      access,
      ...attribution,
      ...decodeSnapshot(board),
      assetsUrl,
      syncUrl,
      operationsUrl,
      viewLinkUrl,
    };
  }
  throw new Error("The artboard returned an unknown access mode.");
}

function sameOriginUrl(value: unknown): string {
  if (typeof value !== "string" || !value)
    throw new Error("The artboard returned an invalid link.");
  const url = new URL(value, location.origin);
  if (url.origin !== location.origin)
    throw new Error("The artboard link belongs to a different site.");
  return url.href;
}

export async function duplicateBoard(path: string, signal?: AbortSignal) {
  const response = await boardRequest(sameOriginUrl(path + "/duplicate"), {
    method: "POST",
    signal,
  });
  const { url, boardId } = await response.json();
  return { path: new URL(sameOriginUrl(url)).pathname, boardId };
}

export async function requestViewLink(
  board: EditableBoard,
  signal?: AbortSignal,
): Promise<string> {
  const response = await boardRequest(sameOriginUrl(board.viewLinkUrl), {
    method: "POST",
    signal,
  });
  return sameOriginUrl((await response.json()).url);
}

/** Only the Durable Object writes to the synchronized store. Pull missed changes each time the socket reopens. */
function subscribe(
  syncUrl: string,
  receive: (snapshot: BoardSnapshot) => void,
  connection: (state: ConnectionState) => void,
  signal: AbortSignal,
): void {
  if (signal.aborted) return;
  const store = createMergeableStore();
  const socketUrl = new URL(syncUrl, location.origin);
  socketUrl.protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const socket = new ReconnectingWebSocket(socketUrl.href);
  let synchronizer: ReturnType<typeof createWsSynchronizer> | undefined;
  let generation = 0;
  socket.addEventListener("open", async () => {
    const opening = ++generation;
    try {
      // PartySocket implements the WebSocket transport with a narrower onerror event type.
      synchronizer ??= createWsSynchronizer(store, socket as WebSocket).catch(
        (error) => {
          synchronizer = undefined;
          throw error;
        },
      );
      const sync = await synchronizer;
      if (signal.aborted || opening !== generation) return;
      await sync.startAutoLoad();
      if (!signal.aborted && opening === generation) {
        if (store.hasValue("revision")) connection("live");
        else socket.reconnect();
      }
    } catch {
      if (!signal.aborted && opening === generation) socket.reconnect();
    }
  });
  socket.addEventListener("close", () => {
    generation++;
    if (!signal.aborted) connection("reconnecting");
  });
  const listener = store.addDidFinishTransactionListener(() => {
    const snapshot = readBoardStore(store);
    if (snapshot && !signal.aborted) receive(snapshot);
  });
  signal.addEventListener(
    "abort",
    () => {
      socket.close();
      void synchronizer?.then((sync) => sync.destroy()).catch(() => {});
      store.delListener(listener);
    },
    { once: true },
  );
  connection("connecting");
}

/** A view capability has no HTTP mutation endpoint or per-tab edit queue. */
export function subscribeBoardView(
  board: ViewBoard,
  publish: (scene: Scene) => void,
  status: (message: string) => void,
  signal: AbortSignal,
): void {
  let revision = board.revision;
  const labels = {
    connecting: "Connecting…",
    live: "Live",
    reconnecting: "Reconnecting…",
  };
  subscribe(
    board.syncUrl,
    (snapshot) => {
      if (snapshot.revision <= revision) return;
      revision = snapshot.revision;
      publish(snapshot.scene);
    },
    (state) => status(labels[state]),
    signal,
  );
}

function pendingKey(boardId: string) {
  return `pigment.pending.v${BOARD_SCHEMA_VERSION}.${boardId}`;
}

// Home is a separate page, but this tab may still have edits to replay.
export function hasQueuedEdits(boardId: string) {
  try {
    return !!sessionStorage.getItem(pendingKey(boardId));
  } catch {
    return false;
  }
}

/** HTTP edits are ordered per tab. A dropped response is retried with the same receipt ID. */
export function connectBoard(
  board: EditableBoard,
  publish: (scene: Scene) => void,
  status: (message: string) => void,
  signal: AbortSignal,
) {
  if (board.access !== "edit")
    throw new Error("An edit link is required to change this artboard.");
  let confirmed: BoardSnapshot = board;
  const boardId =
    board.boardId ??
    location.pathname.slice(`${basePath}/b/`.length).split("/")[0];
  const storageKey = pendingKey(boardId);
  let pending: Batch[] = [];
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? "[]");
    if (Array.isArray(saved)) pending = saved;
  } catch {
    /* Storage can be unavailable. */
  }
  let sending: Promise<void> | undefined;
  let connection: ConnectionState = "connecting";
  let rejection = "";
  let retry: number | undefined;
  let retryDelay = 500;

  function saveQueue(): void {
    try {
      if (pending.length)
        sessionStorage.setItem(storageKey, JSON.stringify(pending));
      else sessionStorage.removeItem(storageKey);
    } catch {
      /* In-memory retries still work if the browser's storage is full. */
    }
  }
  function updateStatus(): void {
    const connectionStatus = {
      live: "Saved",
      connecting: "Connecting…",
      reconnecting: "Reconnecting…",
    }[connection];
    const writeStatus = retry === undefined ? "Saving…" : "Waiting to save…";
    status(rejection || (pending.length ? writeStatus : connectionStatus));
  }
  function receive(next: BoardSnapshot): void {
    if (next.revision <= confirmed.revision) return;
    confirmed = next;
    if (!pending.length) publish(confirmed.scene);
  }
  function flush() {
    if (sending || signal.aborted || !pending.length) return;
    sending = sendPending().finally(() => {
      sending = undefined;
      if (!signal.aborted) updateStatus();
    });
  }
  async function sendPending(): Promise<void> {
    window.clearTimeout(retry);
    retry = undefined;
    updateStatus();
    try {
      while (pending.length && !signal.aborted) {
        const response = await fetch(board.operationsUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(pending[0]),
          signal,
        });
        if (response.ok) {
          receive(decodeSnapshot(await response.json()));
        } else {
          if (
            response.status >= 500 ||
            response.status === 429 ||
            response.status === 408
          )
            throw new Error("Retry");
          const result = await response.json();
          rejection = `Edit wasn’t saved. ${result.error || "The layer changed."}`;
          // An edit can be rejected when someone removes its target while a gesture is in progress.
          receive(
            decodeSnapshot(
              await (
                await boardRequest(location.pathname + "?view=scene", {
                  signal,
                })
              ).json(),
            ),
          );
        }
        pending.shift();
        saveQueue();
        retryDelay = 500;
      }
      if (!signal.aborted) publish(confirmed.scene);
    } catch {
      if (!signal.aborted) {
        retry = window.setTimeout(() => void flush(), retryDelay);
        retryDelay = Math.min(retryDelay * 2, 10000);
      }
    }
  }

  // Recreate the tab's optimistic view when it reloads before the server acknowledgement arrives.
  if (pending.length) {
    let local = board.scene;
    for (const batch of pending) {
      try {
        local = applyBoardOperations(local, batch.operations);
      } catch {
        /* May already have a durable receipt. */
      }
    }
    publish(local);
    void flush();
  }
  subscribe(
    board.syncUrl,
    receive,
    (state) => {
      connection = state;
      updateStatus();
    },
    signal,
  );
  window.addEventListener("online", () => void flush(), { signal });
  signal.addEventListener("abort", () => window.clearTimeout(retry), {
    once: true,
  });
  return {
    // A field blur can start a save during the click that opens submission.
    get saving() {
      return sending;
    },
    get savedSnapshot() {
      return pending.length ? undefined : confirmed;
    },
    commit(operations: BoardOperation[]) {
      if (!operations.length) return;
      rejection = "";
      pending.push({ requestId: crypto.randomUUID(), operations });
      saveQueue();
      void flush();
    },
  };
}
