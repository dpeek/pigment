import type { Color } from './core/color.ts';
import { translation } from './core/geometry.ts';
import { samplePaint } from './core/paint.ts';
import type { LinearGradientPaint, SolidPaint } from './core/paint.ts';
import type { IconId } from './icons/index.ts';
import type { FrameNode, IconNode, RectNode, Scene, SceneNode, TextNode } from './scene.ts';

/** Document geometry stays at its authored size; the initial camera fits this rectangle. */
export const EXAMPLE_SCENE_BOUNDS = { x: 0, y: 0, width: 336, height: 672 } as const;
export const AFTERGLOW_COVER_ID = 'afterglow-cover';
const { width, height } = EXAMPLE_SCENE_BOUNDS;
const inset = 16;
const contentWidth = width - 2 * inset;

const color = (hex: number, a = 1): Color => ({
  r: ((hex >> 16) & 255) / 255, g: ((hex >> 8) & 255) / 255, b: (hex & 255) / 255, a,
});
const solid = (hex: number, alpha = 1): SolidPaint => ({ type: 'solid', color: color(hex, alpha) });
const gradient = (from: number, to: number, width: number, height: number): LinearGradientPaint => ({
  type: 'linear-gradient', start: { x: 0, y: 0 }, end: { x: width, y: height },
  colors: [color(from), color(to)],
});
const rect = (id: string, name: string, x: number, y: number, width: number, height: number,
  fill: RectNode['fill'], cornerRadius = 0): RectNode => ({
  type: 'rect', id, name, x, y, width, height, fill, cornerRadius,
});
const text = (id: string, name: string, value: string, x: number, y: number, fontSize: number,
  hex = 0xf1f1f6, fontWeight = 400): TextNode => ({
  type: 'text', id, name, text: value, x, y, width: 1, height: 1, fontSize, fontWeight,
  sizing: 'auto-width', fill: solid(hex),
});
const icon = (id: string, name: string, iconId: IconId, x: number, y: number, size: number,
  hex = 0xf4f4fa): IconNode => ({
  type: 'icon', id, name, iconId, x, y, width: size, height: size, fill: solid(hex),
});
const frame = (id: string, name: string, x: number, y: number, width: number, height: number,
  children: SceneNode[]): FrameNode => ({
  type: 'frame', id, name, x: 0, y: 0, width, height, transform: translation(x, y), children,
});

const paper = 0xf9f6ec;
const artist = 'pigment';
const coverFill = { type: 'image', assetId: AFTERGLOW_COVER_ID } as const;
const coverSize = width;
const fadeHeight = coverSize * 0.55;
const pageFill = gradient(0x101314, 0x212326, 0, height);
const tracklistColor = samplePaint(pageFill, { x: 0, y: coverSize });
const playerBottomInset = 10;
const playerWidth = 158;
const glassToolbarHeight = 32;

function glassPanel(id: string, name: string, width: number, blur: number, tint = 0xe9edf0): RectNode {
  return {
    ...rect(id, name, 0, 0, width, glassToolbarHeight, {
      type: 'liquid-glass', color: color(tint), refraction: 9, blur,
      bevelWidth: 0.15, magnification: 1.02, dispersion: 0.035, specular: 0.85,
    }, glassToolbarHeight / 2),
    dropShadow: { offsetX: 0, offsetY: 3, blur: 8, color: color(0x04090c, 0.32) },
  };
}

const surface: RectNode = {
  ...rect('window-surface', 'Page background', 0, 0, width, height, pageFill),
  dropShadow: { offsetX: 0, offsetY: 12, blur: 24, color: color(0x080b10, 0.22) },
};

