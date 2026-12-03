import { fontFamilies, fontForFamily } from '../font.ts';
import { invalidateAppearance } from '../app-invalidation.ts';
import type { FontFamilyId, MonoFamilyId } from '../font.ts';

export type TypographySettings = {
  baseSize: number;
  interval: 'standard' | 'subtle';
  bodyFamily: FontFamilyId;
  headingFamily: FontFamilyId | 'body';
  monoFamily: MonoFamilyId;
};

const option = <T extends FontFamilyId>(value: T) => ({ value, label: fontFamilies[value].label });
const isFamily = (value: unknown): value is FontFamilyId => typeof value === 'string' && Object.hasOwn(fontFamilies, value);
const allFamilies = (Object.keys(fontFamilies) as FontFamilyId[]).map(option);
const monoFamilies = ['katagami-mono', 'system-mono'] as const satisfies readonly MonoFamilyId[];
export const typographyFamilyOptions = {
  bodyFamily: allFamilies,
  headingFamily: [{ value: 'body', label: 'Same as body' }, ...allFamilies],
  monoFamily: monoFamilies.map(option),
} as const;

export const typographyBaseRange = { minimum: 14, maximum: 28 } as const;
export const defaultTypographySettings: Readonly<TypographySettings> = {
  baseSize: 14, interval: 'standard', bodyFamily: 'katagami-sans', headingFamily: 'body', monoFamily: 'katagami-mono',
};
const values = { ...defaultTypographySettings };
export const typographySettings: Readonly<TypographySettings> = values;
let revision = 0;

const ratios = { standard: 9 / 8, subtle: 16 / 15 } as const;
const roles = {
  caption: { step: -1, leading: 4 / 3, weight: 400 },
  label: { step: -1, leading: 4 / 3, weight: 500 },
  body: { step: 0, leading: 10 / 7, weight: 400 },
  title: { step: 1, leading: 1.25, weight: 600 },
  code: { step: 0, leading: 10 / 7, weight: 400 },
} as const;

export type TextRole = keyof typeof roles;

export function resolveRoleFamily(role: TextRole): FontFamilyId {
  if (role === 'code') return values.monoFamily;
  if (role === 'title' && values.headingFamily !== 'body') return values.headingFamily;
  return values.bodyFamily;
}

export function fontForRole(role: TextRole, size: number, weight?: number): string {
  return fontForFamily(resolveRoleFamily(role), size, weight);
}

/** Resolve a role's font and line height, optionally moving along the theme's type scale. */
export function resolveTextStyle(role: TextRole, stepOffset = 0) {
  const { step, leading, weight } = roles[role];
  const fontSize = Math.round(values.baseSize * ratios[values.interval] ** (step + stepOffset));
  const lineHeight = Math.round(fontSize * leading);
  return { font: fontForRole(role, fontSize, weight), fontSize, lineHeight, weight };
}

export type ControlLabelStyle = Pick<ReturnType<typeof resolveTextStyle>, 'font' | 'fontSize'>;

/** Inspectors follow the body family but retain the label's default dimensions. */
export const inspectorLabelStyle = {
  ...resolveTextStyle('label'),
  get font(): string { return fontForRole('label', this.fontSize, this.weight); },
} as const;

export function typographyRevision(): number { return revision; }
export function snapshotTypography(): TypographySettings { return { ...values }; }

type StoredTypography = Pick<TypographySettings, 'baseSize' | 'interval'> & Partial<TypographySettings>;

/** Earlier snapshots contain only the base size and interval. */
export function restoreTypography(settings: StoredTypography): void {
  const { baseSize, interval } = settings;
  const { bodyFamily, headingFamily, monoFamily } = { ...defaultTypographySettings, ...settings };
  if (!Number.isFinite(baseSize) || baseSize < typographyBaseRange.minimum || baseSize > typographyBaseRange.maximum
    || typeof interval !== 'string' || !Object.hasOwn(ratios, interval) || !isFamily(bodyFamily)
    || (headingFamily !== 'body' && !isFamily(headingFamily))
    || !monoFamilies.includes(monoFamily)) throw new RangeError('Invalid typography settings.');
  const size = Math.round(baseSize);
  if (size === values.baseSize && interval === values.interval && bodyFamily === values.bodyFamily
    && headingFamily === values.headingFamily && monoFamily === values.monoFamily) return;
  Object.assign(values, { baseSize: size, interval, bodyFamily, headingFamily, monoFamily });
  revision++;
  invalidateAppearance();
}

export function updateTypography(settings: Partial<TypographySettings>): void {
  restoreTypography({ ...values, ...settings });
}

export function resetTypography(): void { restoreTypography(defaultTypographySettings); }
