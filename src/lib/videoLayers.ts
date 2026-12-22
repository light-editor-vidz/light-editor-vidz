// Calques d'effet liés à une vidéo de scène : vitesse, filtre de couleur, zoom, flou, chacun sur une
// plage de temps du clip. Même logique que `scene_core::video_layers` (cas partagés dans
// `video_layers_cases.json`) : l'aperçu montre ce que l'export produit.

import type { LayerEffect } from "../bindings/LayerEffect";
import type { Preset } from "../bindings/Preset";
import type { VideoLayer } from "../bindings/VideoLayer";

export const MIN_LAYER_DURATION = 0.1;
export const MIN_FACTOR = 0.1;
export const MAX_FACTOR = 4;
export const MAX_ZOOM = 4;
export const MAX_BLUR = 50;
export const MAX_SHAKE = 20;

const EPS = 1e-6;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const covers = (layer: VideoLayer, t: number) => t >= layer.start - EPS && t < layer.start + layer.duration - EPS;
const clipSpeed = (base: number) => (base > 0.01 ? base : 1);

export interface ActiveEffects {
  colorFilter: string | null;
  zoom: { scale: number; x: number; y: number };
  blur: number;
  /** Décalage en % de la boîte et agrandissement qui cache les bords. */
  shake: { x: number; y: number; scale: number };
  /** Opacité du voile blanc (0-1). */
  flash: number;
  bolt: { x: number; variant: number } | null;
}

/** Zoom puis secousse, en un seul agrandissement et décalage (%) autour du centre. */
export function motionOf({ zoom, shake }: ActiveEffects): { scale: number; x: number; y: number } {
  return {
    scale: zoom.scale * shake.scale,
    x: shake.scale * (0.5 - zoom.x) * (zoom.scale - 1) * 100 + shake.x,
    y: shake.scale * (0.5 - zoom.y) * (zoom.scale - 1) * 100 + shake.y,
  };
}

export function shakeAt(intensity: number, t: number): ActiveEffects["shake"] {
  const amplitude = clamp(intensity, 0, MAX_SHAKE);
  return {
    x: amplitude * Math.sin(2 * Math.PI * 13 * t),
    y: amplitude * Math.sin(2 * Math.PI * 17 * t + 1.3),
    scale: 1 + (2 * amplitude) / 100,
  };
}

// Suite pseudo-aléatoire reproductible (0-1), la même qu'à l'export (`imul` : produit sur 32 bits).
const random = (n: number) => ((Math.imul(n, 2654435761) + 12345) >>> 0) / 4294967296;

/** Le tracé d'un éclair, en fractions de la boîte : le trait principal et une branche. */
export function boltPaths(x: number, variant: number): [number, number][][] {
  const seed = variant * 16;
  const main = Array.from({ length: 9 }, (_, i): [number, number] => [
    x + (i === 0 ? 0 : (random(seed + i) - 0.5) * 0.18),
    i / 8,
  ]);
  const branch = [main[3]];
  for (let i = 1; i < 3; i++) {
    const [px, py] = branch[branch.length - 1];
    branch.push([px + (random(seed + 9 + i) - 0.2) * 0.14, py + 0.09]);
  }
  return [main, branch];
}

/** Les effets à l'image à `t` secondes du début d'un clip long de `clipDuration` ; à effet
 * identique, le dernier calque l'emporte. La toute dernière image garde les effets de la fin. */
