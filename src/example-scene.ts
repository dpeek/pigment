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
type FrameStyle = Pick<FrameNode, 'fill' | 'cornerRadius' | 'dropShadow' | 'clipContent'>;
const frame = (id: string, name: string, x: number, y: number, width: number, height: number,
  children: SceneNode[], style?: FrameStyle): FrameNode => ({
  type: 'frame', id, name, x: 0, y: 0, width, height, transform: translation(x, y), children, ...style,
});

const paper = 0xf9f6ec;
const artist = 'pigment';
const coverFill = { type: 'image', assetId: AFTERGLOW_COVER_ID } as const;
const coverSize = width;
const fadeHeight = coverSize * 0.55;
const pageFill = gradient(0x101314, 0x212326, 0, height);
const tracklistColor = samplePaint(pageFill, { x: 0, y: coverSize });
const glassToolbarHeight = 32;
const bottomBarInset = 10;
const bottomBarGap = 8;
const bottomBarY = height - bottomBarInset - glassToolbarHeight;
const playerX = bottomBarInset + glassToolbarHeight + bottomBarGap;
const playerWidth = width - 2 * playerX;

function glassStyle(blur: number, tint = 0xe9edf0): FrameStyle {
  return {
    fill: {
      type: 'liquid-glass', color: color(tint), refraction: 9, blur,
      bevelWidth: 0.15, magnification: 1.02, dispersion: 0.035, specular: 0.85,
    },
    cornerRadius: glassToolbarHeight / 2,
    dropShadow: { offsetX: 0, offsetY: 3, blur: 8, color: color(0x04090c, 0.32) },
  };
}

const artwork = frame('album-artwork', 'Album artwork', 0, 0, width, coverSize, [
  rect('album-shade', 'Fade into tracklist', 0, coverSize - fadeHeight, width, fadeHeight, {
    type: 'linear-gradient', start: { x: 0, y: 0 }, end: { x: 0, y: fadeHeight },
    colors: [{ ...tracklistColor, a: 0 }, tracklistColor],
  }),
  frame('album-back', 'Back button', 12, 12, glassToolbarHeight, glassToolbarHeight, [
    icon('cover-back-icon', 'Back', 'back', 5, 5, 22, paper),
  ], glassStyle(2)),
  frame('album-actions', 'Album actions', width - 82, 12, 70, glassToolbarHeight, [
    icon('cover-share-icon', 'Share album', 'share', 10, 7, 18, paper),
    icon('cover-more-icon', 'More options', 'more', 43, 7, 18, paper),
  ], glassStyle(2)),
  text('album-title', 'Album title', 'Afterglow', 102, 209, 28, paper, 600),
  text('album-artist', 'Album artist', artist, 143.5, 243, 13, paper),
  text('album-meta', 'Album details', 'Dance · 2026 · Dolby Atmos · Hi-Res Lossless', 66.5, 272, 9.5, 0xd5d7d1),
  frame('album-play', 'Play album', (width - 96) / 2, 294, 96, 32, [
    icon('album-play-icon', 'Play', 'play', 22, 8, 16, 0x121614),
    text('album-play-label', 'Play label', 'Play', 44, 11, 14, 0x121614, 600),
  ], { fill: solid(0xffffff), cornerRadius: 16 }),
], { fill: coverFill });

const description = text('album-description', 'Album description',
  'Warm synths and bass for the last train home.\nThe drum machine misses its stop.',
  inset + 10, coverSize + 12, 12, 0xcad0ca);

const tracks = [
  { title: 'Soft focus', duration: '3:42' },
  { title: 'Glasshouse', duration: '4:18' },
  { title: 'Slow motion', duration: '3:56' },
  { title: 'Afterimage', duration: '5:09' },
  { title: 'Side light', duration: '3:28' },
  { title: 'Night bloom', duration: '4:36' },
  { title: 'First light', duration: '2:54' },
  { title: 'Low tide', duration: '4:07' },
];
const playingTrack = tracks[0];
const rowHeight = 38;
const trackFontSize = 14;
const queue = frame('track-list', 'Track list', inset, coverSize + 48, contentWidth, tracks.length * rowHeight,
  tracks.flatMap((track, index): SceneNode[] => {
    const top = index * rowHeight;
    const labelY = top + 15;
    const number = index + 1;
    return [
      track === playingTrack
        ? icon(`track-${number}-playing`, 'Now playing', 'more', 8, top + (rowHeight - trackFontSize) / 2, trackFontSize, 0xa4aaa5)
        : text(`track-${number}-number`, `Track ${number} number`, String(number), 10, labelY, trackFontSize, 0xa4aaa5),
      text(`track-${number}-title`, track.title, track.title, 43, labelY, trackFontSize, paper, 450),
      text(`track-${number}-duration`, `Track ${number} duration`, track.duration, contentWidth - 42, labelY, trackFontSize, 0xb8bdb8),
    ];
  }));

function navigationButton(iconId: 'home' | 'search', label: string, x: number): FrameNode {
  const iconSize = 18;
  const padding = (glassToolbarHeight - iconSize) / 2;
  return frame(`album-${iconId}`, `${label} button`, x, bottomBarY, glassToolbarHeight, glassToolbarHeight, [
    icon(`album-${iconId}-icon`, label, iconId, padding, padding, iconSize, paper),
  ], glassStyle(4, 0xffffff));
}

const home = navigationButton('home', 'Home', bottomBarInset);
const search = navigationButton('search', 'Search', width - bottomBarInset - glassToolbarHeight);
const playback = frame('glass-player', 'Glass playback bar', playerX, bottomBarY, playerWidth, glassToolbarHeight, [
  rect('playback-thumbnail', 'Mini album cover', 8, 4, 24, 24, coverFill, 4),
  text('playback-title', 'Now playing title', playingTrack.title, 40, 6, 11, paper, 500),
  text('playback-artist', 'Now playing artist', artist, 40, 18, 9.5, 0xcad0ca, 350),
  icon('pause-track', 'Pause', 'pause', playerWidth - 30, 7, 18, paper),
], glassStyle(4, 0xffffff));

export const albumPage = frame('album-page', 'Afterglow', 0, 0, width, height,
  [artwork, description, queue, home, playback, search], { fill: pageFill, cornerRadius: 24, clipContent: true });

export const scene: Scene = {
  background: gradient(0x151b29, 0x2b394a, 1200, 900),
  children: [albumPage],
};
