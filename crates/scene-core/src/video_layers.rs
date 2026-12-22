//! Calques d'effet liés à une vidéo posée dans une scène : chacun agit sur une plage de temps du
//! clip (vitesse, filtre de couleur, zoom, flou). Les temps sont relatifs au début du clip, les
//! calques le suivent donc quand on le déplace. Sa durée sur la timeline ne change jamais : un
//! ralenti consomme moins de source. Même logique que `src/lib/videoLayers.ts` (cas partagés dans
//! `video_layers_cases.json`).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct VideoLayer {
    pub id: String,
    /// Secondes depuis le début du clip.
    pub start: f64,
    /// Secondes sur la timeline.
    pub duration: f64,
    pub effect: LayerEffect,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum LayerEffect {
    /// Multiplie la vitesse du clip (0.5 = deux fois plus lent).
    Speed { factor: f64 },
    /// Remplace le filtre de couleur du clip (`video_fx::filters`).
    Color { filter: String },
    /// Agrandit l'image autour du point (`x`, `y`), en fractions (0-1) de la boîte.
    Zoom { scale: f64, x: f64, y: f64 },
    /// Rayon dans l'unité des longueurs du modèle (millièmes de la largeur du canvas).
    Blur { radius: f64 },
    /// L'image tremble ; `intensity` : amplitude en % de la boîte.
    Shake { intensity: f64 },
    /// Éclat blanc qui s'estompe sur la durée du calque ; `strength` : opacité de départ (0-1).
    Flash { strength: f64 },
    /// Éclair dessiné, qui clignote ; `x` : position horizontale (0-1).
    Lightning { x: f64 },
    /// Arrêt sur image : la source n'avance plus (et son son se tait).
    Freeze,
    /// Effet prêt à l'emploi ; `strength` : intensité (0.1-1).
    Preset { preset: Preset, strength: f64 },
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum Preset {
    Punch,
    Heartbeat,
    Bounce,
    Strobe,
    FadeIn,
    FadeOut,
    WhiteOut,
    Glitch,
    Vhs,
    Cinema,
    Neon,
    Snow,
    Rain,
    Confetti,
    Bubbles,
    Hearts,
    Sparkles,
}

/// Une forme dessinée par-dessus la vidéo, en fractions (0-1) de la boîte.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Shape {
    pub points: Vec<(f64, f64)>,
    pub color: [u8; 3],
    pub alpha: f64,
    /// Trait de cette largeur (unités du modèle, bouts ronds) ; `None` : surface pleine.
    pub width: Option<f64>,
}

/// Les effets à l'image à un instant donné : à effet identique, le dernier calque l'emporte.
#[derive(Debug, Clone, PartialEq)]
pub struct ActiveEffects<'a> {
    pub color_filter: Option<&'a str>,
    /// (échelle, x, y).
    pub zoom: (f64, f64, f64),
    pub blur: f64,
    /// Secousse : (décalage x, décalage y) en % de la boîte et agrandissement qui cache les bords.
    pub shake: (f64, f64, f64),
    /// Opacité du voile blanc (0-1).
    pub flash: f64,
    /// Éclair affiché : (position horizontale, variante du tracé).
    pub bolt: Option<(f64, u32)>,
}

impl ActiveEffects<'_> {
    /// Zoom puis secousse, en un seul (échelle, décalage x %, décalage y %) autour du centre.
    pub fn motion(&self) -> (f64, f64, f64) {
        let (zoom, x, y) = self.zoom;
        let (dx, dy, grow) = self.shake;
        (
            zoom * grow,
            grow * (0.5 - x) * (zoom - 1.0) * 100.0 + dx,
            grow * (0.5 - y) * (zoom - 1.0) * 100.0 + dy,
        )
    }
}

/// Décalage et agrandissement d'une secousse, `t` secondes après son début.
fn shake_at(intensity: f64, t: f64) -> (f64, f64, f64) {
    use std::f64::consts::TAU;
    let amplitude = intensity.clamp(0.0, 20.0);
    (
        amplitude * (TAU * 13.0 * t).sin(),
        amplitude * (TAU * 17.0 * t + 1.3).sin(),
        1.0 + 2.0 * amplitude / 100.0,
    )
}