export function effectsAt(layers: VideoLayer[] | undefined, t: number, clipDuration: number): ActiveEffects {
  const at = Math.max(0, Math.min(t, clipDuration - 1e-3));
  const active: ActiveEffects = {
    colorFilter: null,
    zoom: { scale: 1, x: 0.5, y: 0.5 },
    blur: 0,
    shake: { x: 0, y: 0, scale: 1 },
    flash: 0,
    bolt: null,
  };
  // Mouvements des effets prêts à l'emploi : ils se cumulent.
  let moveX = 0;
  let moveY = 0;
  let grow = 1;
  for (const layer of layers ?? []) {
    if (!covers(layer, at)) continue;
    const e = layer.effect;
    if (e.kind === "preset") {
      const [x, y, scale] = presetMotion(e.preset, clamp(e.strength, 0, 1), at - layer.start, layer.duration);
      moveX += x;
      moveY += y;
      grow *= scale;
    } else if (e.kind === "color") active.colorFilter = e.filter;
    else if (e.kind === "zoom")
      active.zoom = { scale: clamp(e.scale, 1, MAX_ZOOM), x: clamp(e.x, 0, 1), y: clamp(e.y, 0, 1) };
    else if (e.kind === "blur") active.blur = Math.max(0, e.radius);
    else if (e.kind === "shake") active.shake = shakeAt(e.intensity, at - layer.start);
    else if (e.kind === "flash") {
      const left = 1 - (at - layer.start) / layer.duration;
      active.flash = Math.max(active.flash, clamp(e.strength, 0, 1) * left);
    } else if (e.kind === "lightning") {
      // Le tracé change toutes les 80 ms, avec un éclat une fois sur deux.
      const variant = Math.max(0, Math.floor((at - layer.start) / 0.08 + EPS));
      active.bolt = { x: clamp(e.x, 0, 1), variant };
      active.flash = Math.max(active.flash, variant % 2 === 0 ? 0.35 : 0.05);
    }
  }
  const { x, y, scale } = active.shake;
  active.shake = { x: x + moveX, y: y + moveY, scale: scale * grow };
  return active;
}

/** Vitesse de lecture à `t` secondes du début du clip. */
export function speedAt(base: number, layers: VideoLayer[] | undefined, t: number): number {
  // L'arrêt sur image l'emporte sur toute vitesse.
  if (layers?.some((l) => l.effect.kind === "freeze" && covers(l, t))) return 0;
  let factor: number | null = null;
  for (const layer of layers ?? []) {
    if (layer.effect.kind === "speed" && covers(layer, t)) factor = layer.effect.factor;
  }
  return factor === null ? clipSpeed(base) : clamp(clipSpeed(base) * factor, MIN_FACTOR, MAX_FACTOR);
}

/** Les morceaux à vitesse constante, du début du clip à l'infini : [départ, fin, vitesse]. */
function speedPieces(base: number, layers: VideoLayer[] | undefined): [number, number, number][] {
  const bounds = [0];
  for (const layer of layers ?? []) {
    if (layer.effect.kind === "speed" || layer.effect.kind === "freeze")
      bounds.push(layer.start, layer.start + layer.duration);
  }
  const sorted = bounds.filter((b) => Number.isFinite(b) && b >= 0).sort((a, b) => a - b);
  return sorted.map((from, i) => [from, sorted[i + 1] ?? Infinity, speedAt(base, layers, from)]);
}

/** Secondes de source consommées après `t` secondes de clip. */
export function sourceElapsed(base: number, layers: VideoLayer[] | undefined, t: number): number {
  let total = 0;
  for (const [from, to, speed] of speedPieces(base, layers)) {
    if (t <= from) break;
    total += (Math.min(t, to) - from) * speed;
  }
  return total;
}

/** L'inverse : le temps de clip auquel `source` secondes de source ont été consommées. */
export function timelineElapsed(base: number, layers: VideoLayer[] | undefined, source: number): number {
  let left = source;
  for (const [from, to, speed] of speedPieces(base, layers)) {
    const span = (to - from) * speed;
    if (speed > 0 && left <= span) return from + left / speed;
    left -= span;
  }
  return 0;
}

export type EffectCategory = "speed" | "motion" | "light" | "style" | "decor" | "color";

export interface CatalogEntry {
  id: string;
  category: EffectCategory;
  effect: LayerEffect;
  /** Durée d'un effet bref : il marque un changement. Sans elle, l'effet couvre 2 s. */
  punch?: number;
}

const entry = (category: EffectCategory, effect: LayerEffect, punch?: number): CatalogEntry => ({
  id: effect.kind === "preset" ? effect.preset : effect.kind,
  category,
  effect,
  punch,
});

const preset = (category: EffectCategory, name: Preset, strength: number, punch?: number) =>
  entry(category, { kind: "preset", preset: name, strength }, punch);

