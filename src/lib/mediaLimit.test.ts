import { describe, expect, it } from "vitest";
import type { Project } from "../bindings/Project";
import { capToMedia, touchedSince } from "./mediaLimit";

const video = { type: "video", id: "v", src: "v.mp4", start_time: 0, duration: null, video_offset: 0 };
const project = (over: object = {}, duration = 10) =>
  ({
    duration,
    compositions: [{ duration, elements: [{ ...video, playback_speed: 1, loop_video: false, ...over }] }],
    audio_tracks: [{ id: "a", src: "a.wav", start_time: 0, duration: 3.5, audio_offset: 0, speed: 1 }],
  }) as unknown as Project;
const media = (src: string) => (src === "a.wav" ? 1 : 6);
const clip = (p: Project) => p.compositions[0].elements[0] as unknown as typeof video;

describe("media limit", () => {
  it("brings videos and sounds back to what their file holds", () => {
    const capped = capToMedia(project(), media, () => true);
    expect(clip(capped).duration).toBe(6);
    expect(capped.audio_tracks[0].duration).toBe(1);
    expect(clip(capToMedia(project({ duration: 9, playback_speed: 2 }), media, () => true)).duration).toBe(3);
    expect(clip(capToMedia(project({ video_offset: 8 }), media, () => true)).video_offset).toBeCloseTo(5.9);
  });

  it("leaves looping videos, unknown media and untouched clips alone", () => {
    const loop = project({ loop_video: true });
    expect(clip(capToMedia(loop, media, () => true)).duration).toBeNull();
    const same = project();
    expect(
      capToMedia(
        same,
        () => undefined,
        () => true,
      ),
    ).toBe(same);
    expect(capToMedia(same, media, touchedSince(same))).toBe(same);
    // Une scène allongée touche ses clips.
    const longer = { ...same, compositions: [{ ...same.compositions[0], duration: 20 }] };
    expect(clip(capToMedia(longer, media, touchedSince(same))).duration).toBe(6);
  });
});