/// Suite pseudo-aléatoire reproductible (0-1), la même dans l'aperçu.
fn random(n: u32) -> f64 {
    f64::from(n.wrapping_mul(2_654_435_761).wrapping_add(12_345)) / 4_294_967_296.0
}

/// Le tracé d'un éclair, en fractions de la boîte : le trait principal et une branche.
pub fn bolt_paths(x: f64, variant: u32) -> [Vec<(f64, f64)>; 2] {
    let seed = variant.wrapping_mul(16);
    let main: Vec<(f64, f64)> = (0..9)
        .map(|i| {
            let offset = if i == 0 {
                0.0
            } else {
                (random(seed.wrapping_add(i)) - 0.5) * 0.18
            };
            (x + offset, f64::from(i) / 8.0)
        })
        .collect();
    let mut branch = vec![main[3]];
    for i in 1..3 {
        let (px, py) = branch[branch.len() - 1];
        branch.push((
            px + (random(seed.wrapping_add(9 + i)) - 0.2) * 0.14,
            py + 0.09,
        ));
    }
    [main, branch]
}

const EPS: f64 = 1e-6;
const MIN_SPEED: f64 = 0.1;
const MAX_SPEED: f64 = 4.0;
pub const MAX_ZOOM: f64 = 4.0;

fn covers(layer: &VideoLayer, t: f64) -> bool {
    t >= layer.start - EPS && t < layer.start + layer.duration - EPS
}

/// Les effets à `t` secondes du début d'un clip long de `clip_duration`.
pub fn effects_at(layers: &[VideoLayer], t: f64, clip_duration: f64) -> ActiveEffects<'_> {
    // La toute dernière image garde les effets posés à la fin du clip.
    let t = t.min(clip_duration - 1e-3).max(0.0);
    // Mouvements des effets prêts à l'emploi : ils se cumulent.
    let (mut move_x, mut move_y, mut grow) = (0.0, 0.0, 1.0);
    let mut active = ActiveEffects {
        color_filter: None,
        zoom: (1.0, 0.5, 0.5),
        blur: 0.0,
        shake: (0.0, 0.0, 1.0),
        flash: 0.0,
        bolt: None,
    };
    for layer in layers.iter().filter(|l| covers(l, t)) {
        match &layer.effect {
            LayerEffect::Speed { .. } | LayerEffect::Freeze => {}
            LayerEffect::Preset { preset, strength } => {
                let (x, y, scale) = preset_motion(
                    *preset,
                    strength.clamp(0.0, 1.0),
                    t - layer.start,
                    layer.duration,
                );
                move_x += x;
                move_y += y;
                grow *= scale;
            }
            LayerEffect::Color { filter } => active.color_filter = Some(filter),
            LayerEffect::Zoom { scale, x, y } => {
                active.zoom = (
                    scale.clamp(1.0, MAX_ZOOM),
                    x.clamp(0.0, 1.0),
                    y.clamp(0.0, 1.0),
                )
            }
            LayerEffect::Blur { radius } => active.blur = radius.max(0.0),
            LayerEffect::Shake { intensity } => {
                active.shake = shake_at(*intensity, t - layer.start)
            }
            LayerEffect::Flash { strength } => {
                let left = 1.0 - (t - layer.start) / layer.duration;
                active.flash = active.flash.max(strength.clamp(0.0, 1.0) * left);
            }
            LayerEffect::Lightning { x } => {
                // Le tracé change toutes les 80 ms, avec un éclat une fois sur deux.
                let variant = ((t - layer.start) / 0.08 + EPS).floor().max(0.0) as u32;
                active.bolt = Some((x.clamp(0.0, 1.0), variant));
                let glow = if variant.is_multiple_of(2) {
                    0.35
                } else {
                    0.05
                };
                active.flash = active.flash.max(glow);
            }
        }
    }
    let (x, y, scale) = active.shake;
    active.shake = (x + move_x, y + move_y, scale * grow);
    active
}

