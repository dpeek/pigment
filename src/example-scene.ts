import type { Color } from './core/color.ts';
import { compose, rotation, translation } from './core/geometry.ts';
import type { LinearGradientPaint, SolidPaint } from './core/paint.ts';
import type { IconId } from './icons/index.ts';
import type { FrameNode, IconNode, RectNode, Scene, SceneNode, TextNode } from './scene.ts';

/** Document geometry stays at its authored size; the initial camera fits this rectangle. */
export const EXAMPLE_SCENE_BOUNDS = { x: 0, y: 0, width: 336, height: 672 } as const;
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

const shell = frame('player-window', 'Player window', 0, 0, width, height, [
  {
    ...rect('window-surface', 'Window surface', 0, 0, width, height, gradient(0x282c35, 0x22262e, width, height), 24),
    stroke: { width: 1, paint: solid(0xffffff, 0.055) },
    dropShadow: { offsetX: 0, offsetY: 16, blur: 30, color: color(0x080e19, 0.24) },
  },
  rect('prism-mark', 'Prism mark', 18, 19, 16, 16, gradient(0xf5c59a, 0xafa1e6, 16, 16), 8),
  text('prism-wordmark', 'Prism wordmark', 'prism', 40, 18, 24, 0xf4f3f8, 600),
  text('player-eyebrow', 'Introduction', 'A LITTLE SPACE TO SLOW DOWN', 18, 60, 10, 0xa9b2c3),
  text('player-heading', 'Easier afternoons', 'Easier afternoons.', inset, 79, 32, 0xf4f3f8, 500),
]);

// Every shape stays within the cover: frames group children but do not clip them.
const artwork = frame('album-artwork', 'Album artwork', inset, 118, contentWidth, 218, [
  rect('album-surface', 'Cobalt cover', 0, 0, contentWidth, 218, gradient(0x294f96, 0x172e68, 200, 218), 14),
  rect('album-sun', 'Apricot sun', 128, 16, 150, 150, gradient(0xffdfa0, 0xeb775e, 60, 150), 75),
  {
    ...rect('album-ribbon', 'Lilac ribbon', 0, 0, 68, 136, gradient(0xe9d8ff, 0x8b7de1, 28, 136), 34),
    transform: compose(translation(225, 125), compose(rotation(Math.PI / 7), translation(-34, -68))),
    dropShadow: { offsetX: 0, offsetY: 7, blur: 12, color: color(0x18235f, 0.12) },
  },
  {
    ...rect('album-orbit', 'Gradient orbit', 0, 0, 164, 40, undefined, 20),
    transform: compose(translation(151, 168), compose(rotation(-Math.PI / 9), translation(-82, -20))),
    stroke: { width: 1.4, paint: gradient(0xffdfb9, 0xa9b7fb, 164, 40) },
  },
  text('album-artist', 'Cover artist', 'COLOUR THEORY', 17, 16, 11, 0xf9f3eb),
  { ...text('album-title', 'Afterglow', 'After\nglow.', 15, 42, 55, 0xfff8eb, 500), lineHeight: 48 },
  text('album-edition', 'Cover edition', 'CT—001  /  STEREO', 17, 153, 10, 0xe2e8f6),
]);

const tracks = [
  { title: 'Soft focus', duration: '3:42' },
  { title: 'Glasshouse', duration: '4:18' },
  { title: 'Slow motion', duration: '3:56' },
  { title: 'Afterimage', duration: '5:09' },
];
const queue = frame('track-list', 'Track list', inset, 394, contentWidth, 262, [
  text('album-meta', 'Album details', 'ALBUM · 2026', 4, 0, 11, 0xa9b2c3),
  text('album-heading', 'Album name', 'Colour Theory', 4, 20, 25, 0xf1f1f6, 500),
  text('album-description', 'Album description', 'Warm sounds. Clear head.', 4, 49, 13, 0xb6bdca),
  ...tracks.flatMap(({ title, duration }, index): SceneNode[] => {
    const top = 74 + index * 48;
    return [
      ...(index === 0 ? [rect('current-track-highlight', 'Current track highlight', 0, top, contentWidth, 44, solid(0xffffff, 0.065), 9)] : []),
      text(`track-${index + 1}-number`, `Track ${index + 1} number`, `0${index + 1}`, 10, top + 17, 13, 0xa9b2c3),
      text(`track-${index + 1}-title`, title, title, 38, top + 7, 16, 0xeff0f6, 500),
      text(`track-${index + 1}-artist`, `${title} artist`, 'Colour Theory', 38, top + 27, 12, 0xaeb8c8),
      text(`track-${index + 1}-duration`, `${title} duration`, duration, contentWidth - 36, top + 17, 13, 0xb6bdca),
    ];
  }),
]);

const details = frame('player-details', 'Progress & volume', 20, 359, width - 40, 18, [
  text('elapsed-time', 'Elapsed time', '1:24', 0, 5, 11, 0xaeb8c8),
  rect('progress-track', 'Playback track', 32, 8, 126, 3, solid(0xb1bed6, 0.18), 1.5),
  rect('progress-value', 'Playback progress', 32, 8, 48, 3, gradient(0xa9b5ef, 0xd1c6ef, 48, 0), 1.5),
  rect('progress-thumb', 'Playback position', 76, 5.5, 8, 8, solid(0xe9e7f8), 4),
  text('total-time', 'Track duration', '3:42', 168, 5, 11, 0xaeb8c8),
  icon('volume-icon', 'Volume', 'volume-2', 213, 1, 16, 0xc5ccda),
  rect('volume-track', 'Volume track', 235, 8, 61, 3, solid(0xffffff, 0.25), 1.5),
  rect('volume-level', 'Volume level', 235, 8, 40, 3, solid(0xffffff, 0.75), 1.5),
  rect('volume-thumb', 'Volume thumb', 271, 5.5, 8, 8, solid(0xf3f4fb), 4),
]);

// One movable frame keeps the controls together. The glass is painted after the
// complete UI, and its own sharp controls are painted after the backdrop lens.
const barWidth = contentWidth - 16;
const playback = frame('glass-player', 'Glass playback bar', inset + 8, 291, barWidth, 56, [
  {
    ...rect('playback-glass', 'Refractive glass', 0, 0, barWidth, 56, {
      type: 'liquid-glass', color: color(0xe3eaff), refraction: 12, blur: 1,
      bevelWidth: 0.24, magnification: 1.025, dispersion: 0.035, specular: 1.05,
    }, 28),
    dropShadow: { offsetX: 0, offsetY: 8, blur: 18, color: color(0x0a1326, 0.16) },
  },
  rect('playback-thumbnail', 'Mini album cover', 12, 11, 34, 34, gradient(0xf6c28f, 0x9b9de4, 34, 34), 8),
  text('playback-title', 'Now playing title', 'Soft focus', 54, 13, 16, 0xf6f7ff, 500),
  text('playback-artist', 'Now playing artist', 'Colour Theory', 54, 34, 11, 0xd9e2f5),
  rect('pause-surface', 'Pause button', 202, 8, 40, 40, solid(0xf0f1fa), 20),
  icon('previous-track', 'Previous track', 'skip-back', 174, 18, 20),
  icon('pause-track', 'Pause', 'pause', 212, 18, 20, 0x28344b),
  icon('next-track', 'Next track', 'skip-forward', 254, 18, 20),
]);

/** All of Prism is ordinary editable artwork, including its refractive playback bar. */
export const scene: Scene = {
  background: gradient(0x151b29, 0x2b394a, 1200, 900),
  children: [shell, artwork, queue, details, playback],
};
