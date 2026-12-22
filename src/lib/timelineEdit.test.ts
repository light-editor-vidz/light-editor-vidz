import { describe, expect, it } from "vitest";
import type { AudioTrack } from "../bindings/AudioTrack";
import type { Element } from "../bindings/Element";
import { snap, trimAudioStart, trimElementStart } from "./timelineEdit";

const video = {
  type: "video",
  start_time: 1,
  duration: 4,
  video_offset: 0.5,
  playback_speed: 2,
  layers: [{ id: "a", start: 1, duration: 2, effect: { kind: "blur", radius: 1 } }],
} as unknown as Element;

describe("timeline gestures", () => {
  it("snaps the closest edge to the closest mark within reach", () => {
    expect(snap([1.9, 4], [2, 4.05, 9], 0.2)?.target).toBe(4.05);
    expect(snap([1.9], [2, 9], 0.2)?.target).toBe(2);
    expect(snap([1], [2], 0.2)).toBeNull();
  });

  it("trims a video from the left: the end stays, source and layers follow", () => {
    expect(trimElementStart(video, 2.5)).toMatchObject({ start_time: 2.5, duration: 2.5, video_offset: 3.5 });
    expect((trimElementStart(video, 2.5) as { layers: { start: number; duration: number }[] }).layers).toMatchObject([
      { start: 0, duration: 1.5 },
    ]);
    // Étiré vers la gauche : la source ne recule pas avant son début.
    expect(trimElementStart(video, 0)).toMatchObject({
      start_time: 0.75,
      duration: 4.25,
      video_offset: 0,
      layers: [{ start: 1.25 }],
    });
    expect(trimElementStart({ ...video, type: "image", duration: null } as Element, 2)).toEqual({
      start_time: 2,
      duration: null,
    });
  });

  it("trims an audio track from the left", () => {
    const track = { start_time: 2, duration: 3, audio_offset: 1, speed: 1 } as AudioTrack;
    expect(trimAudioStart(track, 3)).toEqual({ start_time: 3, duration: 2, audio_offset: 2 });
    expect(trimAudioStart({ ...track, duration: null }, 0)).toEqual({ start_time: 1, duration: null, audio_offset: 0 });
  });
});