/// (décalage x %, décalage y %, agrandissement) d'un effet, `t` secondes après son début.
fn preset_motion(preset: Preset, s: f64, t: f64, duration: f64) -> (f64, f64, f64) {
    use std::f64::consts::{PI, TAU};
    match preset {
        Preset::Punch => (0.0, 0.0, 1.0 + 0.5 * s * (PI * t / duration).sin().max(0.0)),
        Preset::Heartbeat => (0.0, 0.0, 1.0 + 0.2 * s * (TAU * 2.0 * t).sin().max(0.0)),
        Preset::Bounce => {
            let a = 8.0 * s;
            (0.0, -a * (TAU * 1.5 * t).sin().abs(), 1.0 + 2.0 * a / 100.0)
        }
        Preset::Glitch => {
            let step = step_of(t, 0.07);
            (
                (random(step.wrapping_mul(31).wrapping_add(1)) - 0.5) * 6.0 * s,
                0.0,
                1.0 + 0.06 * s,
            )
        }
        _ => (0.0, 0.0, 1.0),
    }
}

fn step_of(t: f64, seconds: f64) -> u32 {
    (t / seconds + EPS).floor().max(0.0) as u32
}

fn frac(v: f64) -> f64 {
    v - v.floor()
}

fn rect(y: f64, height: f64, color: [u8; 3], alpha: f64) -> Shape {
    Shape {
        points: vec![(0.0, y), (1.0, y), (1.0, y + height), (0.0, y + height)],
        color,
        alpha,
        width: None,
    }
}

type Random<'a> = &'a dyn Fn(u32) -> f64;

const WHITE: [u8; 3] = [255, 255, 255];
const BLACK: [u8; 3] = [0, 0, 0];

/// Les dessins des effets actifs à `t`, pour une boîte de proportions `aspect` (largeur/hauteur).
pub fn preset_shapes(layers: &[VideoLayer], t: f64, clip_duration: f64, aspect: f64) -> Vec<Shape> {
    let t = t.min(clip_duration - 1e-3).max(0.0);
    layers
        .iter()
        .filter(|l| covers(l, t))
        .flat_map(|layer| match layer.effect {
            LayerEffect::Preset { preset, strength } => shapes_of(
                preset,
                strength.clamp(0.0, 1.0),
                t - layer.start,
                layer.duration,
                aspect,
            ),
            _ => Vec::new(),
        })
        .collect()
}

type Pt = (f64, f64);
type Color = [u8; 3];

/// Mélangeur d'entiers (0-1) : des numéros consécutifs donnent des tirages sans lien entre eux.
fn hash(n: u32) -> f64 {
    let mut x = n;
    x ^= x >> 16;
    x = x.wrapping_mul(0x7feb_352d);
    x ^= x >> 15;
    x = x.wrapping_mul(0x846c_a68b);
    x ^= x >> 16;
    f64::from(x) / 4_294_967_296.0
}

fn dot(x: f64, y: f64, width: f64, color: Color, alpha: f64) -> Shape {
    Shape {
        points: vec![(x, y), (x + 1e-4, y)],
        color,
        alpha,
        width: Some(width),
    }
}

/// Un point lumineux : trois disques emboîtés, le plus large est le plus transparent.
fn glow_dot(x: f64, y: f64, width: f64, color: Color, alpha: f64) -> Vec<Shape> {
    vec![
        dot(x, y, width * 3.0, color, alpha * 0.12),
        dot(x, y, width * 1.8, color, alpha * 0.25),
        dot(x, y, width, color, alpha),
    ]
}

fn line(a: Pt, b: Pt, width: f64, color: Color, alpha: f64) -> Shape {
    Shape {
        points: vec![a, b],
        color,
        alpha,
        width: Some(width),
    }
}

