import type { Color } from "./core/color.ts";
import { samplePaint } from "./core/paint.ts";
import type { LinearGradientPaint, SolidPaint } from "./core/paint.ts";
import type { IconId } from "./icons/index.ts";
import {
  localizeGeometry,
  type FrameLayout,
  type FrameNode,
  type IconNode,
  type Scene,
  type SceneNode,
  type TextNode,
} from "./scene.ts";
import { reflowScene } from "./frame-layout.ts";

export const AFTERGLOW_COVER_ID = "afterglow-cover";
const width = 336;
const height = 672;

const color = (hex: number, a = 1): Color => ({
  r: ((hex >> 16) & 255) / 255,
  g: ((hex >> 8) & 255) / 255,
  b: (hex & 255) / 255,
  a,
});
const solid = (hex: number): SolidPaint => ({
  type: "solid",
  color: color(hex),
});
const gradient = (
  from: number,
  to: number,
  width: number,
  height: number,
): LinearGradientPaint => ({
  type: "linear-gradient",
  start: { x: 0, y: 0 },
  end: { x: width, y: height },
  colors: [color(from), color(to)],
});
const text = (
  id: string,
  name: string,
  value: string,
  fontSize: number,
  hex: number,
  fontWeight = 400,
): TextNode => ({
  type: "text",
  id,
  name,
  text: value,
  x: 0,
  y: 0,
  width: 1,
  height: 1,
  fontSize,
  fontWeight,
  sizing: "auto-width",
  fill: solid(hex),
});
const icon = (
  id: string,
  name: string,
  iconId: IconId,
  size: number,
  hex: number,
): IconNode => ({
  type: "icon",
  id,
  name,
  iconId,
  x: 0,
  y: 0,
  width: size,
  height: size,
  fill: solid(hex),
});

type FrameStyle = Pick<
  FrameNode,
  "fill" | "cornerRadius" | "dropShadow" | "clipContent" | "layoutFill"
>;
const stack = (
  id: string,
  name: string,
  width: number,
  height: number,
  layout: FrameLayout,
  children: SceneNode[],
  style?: FrameStyle,
): FrameNode =>
  localizeGeometry({
    type: "frame" as const,
    id,
    name,
    x: 0,
    y: 0,
    width,
    height,
    layout,
    children,
    ...style,
  });
const spacer = (id: string, name: string): FrameNode =>
  localizeGeometry({
    type: "frame" as const,
    id,
    name,
    x: 0,
    y: 0,
    width: 1,
    height: 1,
    children: [],
    layoutFill: true,
  });
const centered = (
  id: string,
  name: string,
  height: number,
  child: SceneNode,
): FrameNode =>
  stack(id, name, width, height, { direction: "column", align: "center" }, [
    child,
  ]);

const paper = 0xf9f6ec;
const artist = "pigment";
const coverFill = { type: "image", assetId: AFTERGLOW_COVER_ID } as const;
const coverHeight = width;
const pageFill = gradient(0x101314, 0x212326, 0, height);
const tracklistColor = samplePaint(pageFill, { x: 0, y: coverHeight });
const glassToolbarHeight = 32;
const bottomBarInset = 10;

function glassStyle(frost: number, tint = 0xe9edf0): FrameStyle {
  return {
    fill: {
      type: "liquid-glass",
      color: color(tint),
      lens: {
        depth: 0.45,
        bend: 1.6,
        dispersion: 0.2,
        zoom: 1.02,
        frost,
        rim: 0.45,
      },
    },
    cornerRadius: glassToolbarHeight / 2,
    dropShadow: {
      offsetX: 0,
      offsetY: 3,
      blur: 8,
      color: color(0x04090c, 0.32),
    },
  };
}

const coverControls = stack(
  "cover-controls",
  "Cover controls",
  width,
  glassToolbarHeight,
  { direction: "row", align: "center", paddingX: 12 },
  [
    stack(
      "album-back",
      "Back button",
      glassToolbarHeight,
      glassToolbarHeight,
      { direction: "row", align: "center", paddingX: 5 },
      [icon("cover-back-icon", "Back", "back", 22, paper)],
      glassStyle(2),
    ),
    spacer("cover-controls-space", "Space between cover controls"),
    stack(
      "album-actions",
      "Album actions",
      70,
      glassToolbarHeight,
      { direction: "row", align: "center", gap: 15, paddingX: 10 },
      [
        icon("cover-share-icon", "Share album", "share", 18, paper),
        icon("cover-more-icon", "More options", "more", 18, paper),
      ],
      glassStyle(2),
    ),
  ],
);