/** Tous les effets proposés, rangés par famille (les filtres de couleur s'y ajoutent). */
export const CATALOG: CatalogEntry[] = [
  entry("speed", { kind: "speed", factor: 0.5 }),
  entry("speed", { kind: "freeze" }, 1),
  entry("motion", { kind: "zoom", scale: 1.5, x: 0.5, y: 0.5 }),
  preset("motion", "punch", 0.5, 0.4),
  entry("motion", { kind: "shake", intensity: 3 }, 0.5),
  preset("motion", "heartbeat", 0.5),
  preset("motion", "bounce", 0.5, 1),
  entry("light", { kind: "flash", strength: 0.9 }, 0.3),
  entry("light", { kind: "lightning", x: 0.5 }, 0.4),
  preset("light", "strobe", 0.7, 0.6),
  preset("light", "fadeIn", 1, 0.6),
  preset("light", "fadeOut", 1, 0.6),
  preset("light", "whiteOut", 1, 0.5),
  preset("style", "glitch", 0.5, 0.5),
  preset("style", "vhs", 0.5),
  preset("style", "cinema", 0.5),
  preset("style", "neon", 0.5),
  entry("style", { kind: "blur", radius: 8 }),
  preset("decor", "snow", 0.5),
  preset("decor", "rain", 0.5),
  preset("decor", "confetti", 0.5),
  preset("decor", "bubbles", 0.4),
  preset("decor", "hearts", 0.4),
  preset("decor", "sparkles", 0.4),
];

/** Un nouveau calque : à l'instant `at` du clip s'il est donné (la tête de lecture). Sinon un effet
 * bref se cale là où commence le premier calque durable (le changement de style) ou au milieu, et
 * un effet durable se pose sur les dernières secondes. */
export function createLayer(
  { effect, punch }: Pick<CatalogEntry, "effect" | "punch">,
  clipDuration: number,
  others: VideoLayer[] = [],
  at?: number,
): VideoLayer {
  const wanted = Math.min(punch ?? 2, clipDuration);
  let start: number;
  if (at !== undefined && at > 0 && at < clipDuration - MIN_LAYER_DURATION) {
    start = at;
  } else if (punch === undefined) {
    start = clipDuration - wanted;
  } else {
    const changes = others.filter((l) => l.start > 0 && l.duration >= 1).map((l) => l.start);
    start = Math.min(changes.length > 0 ? Math.min(...changes) : clipDuration / 2, clipDuration - wanted);
  }
  start = Math.max(0, start);
  return {
    id: crypto.randomUUID(),
    start,
    duration: Math.min(wanted, clipDuration - start),
    effect: { ...effect },
  };
}

/** (décalage x %, décalage y %, agrandissement) d'un effet, `t` secondes après son début. */
function presetMotion(name: Preset, s: number, t: number, duration: number): [number, number, number] {
  const TAU = 2 * Math.PI;
  switch (name) {
    case "punch":
      return [0, 0, 1 + 0.5 * s * Math.max(0, Math.sin((Math.PI * t) / duration))];
    case "heartbeat":
      return [0, 0, 1 + 0.2 * s * Math.max(0, Math.sin(TAU * 2 * t))];
    case "bounce": {
      const a = 8 * s;
      return [0, -a * Math.abs(Math.sin(TAU * 1.5 * t)), 1 + (2 * a) / 100];
    }
    case "glitch":
      return [(random(stepOf(t, 0.07) * 31 + 1) - 0.5) * 6 * s, 0, 1 + 0.06 * s];
    default:
      return [0, 0, 1];
  }
}

const stepOf = (t: number, seconds: number) => Math.max(0, Math.floor(t / seconds + EPS));
const frac = (v: number) => v - Math.floor(v);

/** Une forme dessinée par-dessus la vidéo, en fractions de la boîte. */
export interface Shape {
  points: [number, number][];
  color: [number, number, number];
  alpha: number;
  /** Trait de cette largeur (unités du modèle) ; `null` : surface pleine. */
  width: number | null;
}