/// Le contour `pts` (unités de largeur) tourné de `angle`, à l'échelle `scale`, centré en (cx, cy).
fn place(cx: f64, cy: f64, pts: &[Pt], angle: f64, scale: f64, aspect: f64) -> Vec<Pt> {
    let (sn, c) = angle.sin_cos();
    pts.iter()
        .map(|(px, py)| {
            (
                cx + (px * c - py * sn) * scale,
                cy + (px * sn + py * c) * scale * aspect,
            )
        })
        .collect()
}

fn closed(mut pts: Vec<Pt>) -> Vec<Pt> {
    pts.push(pts[0]);
    pts
}

fn fade(y: f64) -> f64 {
    (y.min(1.0 - y) / 0.1).clamp(0.0, 1.0)
}

fn shade(c: Color, f: f64) -> Color {
    c.map(|v| (f64::from(v) * f).round() as u8)
}

fn circle_points() -> Vec<Pt> {
    (0..=28)
        .map(|k| {
            let a = std::f64::consts::TAU * f64::from(k) / 28.0;
            (a.cos(), a.sin())
        })
        .collect()
}

fn heart_points() -> Vec<Pt> {
    (0..24)
        .map(|k| {
            let a = std::f64::consts::TAU * f64::from(k) / 24.0;
            let hy =
                13.0 * a.cos() - 5.0 * (2.0 * a).cos() - 2.0 * (3.0 * a).cos() - (4.0 * a).cos();
            (16.0 * a.sin() * a.sin() * a.sin() / 17.0, -hy / 17.0)
        })
        .collect()
}

fn star_points() -> Vec<Pt> {
    (0..8)
        .map(|k| {
            let a = std::f64::consts::TAU * f64::from(k) / 8.0;
            let radius = if k % 2 == 0 { 1.0 } else { 0.16 };
            (radius * a.cos(), radius * a.sin())
        })
        .collect()
}

fn particles(n: u32, draw: &dyn Fn(Random) -> Vec<Shape>) -> Vec<Shape> {
    (0..n)
        .flat_map(|i| draw(&|k| hash(i * 16 + k + 1)))
        .collect()
}

const RAIN: Color = [190, 215, 255];
const SPARK: Color = [255, 244, 205];
const HEART_COLORS: [Color; 3] = [[255, 70, 110], [255, 110, 150], [240, 50, 90]];
const CONFETTI: [Color; 6] = [
    [255, 70, 90],
    [255, 196, 40],
    [60, 210, 120],
    [60, 150, 255],
    [190, 100, 255],
    [255, 130, 40],
];

