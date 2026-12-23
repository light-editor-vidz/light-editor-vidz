import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Element } from "../../bindings/Element";
import type { Project } from "../../bindings/Project";
import type { VideoLayer } from "../../bindings/VideoLayer";
import { createVideoElement, splitElementInProject, updateVideoLayer } from "../../lib/elements";
import { createPlaybackClock } from "../../lib/playbackClock";
import { cuesOfVideoElement } from "../../lib/subs/place";
import { videoClipSettings } from "../../lib/clipSettings";
import { VideoElementView } from "./ElementViews";
import EffectsLibrary from "./EffectsLibrary";
import { VideoLayerFields } from "./properties/VideoLayerFields";
import Timeline from "./Timeline";

vi.mock("../../lib/assetUrl", () => ({
  assetUrl: (dir: string, rel: string) => `asset://${dir}/${rel}`,
  streamUrl: (dir: string, rel: string) => `lvmedia://${dir}::${rel}`,
}));

type VideoEl = Extract<Element, { type: "video" }>;

const slow: VideoLayer = { id: "slow", start: 2, duration: 3, effect: { kind: "speed", factor: 0.5 } };
const grey: VideoLayer = { id: "grey", start: 3, duration: 2, effect: { kind: "color", filter: "grayscale" } };

const video = (layers: VideoLayer[]): VideoEl => ({
  ...(createVideoElement("assets/a.mp4", "clip") as VideoEl),
  id: "v1",
  layers,
});

const project = (element: Element): Project =>
  ({
    name: "P",
    width: 1920,
    height: 1080,
    fps: 30,
    duration: 5,
    compositions: [{ id: "c1", name: "S", start_time: 0, duration: 5, overlap_next: 0, elements: [element] }],
    audio_tracks: [],
  }) as unknown as Project;