const play = stack(
  "album-play",
  "Play album",
  96,
  32,
  { direction: "row", align: "center", gap: 6, paddingX: 22 },
  [
    icon("album-play-icon", "Play", "play", 16, 0x121614),
    text("album-play-label", "Play label", "Play", 14, 0x121614, 600),
  ],
  { fill: solid(0xffffff), cornerRadius: 16 },
);
const heroRows = [
  centered(
    "album-title-row",
    "Title row",
    34,
    text("album-title", "Album title", "Afterglow", 28, paper, 600),
  ),
  centered(
    "album-artist-row",
    "Artist row",
    29,
    text("album-artist", "Album artist", artist, 13, paper),
  ),
  centered(
    "album-details-row",
    "Details row",
    22,
    text(
      "album-meta",
      "Album details",
      "Dance · 2026 · Dolby Atmos · Hi-Res Lossless",
      9.5,
      0xd5d7d1,
    ),
  ),
  centered("album-play-row", "Play row", play.height, play),
];
const hero = stack(
  "album-hero",
  "Title and playback action",
  width,
  heroRows.reduce((sum, row) => sum + row.height, 0),
  { direction: "column", align: "stretch" },
  heroRows,
);

const shade: LinearGradientPaint = {
  type: "linear-gradient",
  start: { x: 0, y: coverHeight * 0.45 },
  end: { x: 0, y: coverHeight },
  colors: [{ ...tracklistColor, a: 0 }, tracklistColor],
};
const artwork = stack(
  "album-artwork",
  "Album artwork",
  width,
  coverHeight,
  { direction: "column", align: "stretch" },
  [
    stack(
      "album-shade",
      "Fade into tracklist",
      width,
      coverHeight,
      { direction: "column", align: "stretch", paddingY: 12 },
      [coverControls, spacer("cover-hero-space", "Space above title"), hero],
      { fill: shade, layoutFill: true },
    ),
  ],
  { fill: coverFill },
);

const description = stack(
  "album-note",
  "Album note",
  width,
  48,
  { direction: "column", paddingX: 26, paddingY: 12 },
  [
    text(
      "album-description",
      "Album description",
      "Warm synths and bass for the last train home.\nThe drum machine misses its stop.",
      12,
      0xcad0ca,
    ),
  ],
  { clipContent: true },
);

const tracks = [
  { title: "Soft focus", duration: "3:42" },
  { title: "Glasshouse", duration: "4:18" },
  { title: "Slow motion", duration: "3:56" },
  { title: "Afterimage", duration: "5:09" },
  { title: "Side light", duration: "3:28" },
  { title: "Night bloom", duration: "4:36" },
  { title: "First light", duration: "2:54" },
  { title: "Low tide", duration: "4:07" },
];
const playingTrack = tracks[0];
const rowHeight = 38;
const trackFontSize = 14;
const trackRowLayout = { direction: "row", align: "center" } as const;
const queue = stack(
  "track-list",
  "Track list",
  width,
  tracks.length * rowHeight,
  { direction: "column", align: "stretch", paddingX: 16 },
  tracks.map((track, index) => {
    const id = `track-${index + 1}`;
    const isPlaying = track === playingTrack;
    const marker = isPlaying
      ? icon(`${id}-playing`, "Now playing", "more", trackFontSize, 0xa4aaa5)
      : text(
          `${id}-number`,
          `Track ${index + 1} number`,
          String(index + 1),
          trackFontSize,
          0xa4aaa5,
        );
    return stack(
      `${id}-row`,
      `Track ${index + 1} row`,
      width - 32,
      rowHeight,
      { ...trackRowLayout, gap: 13, paddingX: 8 },
      [
        stack(
          `${id}-index`,
          "Track index",
          22,
          rowHeight,
          { ...trackRowLayout, paddingX: isPlaying ? 0 : 2 },
          [marker],
        ),
        stack(
          `${id}-title-cell`,
          "Track title",
          1,
          rowHeight,
          trackRowLayout,
          [
            text(
              `${id}-title`,
              track.title,
              track.title,
              trackFontSize,
              paper,
              450,
            ),
          ],
          { layoutFill: true, clipContent: true },
        ),
        stack(`${id}-time-cell`, "Track time", 34, rowHeight, trackRowLayout, [
          text(
            `${id}-duration`,
            `Track ${index + 1} duration`,
            track.duration,
            trackFontSize,
            0xb8bdb8,
          ),
        ]),
      ],
    );
  }),
);

