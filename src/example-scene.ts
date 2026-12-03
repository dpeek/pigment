import type { Color } from './core/color.ts';
import { compose, rotation, translation } from './core/geometry.ts';
import type { LinearGradientPaint, SolidPaint } from './core/paint.ts';
import type { IconId } from './icons/index.ts';
import type { FrameNode, IconNode, RectNode, Scene, SceneNode, TextNode } from './scene.ts';

/** Document geometry stays at its authored size; the initial camera fits this rectangle. */
export const EXAMPLE_SCENE_BOUNDS = { x: 0, y: 0, width: 760, height: 660 } as const;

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

const shell = frame('player-window', 'Player window', 0, 0, 760, 660, [
  {
    ...rect('window-surface', 'Window surface', 0, 0, 760, 660, gradient(0x282c35, 0x22262e, 500, 660), 30),
    stroke: { width: 1, paint: solid(0xffffff, 0.055) },
    dropShadow: { offsetX: 0, offsetY: 16, blur: 30, color: color(0x080e19, 0.24) },
  },
  rect('prism-mark', 'Prism mark', 38, 38, 20, 20, gradient(0xf5c59a, 0xafa1e6, 20, 20), 10),
  text('prism-wordmark', 'Prism wordmark', 'prism', 68, 37, 26, 0xf4f3f8, 600),
  text('room-label', 'Listening room', 'Listening room', 167, 44, 13, 0xb6bdca),
  ...[0, 1, 2].map((index) => rect(`window-more-${index}`, 'Menu dot', 696 + index * 7, 47, 3, 3, solid(0xb6bdca), 1.5)),
  text('player-eyebrow', 'Introduction', 'A LITTLE SPACE TO SLOW DOWN', 38, 109, 11, 0xa9b2c3),
  text('player-heading', 'Easier afternoons', 'Easier afternoons.', 36, 139, 40, 0xf4f3f8, 500),
]);

// Every shape stays within the cover: frames group children but do not clip them.
const artwork = frame('album-artwork', 'Album artwork', 38, 204, 332, 374, [
  rect('album-surface', 'Cobalt cover', 0, 0, 332, 374, gradient(0x294f96, 0x172e68, 220, 374), 14),
  rect('album-sun', 'Apricot sun', 24, 76, 242, 242, gradient(0xffdfa0, 0xeb775e, 90, 242), 121),
  {
    ...rect('album-ribbon', 'Lilac ribbon', 0, 0, 108, 220, gradient(0xe9d8ff, 0x8b7de1, 40, 220), 54),
    transform: compose(translation(216, 236), compose(rotation(Math.PI / 7), translation(-54, -110))),
    dropShadow: { offsetX: 0, offsetY: 7, blur: 12, color: color(0x18235f, 0.12) },
  },
  {
    ...rect('album-orbit', 'Gradient orbit', 0, 0, 174, 52, undefined, 26),
    transform: compose(translation(154, 293), compose(rotation(-Math.PI / 8), translation(-87, -26))),
    stroke: { width: 1.4, paint: gradient(0xffdfb9, 0xa9b7fb, 174, 52) },
  },
  text('album-artist', 'Cover artist', 'COLOUR THEORY', 28, 30, 11, 0xf9f3eb),
  { ...text('album-title', 'Afterglow', 'After\nglow.', 26, 131, 66, 0xfff8eb, 500), lineHeight: 61 },
  text('album-edition', 'Cover edition', 'CT—001  /  STEREO', 28, 340, 11, 0xe2e8f6),
]);