describe("effect layers of a video", () => {
  it("previews each layer only inside its range", () => {
    const zoom: VideoLayer = { id: "z", start: 3, duration: 2, effect: { kind: "zoom", scale: 2, x: 0, y: 0.5 } };
    const blur: VideoLayer = { id: "b", start: 3, duration: 2, effect: { kind: "blur", radius: 8 } };
    const element = video([slow, grey, zoom, blur]);
    const view = (localTime: number) => (
      <VideoElementView
        element={element}
        projectDir="/p"
        localTime={localTime}
        clipDuration={5}
        playing={false}
        panTransform=""
      />
    );
    const { container, rerender } = render(view(1));
    const media = container.querySelector("video")!;
    expect(media.playbackRate).toBe(1);
    expect(media.currentTime).toBeCloseTo(1);
    expect(media.style.filter).toBe("");
    expect(media.style.transform).toBe("");

    rerender(view(4));
    expect(media.playbackRate).toBe(0.5);
    expect(media.currentTime).toBeCloseTo(3);
    expect(media.style.filter).toContain("grayscale");
    expect(media.style.transform).toBe("translate(50%, 0%) scale(2)");
    expect(media.parentElement!.style.filter).toContain("blur(");
  });

  it("is back at the start before playing again after a slowed end", () => {
    const view = (localTime: number, playing: boolean) => (
      <VideoElementView
        element={video([slow])}
        projectDir="/p"
        localTime={localTime}
        clipDuration={5}
        playing={playing}
        panTransform=""
      />
    );
    // Arrêté au bout de la séquence : la source n'en est qu'à 3,5 s, elle n'est pas finie.
    const { container, rerender } = render(view(5, false));
    const media = container.querySelector("video")!;
    expect(media.currentTime).toBeCloseTo(3.5);
    const startedAt: number[] = [];
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
      startedAt.push(this.currentTime);
      return Promise.resolve();
    });
    rerender(view(0, true));
    expect(startedAt).toEqual([0]);
    play.mockRestore();
  });

  it("previews shake, flash and lightning", () => {
    const element = video([
      { id: "s", start: 1, duration: 1, effect: { kind: "shake", intensity: 5 } },
      { id: "l", start: 1, duration: 1, effect: { kind: "lightning", x: 0.5 } },
    ]);
    const view = (localTime: number) => (
      <VideoElementView
        element={element}
        projectDir="/p"
        localTime={localTime}
        clipDuration={5}
        playing={false}
        panTransform=""
      />
    );
    const { container, rerender } = render(view(0.5));
    expect(container.querySelector(".video-layer-overlay")).toBeNull();
    rerender(view(1.1));
    expect(container.querySelector("video")!.style.transform).toContain("scale(1.1)");
    expect(container.querySelectorAll(".video-layer-overlay polyline")).toHaveLength(4);
    expect(container.querySelector(".video-layer-overlay rect")).not.toBeNull();
  });

  it("offers the effects by family and freezes the preview", () => {
    const onAdd = vi.fn();
    const { unmount } = render(<EffectsLibrary onAdd={onAdd} search="" />);
    for (const name of ["Speed", "Motion", "Light", "Style", "Overlays", "Color"]) {
      expect(screen.getByText(name, { selector: ".library-section-label" })).toBeInTheDocument();
    }
    fireEvent.doubleClick(screen.getByRole("button", { name: "Snow" }));
    expect(onAdd).toHaveBeenLastCalledWith(expect.objectContaining({ id: "snow" }));
    fireEvent.doubleClick(screen.getByRole("button", { name: "Grayscale" }));
    expect(onAdd).toHaveBeenLastCalledWith(expect.objectContaining({ effect: { kind: "color", filter: "grayscale" } }));
    unmount();
    render(<EffectsLibrary onAdd={onAdd} search="snow" />);
    expect(screen.getAllByRole("button")).toHaveLength(1);

    const pause = vi.spyOn(HTMLMediaElement.prototype, "pause");
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    const { container } = render(
      <VideoElementView
        element={video([
          { id: "f", start: 1, duration: 2, effect: { kind: "freeze" } },
          { id: "s", start: 1, duration: 2, effect: { kind: "preset", preset: "snow", strength: 0.5 } },
        ])}
        projectDir="/p"
        localTime={2}
        clipDuration={5}
        playing
        panTransform=""
      />,
    );
    expect(container.querySelector("video")!.currentTime).toBeCloseTo(1);
    expect(play).not.toHaveBeenCalled();
    expect(pause).toHaveBeenCalled();
    // 69 flocons de 3 disques emboîtés chacun.
    expect(container.querySelectorAll(".video-layer-overlay polyline")).toHaveLength(69 * 3);
    play.mockRestore();
    pause.mockRestore();
  });

  it("lets a seek finish before asking for the next one while scrubbing", () => {
    const view = (localTime: number) => (
      <VideoElementView
        element={video([])}
        projectDir="/p"
        localTime={localTime}
        clipDuration={5}
        playing={false}
        panTransform=""
      />
    );
    const { container, rerender } = render(view(1));
    const media = container.querySelector("video")!;
    Object.defineProperty(media, "seeking", { configurable: true, value: true });
    rerender(view(2));
    rerender(view(3));
    expect(media.currentTime).toBeCloseTo(1);
    Object.defineProperty(media, "seeking", { configurable: true, value: false });
    fireEvent.seeked(media);
    expect(media.currentTime).toBeCloseTo(3);
  });

  it("edits and removes layers from the properties", () => {
    const onChange = vi.fn();
    render(<VideoLayerFields layers={[slow]} clipDuration={5} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Duration (s)"), { target: { value: "4" } });
    expect(onChange).toHaveBeenLastCalledWith([{ ...slow, start: 1, duration: 4 }]);
    fireEvent.change(screen.getByLabelText("Speed multiplier"), { target: { value: "2" } });
    expect(onChange).toHaveBeenLastCalledWith([{ ...slow, effect: { kind: "speed", factor: 2 } }]);
    fireEvent.click(screen.getByRole("button", { name: "Delete layer" }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it("shows a line per layer on the timeline, moved and resized inside the clip", () => {
    const onUpdateVideoLayer = vi.fn();
    const noop = vi.fn();
    const { container } = render(
      <Timeline
        project={project(video([slow, grey]))}
        activeCompositionId="c1"
        selectedElementIds={[]}
        clock={createPlaybackClock()}
        canSplit={false}
        onSelectComposition={noop}
        onSelectElement={noop}
        onAddComposition={noop}
        onSeek={noop}
        onResizeComposition={noop}
        onUpdateOverlap={noop}
        onRenameComposition={noop}
        onReorderComposition={noop}
        onDeleteComposition={noop}
        onDuplicateComposition={noop}
        onUpdateElementTiming={noop}
        onUpdateAudioTiming={noop}
        onUpdateVideoLayer={onUpdateVideoLayer}
        onTrimElement={noop}
        onTrimAudio={noop}
        onReorderElement={noop}
        onSelectEffect={noop}
        onSplit={noop}
        onDelete={noop}
        onDuplicate={noop}
        searchQuery=""
        onSearchChange={noop}
      />,
    );
    const bars = container.querySelectorAll<HTMLElement>(".timeline-clip.timeline-layer");
    expect(bars).toHaveLength(2);
    expect(bars[0].textContent).toBe("Speed ×0.5");
    // 40 px/s : le calque commence à 2 s.
    expect(bars[0].style.left).toBe("80px");

    const drag = (target: Element | HTMLElement, dx: number) => {
      fireEvent.pointerDown(target as HTMLElement, { clientX: 100, button: 0, buttons: 1 });
      fireEvent.pointerMove(window, { clientX: 100 + dx, buttons: 1 });
      fireEvent.pointerUp(window);
    };
    // La séquence de 5 s (200 px) s'aimante à la fin du clip raccourci d'une seconde.
    const handle = container.querySelector(".timeline-scene-resize") as HTMLElement;
    fireEvent.pointerDown(handle, { clientX: 100, buttons: 1 });
    fireEvent.pointerMove(window, { clientX: 105, buttons: 1 });
    expect(noop).toHaveBeenLastCalledWith("c1", 5);
    fireEvent.pointerUp(window);
    drag(bars[0], -400);
    expect(onUpdateVideoLayer).toHaveBeenLastCalledWith("v1", { ...slow, start: 0 });
    drag(bars[0].querySelector(".timeline-clip-resize") as HTMLElement, -40);
    expect(onUpdateVideoLayer).toHaveBeenLastCalledWith("v1", { ...slow, duration: 2 });
    // Bord gauche : la fin ne bouge pas.
    drag(bars[0].querySelector(".timeline-clip-trim") as HTMLElement, 40);
    expect(onUpdateVideoLayer).toHaveBeenLastCalledWith("v1", { ...slow, start: 3, duration: 2 });
    // Le second calque commence à 3 s (120 px) : lâché à 4 px de là, le premier s'y colle,
    // sauf avec Alt.
    drag(bars[0].querySelector(".timeline-clip-trim") as HTMLElement, 36);
    expect(onUpdateVideoLayer).toHaveBeenLastCalledWith("v1", { ...slow, start: 3, duration: 2 });
    fireEvent.pointerDown(bars[0].querySelector(".timeline-clip-trim") as HTMLElement, { clientX: 100, buttons: 1 });
    fireEvent.pointerMove(window, { clientX: 136, buttons: 1, altKey: true });
    expect(onUpdateVideoLayer.mock.lastCall![1].start).toBeCloseTo(2.9);
    expect(container.querySelector(".timeline-snap-guide")).toBeNull();
    fireEvent.pointerMove(window, { clientX: 137, buttons: 1 });
    expect(container.querySelector(".timeline-snap-guide")).not.toBeNull();
    fireEvent.pointerUp(window);
    expect(container.querySelector(".timeline-snap-guide")).toBeNull();
  });

  it("keeps the layers with the clip through edits, splits and subtitles", () => {
    const start = project(video([slow, grey]));
    const moved = updateVideoLayer(start, "v1", { ...grey, start: 1 });
    expect((moved.compositions[0].elements[0] as VideoEl).layers![1].start).toBe(1);
    expect(updateVideoLayer(start, "nope", grey)).toBe(start);

    const [left, right] = splitElementInProject(start, "c1", "v1", 4).compositions[0].elements as VideoEl[];
    // 2 s à vitesse normale puis 2 s à moitié vitesse : 3 s de source avant la coupe.
    expect(right.video_offset).toBeCloseTo(3);
    expect(left.layers!.map((l) => [l.start, l.duration])).toEqual([
      [2, 2],
      [3, 1],
    ]);
    expect(right.layers!.map((l) => [l.start, l.duration])).toEqual([
      [0, 1],
      [0, 1],
    ]);

    const [cue] = cuesOfVideoElement([{ start: 2.5, end: 3, text: "a" }], video([slow]), 0, 5);
    expect([cue.start, cue.end]).toEqual([3, 4]);
    expect(videoClipSettings(video([slow]), 5)).toMatchObject({ length: 3.5, speed: 1 });
  });
});