fn shapes_of(preset: Preset, s: f64, t: f64, duration: f64, aspect: f64) -> Vec<Shape> {
    use std::f64::consts::TAU;
    let progress = (t / duration).clamp(0.0, 1.0);
    let count = |base: f64, per: f64| (base + per * s).round() as u32;
    match preset {
        Preset::Punch | Preset::Heartbeat | Preset::Bounce => Vec::new(),
        Preset::Strobe => {
            if step_of(t, 0.08).is_multiple_of(2) {
                vec![rect(0.0, 1.0, WHITE, s)]
            } else {
                Vec::new()
            }
        }
        Preset::FadeIn => vec![rect(0.0, 1.0, BLACK, s * (1.0 - progress))],
        Preset::FadeOut => vec![rect(0.0, 1.0, BLACK, s * progress)],
        Preset::WhiteOut => vec![rect(0.0, 1.0, WHITE, s * progress)],
        Preset::Glitch => {
            let step = step_of(t, 0.07);
            (0..6u32)
                .map(|i| {
                    let seed = step.wrapping_mul(31).wrapping_add(2 + i * 3);
                    let color = if i % 2 == 0 {
                        [0, 255, 255]
                    } else {
                        [255, 0, 255]
                    };
                    let height = 0.01 + random(seed.wrapping_add(1)) * 0.05;
                    rect(random(seed), height, color, 0.15 + 0.35 * s)
                })
                .collect()
        }
        Preset::Vhs => {
            let mut lines: Vec<Shape> = (0..40)
                .map(|i| {
                    let y = (f64::from(i) + 0.5) / 40.0;
                    Shape {
                        points: vec![(0.0, y), (1.0, y)],
                        color: BLACK,
                        alpha: 0.6 * s,
                        width: Some(3.0),
                    }
                })
                .collect();
            lines.push(rect(frac(t * 0.5), 0.08, WHITE, 0.3 * s));
            lines
        }
        Preset::Cinema => {
            // Les bandes entrent en 0,2 s.
            let height = 0.24 * s * (t / 0.2).min(1.0);
            vec![
                rect(0.0, height, BLACK, 1.0),
                rect(1.0 - height, height, BLACK, 1.0),
            ]
        }
        Preset::Neon => {
            let colors = [[255, 40, 200], [40, 220, 255], [255, 230, 60]];
            vec![Shape {
                points: vec![(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0), (0.0, 0.0)],
                color: colors[(step_of(t, 0.15) % 3) as usize],
                alpha: 0.9,
                width: Some(8.0 + 30.0 * s),
            }]
        }
        Preset::Snow => particles(count(24.0, 90.0), &|r| {
            // Trois plans : les flocons proches sont gros, rapides et lumineux.
            let d = r(7);
            let x = r(1) + (0.012 + 0.02 * r(3)) * (TAU * ((0.3 + 0.3 * r(4)) * t + r(5))).sin();
            let y = frac(r(2) + t * (0.035 + 0.09 * d));
            glow_dot(x, y, 2.5 + 9.0 * d, WHITE, (0.45 + 0.5 * d) * fade(y))
        }),
        Preset::Rain => {
            let mut shapes = vec![rect(0.0, 1.0, [15, 25, 55], 0.18 * s)];
            shapes.extend(particles(count(30.0, 110.0), &|r| {
                let d = r(7);
                let length = 0.04 + 0.07 * d;
                let fall = r(2) + t * (0.9 + 1.1 * d);
                let y = frac(fall);
                let x = frac(r(1) - (0.18 * fall) / aspect);
                let width = 1.6 + 2.2 * d;
                let alpha = 0.3 + 0.45 * d;
                let slant = |k: f64| (x + (0.18 * length * k) / aspect, y - length * k);
                vec![
                    line(slant(1.0), (x, y), width, RAIN, alpha * 0.45),
                    line(slant(0.45), (x, y), width * 1.15, RAIN, alpha),
                ]
            }));
            shapes
        }
        Preset::Confetti => particles(count(20.0, 70.0), &|r| {
            let y = frac(r(2) + t * (0.12 + 0.2 * r(4)));
            let x = r(1) + 0.03 * (TAU * ((0.4 + 0.5 * r(3)) * t + r(5))).sin();
            // Le papier se retourne : sa hauteur suit un cosinus, sa teinte aussi.
            let flip = (TAU * ((0.6 + 1.2 * r(6)) * t + r(3))).cos();
            let angle = TAU * (r(5) + t * (0.2 + 0.4 * r(4)));
            let size = 0.009 + 0.009 * r(7);
            let paper = [
                (-1.0, -0.55 * flip),
                (1.0, -0.55 * flip),
                (1.0, 0.55 * flip),
                (-1.0, 0.55 * flip),
            ];
            let color = shade(
                CONFETTI[((r(8) * 6.0).floor() as usize).min(5)],
                0.65 + 0.35 * flip.abs(),
            );
            vec![Shape {
                points: place(x, y, &paper, angle, size, aspect),
                color,
                alpha: fade(y),
                width: None,
            }]
        }),
        Preset::Bubbles => {
            let circle = circle_points();
            particles(count(12.0, 40.0), &|r| {
                let d = r(7);
                let size = 0.012 + 0.03 * d;
                let x = r(1) + 0.02 * (TAU * ((0.5 + 0.4 * r(4)) * t + r(3))).sin();
                let y = 1.0 - frac(r(2) + t * (0.05 + 0.08 * d));
                let f = fade(y);
                let ring = place(x, y, &circle, 0.0, size, aspect);
                vec![
                    Shape {
                        points: ring.clone(),
                        color: [170, 220, 255],
                        alpha: 0.07 * f,
                        width: None,
                    },
                    Shape {
                        points: ring,
                        color: [210, 235, 255],
                        alpha: 0.55 * f,
                        width: Some(2.0),
                    },
                    dot(
                        x - 0.4 * size,
                        y - 0.4 * size * aspect,
                        size * 200.0,
                        WHITE,
                        0.8 * f,
                    ),
                    dot(
                        x + 0.45 * size,
                        y + 0.45 * size * aspect,
                        size * 100.0,
                        WHITE,
                        0.3 * f,
                    ),
                ]
            })
        }
        Preset::Hearts => {
            let heart = heart_points();
            particles(count(6.0, 22.0), &|r| {
                let d = r(7);
                let size = 0.018 + 0.03 * d;
                let x = r(1) + 0.025 * (TAU * ((0.4 + 0.4 * r(4)) * t + r(3))).sin();
                let y = 1.0 - frac(r(2) + t * (0.06 + 0.08 * d));
                let tilt = 0.35 * (TAU * (0.5 * t + r(5))).sin();
                let f = fade(y);
                let color = HEART_COLORS[((r(6) * 3.0).floor() as usize).min(2)];
                let body = place(x, y, &heart, tilt, size, aspect);
                vec![
                    Shape {
                        points: closed(body.clone()),
                        color,
                        alpha: 0.2 * f,
                        width: Some(size * 260.0),
                    },
                    Shape {
                        points: body,
                        color,
                        alpha: 0.95 * f,
                        width: None,
                    },
                    Shape {
                        points: place(
                            x - 0.3 * size,
                            y - 0.3 * size * aspect,
                            &heart,
                            tilt,
                            size * 0.3,
                            aspect,
                        ),
                        color: WHITE,
                        alpha: 0.35 * f,
                        width: None,
                    },
                ]
            })
        }
        Preset::Sparkles => {
            let star = star_points();
            particles(count(10.0, 40.0), &|r| {
                let d = r(7);
                let wave = 0.5 + 0.5 * (TAU * ((0.4 + 0.8 * r(4)) * t + r(3))).sin();
                let twinkle = wave * wave;
                let size = (0.01 + 0.022 * d) * (0.3 + 0.7 * twinkle);
                let x = r(1) + 0.01 * (TAU * (0.2 * t + r(5))).sin();
                let y = r(2);
                vec![
                    dot(x, y, size * 900.0, SPARK, 0.12 * twinkle),
                    dot(x, y, size * 500.0, SPARK, 0.25 * twinkle),
                    Shape {
                        points: place(x, y, &star, 0.0, size, aspect),
                        color: SPARK,
                        alpha: twinkle,
                        width: None,
                    },
                ]
            })
        }
    }
}