const artwork = frame('album-artwork', 'Album artwork', 0, 0, width, coverSize, [
  rect('album-surface', 'Afterglow cover photo', 0, 0, width, coverSize, coverFill),
  rect('album-shade', 'Fade into tracklist', 0, coverSize - fadeHeight, width, fadeHeight, {
    type: 'linear-gradient', start: { x: 0, y: 0 }, end: { x: 0, y: fadeHeight },
    colors: [{ ...tracklistColor, a: 0 }, tracklistColor],
  }),
  frame('album-back', 'Back button', 12, 12, glassToolbarHeight, glassToolbarHeight, [
    glassPanel('back-glass', 'Back button glass', glassToolbarHeight, 2),
    icon('cover-back-icon', 'Back', 'back', 5, 5, 22, paper),
  ]),
  frame('album-actions', 'Album actions', width - 82, 12, 70, glassToolbarHeight, [
    glassPanel('actions-glass', 'Album actions glass', 70, 2),
    icon('cover-share-icon', 'Share album', 'share', 10, 7, 18, paper),
    icon('cover-more-icon', 'More options', 'more', 43, 7, 18, paper),
  ]),
  text('album-title', 'Album title', 'Afterglow', 102, 209, 28, paper, 600),
  text('album-artist', 'Album artist', artist, 143.5, 243, 13, paper),
  text('album-meta', 'Album details', 'Dance · 2026 · Dolby Atmos · Hi-Res Lossless', 66.5, 272, 9.5, 0xd5d7d1),
  frame('album-play', 'Play album', (width - 96) / 2, 294, 96, 32, [
    rect('album-play-surface', 'Play button', 0, 0, 96, 32, solid(0xffffff), 16),
    icon('album-play-icon', 'Play', 'play', 22, 8, 16, 0x121614),
    text('album-play-label', 'Play label', 'Play', 44, 11, 14, 0x121614, 600),
  ]),
]);

const tracks = [
  { title: 'Soft focus', duration: '3:42' },
  { title: 'Glasshouse', duration: '4:18' },
  { title: 'Slow motion', duration: '3:56' },
  { title: 'Afterimage', duration: '5:09' },
  { title: 'Side light', duration: '3:28' },
  { title: 'Night bloom', duration: '4:36' },
  { title: 'First light', duration: '2:54' },
];
const playingTrack = tracks[0];
const rowHeight = 43;
const trackFontSize = 16;
const queue = frame('track-list', 'Track list', inset, coverSize + 32, contentWidth, tracks.length * rowHeight,
  tracks.flatMap((track, index): SceneNode[] => {
    const top = index * rowHeight;
    const labelY = top + 16;
    const number = index + 1;
    return [
      track === playingTrack
        ? icon(`track-${number}-playing`, 'Now playing', 'more', 7, top + 13.5, 16, 0xa4aaa5)
        : text(`track-${number}-number`, `Track ${number} number`, String(number), 10, labelY, trackFontSize, 0xa4aaa5),
      text(`track-${number}-title`, track.title, track.title, 43, labelY, trackFontSize, paper, 500),
      text(`track-${number}-duration`, `Track ${number} duration`, track.duration, contentWidth - 42, labelY, trackFontSize, 0xb8bdb8),
    ];
  }));

const playback = frame('glass-player', 'Glass playback bar', (width - playerWidth) / 2,
  height - glassToolbarHeight - playerBottomInset, playerWidth, glassToolbarHeight, [
  glassPanel('playback-glass', 'Refractive glass', playerWidth, 4, 0xffffff),
  rect('playback-thumbnail', 'Mini album cover', 8, 4, 24, 24, coverFill, 6),
  text('playback-title', 'Now playing title', playingTrack.title, 40, 5, 12, paper, 600),
  text('playback-artist', 'Now playing artist', artist, 40, 18, 10, 0xcad0ca),
  icon('pause-track', 'Pause', 'pause', playerWidth - 30, 7, 18, paper),
]);

export const albumPage: FrameNode = {
  ...frame('album-page', 'Afterglow', 0, 0, width, height, [surface, artwork, queue, playback]),
  clipContent: true,
  cornerRadius: 24,
};

export const scene: Scene = {
  background: gradient(0x151b29, 0x2b394a, 1200, 900),
  children: [albumPage],
};