function navigationButton(iconId: "home" | "search", label: string): FrameNode {
  return stack(
    `album-${iconId}`,
    `${label} button`,
    glassToolbarHeight,
    glassToolbarHeight,
    { direction: "row", align: "center", paddingX: 7 },
    [icon(`album-${iconId}-icon`, label, iconId, 18, paper)],
    glassStyle(4, 0xffffff),
  );
}

const playbackLabels = stack(
  "playback-labels",
  "Playback labels",
  1,
  24,
  { direction: "column", align: "stretch" },
  [
    stack("playback-title-row", "Playback title row", 1, 12, trackRowLayout, [
      text(
        "playback-title",
        "Now playing title",
        playingTrack.title,
        11,
        paper,
        500,
      ),
    ]),
    stack("playback-artist-row", "Playback artist row", 1, 12, trackRowLayout, [
      text("playback-artist", "Now playing artist", artist, 9.5, 0xcad0ca, 350),
    ]),
  ],
  { layoutFill: true, clipContent: true },
);
const playback = stack(
  "glass-player",
  "Glass playback bar",
  1,
  glassToolbarHeight,
  { direction: "row", align: "center", gap: 8, paddingX: 8, paddingY: 4 },
  [
    {
      type: "rect",
      id: "playback-thumbnail",
      name: "Mini album cover",
      x: 0,
      y: 0,
      width: 24,
      height: 24,
      fill: coverFill,
      cornerRadius: 4,
    },
    playbackLabels,
    icon("pause-track", "Pause", "pause", 18, paper),
  ],
  { ...glassStyle(4, 0xffffff), layoutFill: true },
);

const footer = stack(
  "album-footer",
  "Playback controls",
  width,
  glassToolbarHeight + bottomBarInset,
  { direction: "row", gap: 8, paddingX: bottomBarInset },
  [
    navigationButton("home", "Home"),
    playback,
    navigationButton("search", "Search"),
  ],
);

// Allow the track list to overflow the content allocation so it draws behind
// the footer. The rounded page clips both branches together.
const content = stack(
  "album-content",
  "Album content",
  width,
  height - footer.height,
  { direction: "column", align: "stretch" },
  [artwork, description, queue],
  { layoutFill: true },
);
export const albumPage = stack(
  "album-page",
  "Afterglow",
  width,
  height,
  { direction: "column", align: "stretch" },
  [content, footer],
  { fill: pageFill, cornerRadius: 24, clipContent: true },
);

export const AFTERGLOW_COLLAPSED_FRAMES = [
  artwork.id,
  coverControls.id,
  hero.id,
  description.id,
  queue.id,
  ...queue.children.map(({ id }) => id),
  ...footer.children.map(({ id }) => id),
  playbackLabels.id,
];

const glassCircle = (
  id: string,
  name: string,
  x: number,
  y: number,
  diameter: number,
) =>
  localizeGeometry({
    type: "rect" as const,
    id,
    name,
    x,
    y,
    width: diameter,
    height: diameter,
    cornerRadius: diameter / 2,
    fill: { type: "liquid-glass" as const, color: color(0xffffff) },
  });
const glassCircles = [
  glassCircle("album-title-lens", "Title lens", 48, 158, 160),
  glassCircle("album-edge-lens", "Edge lens", 266, 201, 112),
  glassCircle("album-play-lens", "Play lens", 128, 258, 118),
];

/** The initial camera fits the page and the glass extending onto the canvas. */
export const EXAMPLE_SCENE_BOUNDS = {
  x: 0,
  y: 0,
  width: Math.max(
    width,
    ...glassCircles.map((lens) => (lens.transform?.tx ?? 0) + lens.width),
  ),
  height,
};

export const scene: Scene = reflowScene({
  background: gradient(0x151b29, 0x2b394a, 1200, 900),
  children: [albumPage, ...glassCircles],
});