const WHITE: Shape["color"] = [255, 255, 255];
const BLACK: Shape["color"] = [0, 0, 0];
const rect = (y: number, height: number, color: Shape["color"], alpha: number): Shape => ({
  points: [
    [0, y],
    [1, y],
    [1, y + height],
    [0, y + height],
  ],
  color,
  alpha,
  width: null,
});

/** Les dessins des effets actifs à `t`, pour une boîte de proportions `aspect` (largeur/hauteur). */
export function presetShapes(layers: VideoLayer[] | undefined, t: number, clipDuration: number, aspect: number) {
  const at = Math.max(0, Math.min(t, clipDuration - 1e-3));
  return (layers ?? []).flatMap((layer) =>
    layer.effect.kind === "preset" && covers(layer, at)
      ? shapesOf(layer.effect.preset, clamp(layer.effect.strength, 0, 1), at - layer.start, layer.duration, aspect)
      : [],
  );
}

type Pt = [number, number];
type Color = Shape["color"];

/** Mélangeur d'entiers (0-1) : des numéros consécutifs donnent des tirages sans lien entre eux. */
const hash = (n: number) => {
  let x = n >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
};
const dot = (x: number, y: number, width: number, color: Color, alpha: number): Shape => ({
  points: [
    [x, y],
    [x + 1e-4, y],
  ],
  color,
  alpha,
  width,
});
/** Un point lumineux : trois disques emboîtés, le plus large est le plus transparent. */
const glowDot = (x: number, y: number, width: number, color: Color, alpha: number) => [
  dot(x, y, width * 3, color, alpha * 0.12),
  dot(x, y, width * 1.8, color, alpha * 0.25),
  dot(x, y, width, color, alpha),
];
const line = (a: Pt, b: Pt, width: number, color: Color, alpha: number): Shape => ({
  points: [a, b],
  color,
  alpha,
  width,
});
/** Le contour `pts` (unités de largeur) tourné de `angle`, à l'échelle `scale`, centré en (cx, cy). */
const place = (cx: number, cy: number, pts: Pt[], angle: number, scale: number, aspect: number): Pt[] => {
  const c = Math.cos(angle);
  const sn = Math.sin(angle);
  return pts.map(([px, py]): Pt => [cx + (px * c - py * sn) * scale, cy + (px * sn + py * c) * scale * aspect]);
};
const closed = (pts: Pt[]): Pt[] => [...pts, pts[0]];
const fade = (y: number) => clamp(Math.min(y, 1 - y) / 0.1, 0, 1);
const shade = (c: Color, f: number): Color => [Math.round(c[0] * f), Math.round(c[1] * f), Math.round(c[2] * f)];
const CIRCLE: Pt[] = Array.from({ length: 29 }, (_, k): Pt => [
  Math.cos((2 * Math.PI * k) / 28),
  Math.sin((2 * Math.PI * k) / 28),
]);
const HEART: Pt[] = Array.from({ length: 24 }, (_, k): Pt => {
  const a = (2 * Math.PI * k) / 24;
  const hy = 13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a);
  return [(16 * Math.sin(a) * Math.sin(a) * Math.sin(a)) / 17, -hy / 17];
});
const STAR: Pt[] = Array.from({ length: 8 }, (_, k): Pt => {
  const a = (2 * Math.PI * k) / 8;
  const radius = k % 2 === 0 ? 1 : 0.16;
  return [radius * Math.cos(a), radius * Math.sin(a)];
});
const RAIN: Color = [190, 215, 255];
const SPARK: Color = [255, 244, 205];
const HEART_COLORS: Color[] = [
  [255, 70, 110],
  [255, 110, 150],
  [240, 50, 90],
];
const CONFETTI: Color[] = [
  [255, 70, 90],
  [255, 196, 40],
  [60, 210, 120],
  [60, 150, 255],
  [190, 100, 255],
  [255, 130, 40],
];

