// Une vidéo ou un son ne dure jamais plus que ce que son fichier contient (hors vidéo en boucle).

import type { Project } from "../bindings/Project";
import { timelineElapsed } from "./videoLayers";

/** Ramène à leur média les clips désignés par `touched`. Un média de durée encore inconnue ne
 * limite rien. Sans dépassement, rend le même objet. */
export function capToMedia(
  project: Project,
  mediaDuration: (src: string) => number | undefined,
  touched: (id: string, item: unknown, sceneDuration: number) => boolean,
): Project {
  let changed = false;
  /** Point d'entrée et durée permis, ou `null` s'ils conviennent. */
  const limit = (
    src: string,
    offset: number,
    duration: number | null,
    rest: number,
    playable: (source: number) => number,
  ) => {
    const media = mediaDuration(src);
    if (media === undefined) return null;
    const start = Math.min(offset, Math.max(0, media - 0.1));
    const max = playable(media - start);
    const tooLong = (duration ?? rest) > max + 1e-6;
    if (!tooLong && start === offset) return null;
    changed = true;
    return { start, duration: tooLong ? max : duration };
  };

  const compositions = project.compositions.map((comp) => {
    const elements = comp.elements.map((el) => {
      if (el.type !== "video" || el.loop_video || !touched(el.id, el, comp.duration)) return el;
      const found = limit(el.src, el.video_offset, el.duration, comp.duration - el.start_time, (source) =>
        timelineElapsed(el.playback_speed, el.layers, source),
      );
      return found ? { ...el, video_offset: found.start, duration: found.duration } : el;
    });
    return elements.every((el, i) => el === comp.elements[i]) ? comp : { ...comp, elements };
  });
  const audio_tracks = project.audio_tracks.map((track) => {
    if (!touched(track.id, track, 0)) return track;
    const found = limit(
      track.src,
      track.audio_offset,
      track.duration,
      project.duration - track.start_time,
      (source) => source / track.speed,
    );
    return found ? { ...track, audio_offset: found.start, duration: found.duration } : track;
  });
  return changed ? { ...project, compositions, audio_tracks } : project;
}

/** Ce que `next` a changé par rapport à `prev` : les clips modifiés ou dont la scène a changé de
 * durée. */
export function touchedSince(prev: Project) {
  const before = new Map<string, [unknown, number]>();
  for (const comp of prev.compositions) for (const el of comp.elements) before.set(el.id, [el, comp.duration]);
  for (const track of prev.audio_tracks) before.set(track.id, [track, 0]);
  return (id: string, item: unknown, sceneDuration: number) => {
    const was = before.get(id);
    return !was || was[0] !== item || was[1] !== sceneDuration;
  };
}
