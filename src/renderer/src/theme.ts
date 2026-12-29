/**
 * Кастомизация цветов интерфейса: акцентный цвет, дополнительный акцент и фон.
 * Из трёх базовых цветов вычисляются все производные оттенки и CSS-переменные.
 */

export interface ThemeColors {
  accent: string;
  accent2: string;
  bg: string;
}

export interface ThemePreset extends ThemeColors {
  id: string;
  label: string;
}

export const DEFAULT_THEME: ThemeColors = {
  accent: '#a855f7',
  accent2: '#e879f9',
  bg: '#07040d',
};

export const THEME_PRESETS: ThemePreset[] = [
  { id: 'purple', label: 'Фиолетовый', accent: '#a855f7', accent2: '#e879f9', bg: '#07040d' },
  { id: 'blue', label: 'Синий', accent: '#4f8cff', accent2: '#38bdf8', bg: '#050a16' },
  { id: 'pink', label: 'Розовый', accent: '#ec4899', accent2: '#fb7185', bg: '#10050c' },
  { id: 'emerald', label: 'Изумрудный', accent: '#10b981', accent2: '#2dd4bf', bg: '#04100c' },
  { id: 'amber', label: 'Оранжевый', accent: '#f97316', accent2: '#fbbf24', bg: '#100a05' },
  { id: 'cyan', label: 'Ледяной', accent: '#06b6d4', accent2: '#818cf8', bg: '#040c12' },
  { id: 'crimson', label: 'Красный', accent: '#ef4444', accent2: '#fb7185', bg: '#100507' },
];

type RGB = [number, number, number];
type HSL = [number, number, number]; // h: 0..360, s: 0..1, l: 0..1

export function normalizeHex(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const s = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^[0-9a-f]{6}$/.test(s)) return `#${s}`;
  if (/^#[0-9a-f]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  }
  return null;
}

function hexToRgb(hex: string): RGB {
  const h = normalizeHex(hex) || '#000000';
  return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
}

function rgbToHex([r, g, b]: RGB): string {
  const c = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));

function rgbToHsl([r, g, b]: RGB): HSL {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, clamp(s), clamp(l)];
}

function hslToRgb([h, s, l]: HSL): RGB {
  const hn = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = hn / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let rn = 0;
  let gn = 0;
  let bn = 0;
  if (hp < 1) [rn, gn, bn] = [c, x, 0];
  else if (hp < 2) [rn, gn, bn] = [x, c, 0];
  else if (hp < 3) [rn, gn, bn] = [0, c, x];
  else if (hp < 4) [rn, gn, bn] = [0, x, c];
  else if (hp < 5) [rn, gn, bn] = [x, 0, c];
  else [rn, gn, bn] = [c, 0, x];
  const m = l - c / 2;
  return [(rn + m) * 255, (gn + m) * 255, (bn + m) * 255];
}

/** Линейное смешивание двух hex-цветов (t — доля b). */
function mix(a: string, b: string, t: number): string {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  return rgbToHex([ca[0] + (cb[0] - ca[0]) * t, ca[1] + (cb[1] - ca[1]) * t, ca[2] + (cb[2] - ca[2]) * t]);
}

/** Сдвиг оттенка/насыщенности/яркости в HSL (ds и dl — доли 0..1). */
function shade(hex: string, { dh = 0, ds = 0, dl = 0 }: { dh?: number; ds?: number; dl?: number }): string {
  const [h, s, l] = rgbToHsl(hexToRgb(hex));
  return rgbToHex(hslToRgb([h + dh, clamp(s + ds), clamp(l + dl)]));
}

function triplet(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  return `${r} ${g} ${b}`;
}

/** Фон всегда остаётся тёмным (как бы ни выбрал пользователь), чтобы светлый текст читался. */
function clampBg(hex: string): string {
  const [h, s, l] = rgbToHsl(hexToRgb(hex));
  const maxL = 0.095;
  if (l <= maxL) return hex;
  return rgbToHex(hslToRgb([h, Math.min(s, 0.85), maxL]));
}