const tracks = [
  { title: 'Soft focus', duration: '3:42' },
  { title: 'Glasshouse', duration: '4:18' },
  { title: 'Slow motion', duration: '3:56' },
  { title: 'Afterimage', duration: '5:09' },
];
const queue = frame('track-list', 'Track list', 400, 214, 322, 354, [
  text('album-meta', 'Album details', 'ALBUM · 2026', 4, 0, 11, 0xa9b2c3),
  text('album-heading', 'Album name', 'Colour Theory', 4, 29, 25, 0xf1f1f6, 500),
  text('album-description', 'Album description', 'Warm sounds. Clear head.', 4, 66, 13, 0xb6bdca),
  ...tracks.flatMap(({ title, duration }, index): SceneNode[] => {
    const top = 101 + index * 63;
    return [
      ...(index === 0 ? [rect('current-track-highlight', 'Current track highlight', 0, top, 322, 58, solid(0xffffff, 0.045), 9)] : []),
      text(`track-${index + 1}-number`, `Track ${index + 1} number`, `0${index + 1}`, 12, top + 23, 12, 0xa9b2c3),
      text(`track-${index + 1}-title`, title, title, 42, top + 13, 14, 0xeff0f6, 500),
      text(`track-${index + 1}-artist`, `${title} artist`, 'Colour Theory', 42, top + 35, 11, 0xaeb8c8),
      text(`track-${index + 1}-duration`, `${title} duration`, duration, 280, top + 23, 12, 0xb6bdca),
      rect(`track-${index + 1}-divider`, `${title} divider`, 8, top + 61, 306, 1, solid(0xffffff, 0.055)),
    ];
  }),
]);

const details = frame('player-details', 'Progress & details', 38, 594, 684, 40, [
  text('elapsed-time', 'Elapsed time', '1:24', 0, 0, 11, 0xaeb8c8),
  rect('progress-track', 'Playback track', 47, 4, 588, 3, solid(0xb1bed6, 0.18), 1.5),
  rect('progress-value', 'Playback progress', 47, 4, 222, 3, gradient(0xa9b5ef, 0xd1c6ef, 222, 0), 1.5),
  rect('progress-thumb', 'Playback position', 265, 1.5, 8, 8, solid(0xe9e7f8), 4),
  text('total-time', 'Track duration', '3:42', 655, 0, 11, 0xaeb8c8),
  text('selection-caption', 'Selection caption', 'STUDIO SELECTION / 01', 0, 30, 10, 0xa1acbe),
  text('album-length', 'Album length', '4 tracks · 17 min', 589, 30, 10, 0xa1acbe),
]);

// One movable frame keeps the controls together. The glass is painted after the
// complete UI, and its own sharp controls are painted after the backdrop lens.
const playback = frame('glass-player', 'Glass playback bar', 50, 500, 660, 84, [
  {
    ...rect('playback-glass', 'Refractive glass', 0, 0, 660, 84, {
      type: 'liquid-glass', color: color(0xe3eaff), refraction: 16, blur: 1,
      bevelWidth: 0.24, magnification: 1.025, dispersion: 0.035, specular: 1.05,
    }, 42),
    dropShadow: { offsetX: 0, offsetY: 8, blur: 18, color: color(0x0a1326, 0.16) },
  },
  icon('playback-grip', 'Drag grip', 'grip-vertical', 16, 32, 20, 0xd4def4),
  rect('playback-thumbnail', 'Mini album cover', 48, 22, 40, 40, gradient(0xf6c28f, 0x9b9de4, 40, 40), 9),
  text('playback-title', 'Now playing title', 'Soft focus', 102, 27, 15, 0xf6f7ff, 500),
  text('playback-artist', 'Now playing artist', 'Colour Theory', 102, 49, 12, 0xd9e2f5),
  rect('pause-surface', 'Pause button', 418, 19, 46, 46, solid(0xf0f1fa), 23),
  icon('previous-track', 'Previous track', 'skip-back', 379, 31, 22),
  icon('pause-track', 'Pause', 'pause', 430, 31, 22, 0x28344b),
  icon('next-track', 'Next track', 'skip-forward', 481, 31, 22),
  icon('volume-icon', 'Volume', 'volume-2', 528, 32, 20),
  rect('volume-track', 'Volume track', 560, 41, 70, 3, solid(0xffffff, 0.25), 1.5),
  rect('volume-level', 'Volume level', 560, 41, 46, 3, solid(0xffffff, 0.85), 1.5),
  rect('volume-thumb', 'Volume thumb', 601, 37, 11, 11, solid(0xf3f4fb), 5.5),
]);

/** All of Prism is ordinary editable artwork, including its refractive playback bar. */
export const scene: Scene = {
  background: gradient(0x151b29, 0x2b394a, 1200, 900),
  children: [shell, artwork, queue, details, playback],
};