fn clip_speed(base: f64) -> f64 {
    if base > 0.01 {
        base
    } else {
        1.0
    }
}

/// Vitesse de lecture à `t` secondes du début du clip.
pub fn speed_at(base: f64, layers: &[VideoLayer], t: f64) -> f64 {
    // L'arrêt sur image l'emporte sur toute vitesse.
    if layers
        .iter()
        .any(|l| l.effect == LayerEffect::Freeze && covers(l, t))
    {
        return 0.0;
    }
    let factor = layers
        .iter()
        .rev()
        .filter(|l| covers(l, t))
        .find_map(|l| match l.effect {
            LayerEffect::Speed { factor } => Some(factor),
            _ => None,
        });
    match factor {
        Some(f) => (clip_speed(base) * f).clamp(MIN_SPEED, MAX_SPEED),
        None => clip_speed(base),
    }
}

/// Les instants où la vitesse peut changer, croissants, à partir de 0.
fn speed_bounds(layers: &[VideoLayer]) -> Vec<f64> {
    let mut bounds = vec![0.0];
    for layer in layers {
        if matches!(
            layer.effect,
            LayerEffect::Speed { .. } | LayerEffect::Freeze
        ) {
            bounds.extend([layer.start, layer.start + layer.duration]);
        }
    }
    bounds.retain(|b| b.is_finite() && *b >= 0.0);
    bounds.sort_by(f64::total_cmp);
    bounds.dedup_by(|a, b| (*a - *b).abs() < EPS);
    bounds
}