export function computeTheme(input?: Partial<ThemeColors> | null): ThemeColors {
  const accent = normalizeHex(input?.accent) || DEFAULT_THEME.accent;
  const accent2 = normalizeHex(input?.accent2) || DEFAULT_THEME.accent2;
  const rawBg = normalizeHex(input?.bg) || DEFAULT_THEME.bg;
  return { accent, accent2, bg: clampBg(rawBg) };
}

export function themeFromSettings(s?: { themeAccent?: string; themeAccent2?: string; themeBg?: string } | null): ThemeColors {
  return computeTheme({ accent: s?.themeAccent, accent2: s?.themeAccent2, bg: s?.themeBg });
}

export function isPresetActive(preset: ThemeColors, theme: ThemeColors): boolean {
  return (
    preset.accent.toLowerCase() === theme.accent.toLowerCase() &&
    preset.accent2.toLowerCase() === theme.accent2.toLowerCase() &&
    clampBg(preset.bg).toLowerCase() === theme.bg.toLowerCase()
  );
}

/** Применяет тему ко всему документу через CSS-переменные. */
export function applyTheme(input?: Partial<ThemeColors> | null): ThemeColors {
  const { accent: a, accent2: a2, bg } = computeTheme(input);

  const accent2Main = shade(a, { dh: -9, ds: -0.04, dl: -0.07 }); // более тёмный/синий компаньон акцента
  const accent3 = mix(a, '#ffffff', 0.45);
  const accentSoft = mix(a, '#ffffff', 0.28);
  const accentMid = mix(a, '#ffffff', 0.16);
  const accentPale = mix(a, '#ffffff', 0.72);
  const accentLight = mix(a, '#ffffff', 0.55);
  const accentExtra = mix(a, '#ffffff', 0.25);
  const deep = shade(a, { dh: -9, ds: -0.2, dl: -0.25 });

  const bg2 = mix(bg, a, 0.055);
  const surface = mix(bg, a, 0.1);
  const surfaceDeep = mix(bg, a, 0.035);
  const well = mix(bg, a, 0.015);
  const surfaceSolid = mix(bg, a, 0.12);
  const modalTop = mix(bg, a, 0.14);
  const modalBottom = mix(bg, a, 0.065);
  const shadow = mix(deep, bg, 0.5);
  const overlay = mix(bg, '#000000', 0.45);

  const text = mix('#ffffff', a, 0.05);
  const textSoft = mix('#e6def5', a, 0.12);
  const muted = mix('#a89dc0', a, 0.12);
  const dim = mix('#766c8e', a, 0.12);

  const launch1 = mix(a, '#ffffff', 0.42);
  const launch4 = mix(deep, bg, 0.2);

  const vars: Record<string, string> = {
    '--accent': a,
    '--accent-rgb': triplet(a),
    '--accent-2': accent2Main,
    '--accent-2-rgb': triplet(accent2Main),
    '--accent-3': accent3,
    '--accent-3-rgb': triplet(accent3),
    '--accent-soft': accentSoft,
    '--accent-soft-rgb': triplet(accentSoft),
    '--accent-mid': accentMid,
    '--accent-mid-rgb': triplet(accentMid),
    '--accent-pale': accentPale,
    '--accent-pale-rgb': triplet(accentPale),
    '--accent-light': accentLight,
    '--accent-light-rgb': triplet(accentLight),
    '--accent-extra': accentExtra,
    '--accent-extra-rgb': triplet(accentExtra),
    '--pink': a2,
    '--pink-rgb': triplet(a2),
    '--accent-deep': deep,
    '--accent-deep-rgb': triplet(deep),
    '--shadow-rgb': triplet(shadow),
    '--bg': bg,
    '--bg-2': bg2,
    '--surface-rgb': triplet(surface),
    '--surface-deep-rgb': triplet(surfaceDeep),
    '--surface-solid': surfaceSolid,
    '--modal-top': modalTop,
    '--modal-bottom': modalBottom,
    '--well-rgb': triplet(well),
    '--overlay-rgb': triplet(overlay),
    '--text': text,
    '--text-soft': textSoft,
    '--muted': muted,
    '--dim': dim,
    '--launch-1': launch1,
    '--launch-2': a,
    '--launch-3': accent2Main,
    '--launch-4': launch4,
  };

  const root = document.documentElement;
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.style.colorScheme = 'dark';
  return { accent: a, accent2: a2, bg };
}
