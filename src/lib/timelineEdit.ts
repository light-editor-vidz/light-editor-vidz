// Gestes de la timeline : aimantation des bords et rognage par le bord gauche.

import type { AudioTrack } from "../bindings/AudioTrack";
import type { Element } from "../bindings/Element";
import type { ElementPatch } from "./elements";
import { sourceElapsed, splitLayers } from "./videoLayers";

/** Distance (px) sous laquelle un bord se colle à un repère. */
export const SNAP_PX = 8;

/** Le décalage qui amène le plus proche des bords `edges` sur un repère, à moins de `threshold`
 * secondes ; `null` s'il n'y en a pas. */
export function snap(edges: number[], targets: number[], threshold: number): { delta: number; target: number } | null {
  let best: { delta: number; target: number } | null = null;
  for (const edge of edges) {
    for (const target of targets) {
      const delta = target - edge;
      if (Math.abs(delta) <= threshold && (!best || Math.abs(delta) < Math.abs(best.delta))) best = { delta, target };
    }
  }
  return best;
}

/** Nouveau début d'un clip dont la fin ne bouge pas. Une vidéo avance d'autant dans sa source, et
 * ses calques d'effet restent au même endroit de la timeline. */
export function trimElementStart(el: Element, wanted: number): ElementPatch {
  // Vers la gauche, une vidéo ne s'étire pas au-delà du début de son fichier (hors boucle).
  const start =
    el.type === "video" && !el.loop_video
      ? Math.max(wanted, el.start_time - el.video_offset / el.playback_speed)
      : wanted;
  const delta = start - el.start_time;
  const duration = el.duration === null ? null : el.duration - delta;
  if (el.type !== "video") return { start_time: start, duration };
  const layers = el.layers ?? [];
  const video_offset =
    delta >= 0
      ? el.video_offset + sourceElapsed(el.playback_speed, layers, delta)
      : Math.max(0, el.video_offset + delta * el.playback_speed);
  return {
    start_time: start,
    duration,
    video_offset,
    layers: delta >= 0 ? splitLayers(layers, delta)[1] : layers.map((l) => ({ ...l, start: l.start - delta })),
  };
}

/** Le même rognage pour une piste audio. */
export function trimAudioStart(track: AudioTrack, wanted: number): Partial<AudioTrack> {
  const start = Math.max(wanted, track.start_time - track.audio_offset / track.speed);
  const delta = start - track.start_time;
  return {
    start_time: start,
    duration: track.duration === null ? null : track.duration - delta,
    audio_offset: Math.max(0, track.audio_offset + delta * track.speed),
  };
}