/// Les morceaux à vitesse constante des `duration` premières secondes du clip :
/// (durée sur la timeline, vitesse).
pub fn speed_segments(base: f64, layers: &[VideoLayer], duration: f64) -> Vec<(f64, f64)> {
    let bounds = speed_bounds(layers);
    let mut segments: Vec<(f64, f64)> = Vec::new();
    for (i, &from) in bounds.iter().enumerate() {
        let to = bounds.get(i + 1).map_or(duration, |&b| b.min(duration));
        if to - from <= EPS {
            continue;
        }
        let speed = speed_at(base, layers, from);
        match segments.last_mut() {
            Some(last) if (last.1 - speed).abs() < EPS => last.0 += to - from,
            _ => segments.push((to - from, speed)),
        }
    }
    segments
}

/// Secondes de source consommées après `t` secondes de clip.
pub fn source_elapsed(base: f64, layers: &[VideoLayer], t: f64) -> f64 {
    speed_segments(base, layers, t.max(0.0))
        .iter()
        .map(|(duration, speed)| duration * speed)
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Deserialize)]
    struct Case {
        name: String,
        base: f64,
        layers: Vec<VideoLayer>,
        /// (t, secondes de source, vitesse).
        samples: Vec<(f64, f64, f64)>,
    }

    fn cases() -> Vec<Case> {
        serde_json::from_str(include_str!("video_layers_cases.json")).unwrap()
    }

    #[test]
    fn speed_and_source_time_match_the_shared_cases() {
        for case in cases() {
            for (t, source, speed) in case.samples {
                let got = source_elapsed(case.base, &case.layers, t);
                assert!((got - source).abs() < 1e-9, "{} t={t}: {got}", case.name);
                let got = speed_at(case.base, &case.layers, t);
                assert!((got - speed).abs() < 1e-9, "{} t={t}: ×{got}", case.name);
            }
        }
    }

    fn layer(start: f64, duration: f64, effect: LayerEffect) -> VideoLayer {
        VideoLayer {
            id: "l".into(),
            start,
            duration,
            effect,
        }
    }

    #[test]
    fn effects_apply_only_inside_their_range_and_the_last_layer_wins() {
        let layers = [
            layer(
                3.0,
                2.0,
                LayerEffect::Color {
                    filter: "sepia".into(),
                },
            ),
            layer(
                3.0,
                2.0,
                LayerEffect::Color {
                    filter: "grayscale".into(),
                },
            ),
            layer(1.0, 1.0, LayerEffect::Blur { radius: 2.0 }),
            layer(
                1.0,
                1.0,
                LayerEffect::Zoom {
                    scale: 9.0,
                    x: -1.0,
                    y: 2.0,
                },
            ),
        ];
        let before = effects_at(&layers, 0.5, 5.0);
        assert_eq!(
            (before.color_filter, before.blur, before.zoom.0),
            (None, 0.0, 1.0)
        );
        let middle = effects_at(&layers, 1.0, 5.0);
        assert_eq!((middle.blur, middle.zoom), (2.0, (4.0, 0.0, 1.0)));
        assert_eq!(effects_at(&layers, 2.0, 5.0).blur, 0.0);
        assert_eq!(
            effects_at(&layers, 4.0, 5.0).color_filter,
            Some("grayscale")
        );
        assert_eq!(
            effects_at(&layers, 5.0, 5.0).color_filter,
            Some("grayscale")
        );
    }

    #[derive(Deserialize)]
    struct MotionCases {
        shake: Vec<ShakeCase>,
        bolt: Vec<BoltCase>,
    }
    #[derive(Deserialize)]
    struct ShakeCase {
        intensity: f64,
        t: f64,
        expected: (f64, f64, f64),
    }
    #[derive(Deserialize)]
    struct BoltCase {
        x: f64,
        variant: u32,
        expected: [Vec<(f64, f64)>; 2],
    }

    #[test]
    fn shake_and_bolt_match_the_shared_cases() {
        let cases: MotionCases =
            serde_json::from_str(include_str!("video_layers_motion_cases.json")).unwrap();
        let close = |a: f64, b: f64| assert!((a - b).abs() < 1e-9, "{a} != {b}");
        for c in cases.shake {
            let got = shake_at(c.intensity, c.t);
            close(got.0, c.expected.0);
            close(got.1, c.expected.1);
            close(got.2, c.expected.2);
        }
        for c in cases.bolt {
            for (path, expected) in bolt_paths(c.x, c.variant).iter().zip(&c.expected) {
                assert_eq!(path.len(), expected.len());
                for (got, want) in path.iter().zip(expected) {
                    close(got.0, want.0);
                    close(got.1, want.1);
                }
            }
        }
    }

    #[derive(Deserialize)]
    struct PresetCase {
        preset: Preset,
        motion: (f64, f64, f64),
        shapes: Vec<Shape>,
    }

    #[test]
    fn every_preset_matches_the_preview() {
        let cases: Vec<PresetCase> =
            serde_json::from_str(include_str!("video_layers_preset_cases.json")).unwrap();
        assert_eq!(cases.len(), 17);
        let close = |a: f64, b: f64| assert!((a - b).abs() < 1e-9, "{a} != {b}");
        for case in cases {
            let layers = [layer(
                0.0,
                1.0,
                LayerEffect::Preset {
                    preset: case.preset,
                    strength: 0.1,
                },
            )];
            let motion = effects_at(&layers, 0.33, 2.0).shake;
            close(motion.0, case.motion.0);
            close(motion.1, case.motion.1);
            close(motion.2, case.motion.2);
            let shapes = preset_shapes(&layers, 0.33, 2.0, 1.7);
            assert_eq!(shapes.len(), case.shapes.len(), "{:?}", case.preset);
            for (got, want) in shapes.iter().zip(&case.shapes) {
                assert_eq!(
                    (got.color, got.width.is_some()),
                    (want.color, want.width.is_some())
                );
                close(got.alpha, want.alpha);
                close(got.width.unwrap_or(0.0), want.width.unwrap_or(0.0));
                assert_eq!(got.points.len(), want.points.len());
                for (a, b) in got.points.iter().zip(&want.points) {
                    close(a.0, b.0);
                    close(a.1, b.1);
                }
            }
        }
    }

    #[test]
    fn a_freeze_stops_the_source() {
        let layers = [layer(1.0, 2.0, LayerEffect::Freeze)];
        assert_eq!(speed_at(1.0, &layers, 2.0), 0.0);
        assert_eq!(source_elapsed(1.0, &layers, 4.0), 2.0);
        assert_eq!(
            speed_segments(1.0, &layers, 5.0),
            vec![(1.0, 1.0), (2.0, 0.0), (2.0, 1.0)]
        );
    }

    #[test]
    fn a_flash_fades_and_lightning_flickers() {
        let flash = [layer(1.0, 1.0, LayerEffect::Flash { strength: 0.8 })];
        assert_eq!(effects_at(&flash, 1.0, 5.0).flash, 0.8);
        assert!((effects_at(&flash, 1.5, 5.0).flash - 0.4).abs() < 1e-9);
        assert_eq!(effects_at(&flash, 2.0, 5.0).flash, 0.0);
        let bolt = [layer(1.0, 1.0, LayerEffect::Lightning { x: 0.4 })];
        assert_eq!(effects_at(&bolt, 0.9, 5.0).bolt, None);
        assert_eq!(effects_at(&bolt, 1.0, 5.0).bolt, Some((0.4, 0)));
        let next = effects_at(&bolt, 1.08, 5.0);
        assert_eq!((next.bolt, next.flash), (Some((0.4, 1)), 0.05));
    }

    #[test]
    fn equal_neighbouring_speeds_are_merged() {
        let layers = [layer(1.0, 1.0, LayerEffect::Speed { factor: 1.0 })];
        assert_eq!(speed_segments(1.0, &layers, 5.0), vec![(5.0, 1.0)]);
    }
}