function shapesOf(name: Preset, s: number, t: number, duration: number, aspect: number): Shape[] {
  const TAU = 2 * Math.PI;
  const progress = clamp(t / duration, 0, 1);
  const count = (base: number, per: number) => Math.round(base + per * s);
  // Chaque particule tire ses propres nombres (0-1) : `r(k)` est stable d'une image à l'autre.
  const particles = (n: number, draw: (r: (k: number) => number) => Shape[]) =>
    Array.from({ length: n }, (_, i) => draw((k) => hash(i * 16 + k + 1))).flat();

  switch (name) {
    case "punch":
    case "heartbeat":
    case "bounce":
      return [];
    case "strobe":
      return stepOf(t, 0.08) % 2 === 0 ? [rect(0, 1, WHITE, s)] : [];
    case "fadeIn":
      return [rect(0, 1, BLACK, s * (1 - progress))];
    case "fadeOut":
      return [rect(0, 1, BLACK, s * progress)];
    case "whiteOut":
      return [rect(0, 1, WHITE, s * progress)];
    case "glitch": {
      const step = stepOf(t, 0.07);
      return Array.from({ length: 6 }, (_, i) => {
        const seed = step * 31 + 2 + i * 3;
        const height = 0.01 + random(seed + 1) * 0.05;
        return rect(random(seed), height, i % 2 === 0 ? [0, 255, 255] : [255, 0, 255], 0.15 + 0.35 * s);
      });
    }
    case "vhs": {
      const lines = Array.from({ length: 40 }, (_, i): Shape => {
        const y = (i + 0.5) / 40;
        return {
          points: [
            [0, y],
            [1, y],
          ],
          color: BLACK,
          alpha: 0.6 * s,
          width: 3,
        };
      });
      return [...lines, rect(frac(t * 0.5), 0.08, WHITE, 0.3 * s)];
    }
    case "cinema": {
      // Les bandes entrent en 0,2 s.
      const height = 0.24 * s * Math.min(1, t / 0.2);
      return [rect(0, height, BLACK, 1), rect(1 - height, height, BLACK, 1)];
    }
    case "neon": {
      const colors: Shape["color"][] = [
        [255, 40, 200],
        [40, 220, 255],
        [255, 230, 60],
      ];
      return [
        {
          points: [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
            [0, 0],
          ],
          color: colors[stepOf(t, 0.15) % 3],
          alpha: 0.9,
          width: 8 + 30 * s,
        },
      ];
    }
    case "snow":
      // Trois plans : les flocons proches sont gros, rapides et lumineux, les lointains petits et pâles.
      return particles(count(24, 90), (r) => {
        const d = r(7);
        const x = r(1) + (0.012 + 0.02 * r(3)) * Math.sin(TAU * ((0.3 + 0.3 * r(4)) * t + r(5)));
        const y = frac(r(2) + t * (0.035 + 0.09 * d));
        return glowDot(x, y, 2.5 + 9 * d, WHITE, (0.45 + 0.5 * d) * fade(y));
      });
    case "rain": {
      const tint = rect(0, 1, [15, 25, 55], 0.18 * s);
      const streaks = particles(count(30, 110), (r) => {
        const d = r(7);
        const length = 0.04 + 0.07 * d;
        const fall = r(2) + t * (0.9 + 1.1 * d);
        const y = frac(fall);
        const x = frac(r(1) - (0.18 * fall) / aspect);
        const width = 1.6 + 2.2 * d;
        const alpha = 0.3 + 0.45 * d;
        const head: Pt = [x, y];
        const slant = (k: number): Pt => [x + (0.18 * length * k) / aspect, y - length * k];
        return [line(slant(1), head, width, RAIN, alpha * 0.45), line(slant(0.45), head, width * 1.15, RAIN, alpha)];
      });
      return [tint, ...streaks];
    }
    case "confetti":
      return particles(count(20, 70), (r) => {
        const y = frac(r(2) + t * (0.12 + 0.2 * r(4)));
        const x = r(1) + 0.03 * Math.sin(TAU * ((0.4 + 0.5 * r(3)) * t + r(5)));
        // Le papier se retourne : sa hauteur suit un cosinus, sa teinte aussi.
        const flip = Math.cos(TAU * ((0.6 + 1.2 * r(6)) * t + r(3)));
        const angle = TAU * (r(5) + t * (0.2 + 0.4 * r(4)));
        const size = 0.009 + 0.009 * r(7);
        const paper: Pt[] = [
          [-1, -0.55 * flip],
          [1, -0.55 * flip],
          [1, 0.55 * flip],
          [-1, 0.55 * flip],
        ];
        const color = shade(CONFETTI[Math.min(5, Math.floor(r(8) * 6))], 0.65 + 0.35 * Math.abs(flip));
        return [{ points: place(x, y, paper, angle, size, aspect), color, alpha: fade(y), width: null }];
      });
    case "bubbles":
      return particles(count(12, 40), (r) => {
        const d = r(7);
        const size = 0.012 + 0.03 * d;
        const x = r(1) + 0.02 * Math.sin(TAU * ((0.5 + 0.4 * r(4)) * t + r(3)));
        const y = 1 - frac(r(2) + t * (0.05 + 0.08 * d));
        const f = fade(y);
        const ring = place(x, y, CIRCLE, 0, size, aspect);
        return [
          { points: ring, color: [170, 220, 255], alpha: 0.07 * f, width: null },
          { points: ring, color: [210, 235, 255], alpha: 0.55 * f, width: 2 },
          dot(x - 0.4 * size, y - 0.4 * size * aspect, size * 200, WHITE, 0.8 * f),
          dot(x + 0.45 * size, y + 0.45 * size * aspect, size * 100, WHITE, 0.3 * f),
        ];
      });
    case "hearts":
      return particles(count(6, 22), (r) => {
        const d = r(7);
        const size = 0.018 + 0.03 * d;
        const x = r(1) + 0.025 * Math.sin(TAU * ((0.4 + 0.4 * r(4)) * t + r(3)));
        const y = 1 - frac(r(2) + t * (0.06 + 0.08 * d));
        const tilt = 0.35 * Math.sin(TAU * (0.5 * t + r(5)));
        const f = fade(y);
        const color = HEART_COLORS[Math.min(2, Math.floor(r(6) * 3))];
        const body = place(x, y, HEART, tilt, size, aspect);
        return [
          { points: closed(body), color, alpha: 0.2 * f, width: size * 260 },
          { points: body, color, alpha: 0.95 * f, width: null },
          {
            points: place(x - 0.3 * size, y - 0.3 * size * aspect, HEART, tilt, size * 0.3, aspect),
            color: WHITE,
            alpha: 0.35 * f,
            width: null,
          },
        ];
      });
    case "sparkles":
      return particles(count(10, 40), (r) => {
        const d = r(7);
        const wave = 0.5 + 0.5 * Math.sin(TAU * ((0.4 + 0.8 * r(4)) * t + r(3)));
        const twinkle = wave * wave;
        const size = (0.01 + 0.022 * d) * (0.3 + 0.7 * twinkle);
        const x = r(1) + 0.01 * Math.sin(TAU * (0.2 * t + r(5)));
        const y = r(2);
        return [
          dot(x, y, size * 900, SPARK, 0.12 * twinkle),
          dot(x, y, size * 500, SPARK, 0.25 * twinkle),
          { points: place(x, y, STAR, 0, size, aspect), color: SPARK, alpha: twinkle, width: null },
        ];
      });
  }
}

/** Change la durée d'un calque ; un calque qui finissait avec le clip finit toujours avec lui. */
export function withDuration(layer: VideoLayer, duration: number, clipDuration: number): VideoLayer {
  const atEnd = Math.abs(layer.start + layer.duration - clipDuration) < 0.01;
  return { ...layer, duration, start: atEnd ? Math.max(0, clipDuration - duration) : layer.start };
}

/** Répartit les calques entre les deux moitiés d'un clip coupé à `cut` secondes. */
export function splitLayers(layers: VideoLayer[], cut: number): [VideoLayer[], VideoLayer[]] {
  const left: VideoLayer[] = [];
  const right: VideoLayer[] = [];
  for (const layer of layers) {
    const end = layer.start + layer.duration;
    if (layer.start < cut - EPS) left.push({ ...layer, duration: Math.min(end, cut) - layer.start });
    if (end > cut + EPS) {
      const start = Math.max(0, layer.start - cut);
      right.push({ ...layer, start, duration: end - cut - start });
    }
  }
  return [left, right];
}
