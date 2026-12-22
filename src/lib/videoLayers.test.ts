import { describe, expect, it } from "vitest";
import cases from "../../crates/scene-core/src/video_layers_cases.json";
import presetCases from "../../crates/scene-core/src/video_layers_preset_cases.json";
import type { Preset } from "../bindings/Preset";
import motion from "../../crates/scene-core/src/video_layers_motion_cases.json";
import type { VideoLayer } from "../bindings/VideoLayer";
import {
  CATALOG,
  presetShapes,
  boltPaths,
  shakeAt,
  createLayer,
  effectsAt,
  sourceElapsed,
  speedAt,
  splitLayers,
  timelineElapsed,
  withDuration,
} from "./videoLayers";

const layer = (start: number, duration: number, effect: VideoLayer["effect"]): VideoLayer => ({
  id: "l",
  start,
  duration,
  effect,
});

const of = (id: string) => CATALOG.find((e) => e.id === id)!;

describe("video layers", () => {
  it("draws and moves every preset like the export", () => {
    for (const c of presetCases) {
      const effect = { kind: "preset", preset: c.preset as Preset, strength: 0.1 } as const;
      const layers = [layer(0, 1, effect)];
      const { shake } = effectsAt(layers, 0.33, 2);
      [shake.x, shake.y, shake.scale].forEach((v, i) => expect(v).toBeCloseTo(c.motion[i], 9));
      const shapes = presetShapes(layers, 0.33, 2, 1.7);
      expect(shapes).toHaveLength(c.shapes.length);
      shapes.forEach((shape, i) =>
        shape.points.flat().forEach((v, k) => expect(v).toBeCloseTo(c.shapes[i].points.flat()[k], 9)),
      );
    }
    expect(presetCases).toHaveLength(CATALOG.filter((e) => e.effect.kind === "preset").length);
  });

  it("stops the source on a freeze and adds at the playhead", () => {
    const freeze = [layer(1, 2, { kind: "freeze" })];
    expect(speedAt(1, freeze, 2)).toBe(0);
    expect(sourceElapsed(1, freeze, 4)).toBe(2);
    expect(timelineElapsed(1, freeze, 1.5)).toBeCloseTo(3.5);
    expect(createLayer(of("snow"), 5, [], 4)).toMatchObject({ start: 4, duration: 1 });
    expect(createLayer(of("speed"), 5, [], 7)).toMatchObject({ start: 3, duration: 2 });
  });

  it("matches the cases shared with the export", () => {
    for (const c of cases) {
      const layers = c.layers as VideoLayer[];
      for (const [t, source, speed] of c.samples) {
        expect(sourceElapsed(c.base, layers, t), `${c.name} t=${t}`).toBeCloseTo(source);
        expect(speedAt(c.base, layers, t), `${c.name} t=${t}`).toBeCloseTo(speed);
        if (t >= 0) expect(timelineElapsed(c.base, layers, source), `${c.name} t=${t}`).toBeCloseTo(t);
      }
    }
  });

  it("applies picture effects only inside their range, the last layer winning", () => {
    const layers = [
      layer(3, 2, { kind: "color", filter: "sepia" }),
      layer(3, 2, { kind: "color", filter: "grayscale" }),
      layer(1, 1, { kind: "blur", radius: 2 }),
      layer(1, 1, { kind: "zoom", scale: 9, x: -1, y: 2 }),
    ];
    expect(effectsAt(layers, 0.5, 5)).toMatchObject({ colorFilter: null, zoom: { scale: 1, x: 0.5, y: 0.5 }, blur: 0 });
    expect(effectsAt(layers, 1, 5)).toMatchObject({ blur: 2, zoom: { scale: 4, x: 0, y: 1 } });
    expect(effectsAt(layers, 2, 5).blur).toBe(0);
    expect(effectsAt(layers, 5, 5).colorFilter).toBe("grayscale");
    expect(effectsAt(undefined, 1, 5).colorFilter).toBeNull();
  });

  it("shakes and draws the bolt like the export", () => {
    for (const c of motion.shake) {
      const got = shakeAt(c.intensity, c.t);
      [got.x, got.y, got.scale].forEach((v, i) => expect(v).toBeCloseTo(c.expected[i], 9));
    }
    for (const c of motion.bolt) {
      boltPaths(c.x, c.variant)
        .flat(2)
        .forEach((v, i) => expect(v).toBeCloseTo(c.expected.flat(2)[i], 9));
    }
  });

  it("fades a flash, flickers lightning and places brief effects on the change of style", () => {
    const flash = [layer(1, 1, { kind: "flash", strength: 0.8 })];
    expect(effectsAt(flash, 1.5, 5).flash).toBeCloseTo(0.4);
    const bolt = [layer(1, 1, { kind: "lightning", x: 0.4 })];
    expect(effectsAt(bolt, 1.08, 5)).toMatchObject({ bolt: { x: 0.4, variant: 1 }, flash: 0.05 });
    const slow = layer(2, 3, { kind: "speed", factor: 0.5 });
    expect(createLayer(of("lightning"), 5, [slow])).toMatchObject({ start: 2, duration: 0.4 });
    expect(createLayer(of("shake"), 5)).toMatchObject({ start: 2.5, duration: 0.5 });
  });

  it("places a new layer at the end of the clip and keeps it there when its length changes", () => {
    const added = createLayer(of("speed"), 5);
    expect(added).toMatchObject({ start: 3, duration: 2, effect: { kind: "speed", factor: 0.5 } });
    expect(createLayer(of("blur"), 1)).toMatchObject({ start: 0, duration: 1 });
    expect(withDuration(added, 3, 5)).toMatchObject({ start: 2, duration: 3 });
    expect(withDuration({ ...added, start: 0 }, 3, 5)).toMatchObject({ start: 0, duration: 3 });
  });

  it("shares the layers between the two halves of a split clip", () => {
    const blur = { kind: "blur", radius: 1 } as const;
    const [left, right] = splitLayers([layer(0, 1, blur), layer(1, 3, blur), layer(4, 1, blur)], 2);
    expect(left.map((l) => [l.start, l.duration])).toEqual([
      [0, 1],
      [1, 1],
    ]);
    expect(right.map((l) => [l.start, l.duration])).toEqual([
      [0, 2],
      [2, 1],
    ]);
  });
});
