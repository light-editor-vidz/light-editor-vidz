import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";
import type { LayerEffect } from "../../../bindings/LayerEffect";
import type { VideoLayer } from "../../../bindings/VideoLayer";
import { COLOR_FILTERS } from "../../../lib/videoFx";
import {
  MAX_BLUR,
  MAX_FACTOR,
  MAX_SHAKE,
  MAX_ZOOM,
  MIN_FACTOR,
  MIN_LAYER_DURATION,
  withDuration,
} from "../../../lib/videoLayers";
import { layerLabel } from "../../../lib/videoLayerLabel";
import { NumberField } from "./NumberField";

export function VideoLayerFields({
  layers,
  clipDuration,
  onChange,
  selectedId,
}: {
  selectedId?: string | null;
  layers: VideoLayer[];
  clipDuration: number;
  onChange: (layers: VideoLayer[]) => void;
}) {
  const { t, i18n } = useTranslation();
  const replace = (next: VideoLayer) => onChange(layers.map((l) => (l.id === next.id ? next : l)));
  const field = (label: string, value: number, set: (v: number) => void, min: number, max: number) => (
    <label className="properties-mini-field">
      {label}
      <NumberField className="properties-input mono" step={0.1} min={min} max={max} value={value} onChange={set} />
    </label>
  );

  const effectFields = (layer: VideoLayer) => {
    const { effect } = layer;
    const set = (patch: Partial<LayerEffect>) => replace({ ...layer, effect: { ...effect, ...patch } as LayerEffect });
    switch (effect.kind) {
      case "speed":
        return field(t("videoLayers.factor"), effect.factor, (factor) => set({ factor }), MIN_FACTOR, MAX_FACTOR);
      case "color":
        return (
          <label className="properties-mini-field">
            {t("videoLayers.filter")}
            <select
              className="properties-input"
              value={effect.filter}
              onChange={(e) => set({ filter: e.target.value })}
            >
              {COLOR_FILTERS.filter((f) => f.id !== "none").map((f) => (
                <option key={f.id} value={f.id}>
                  {i18n.language.startsWith("fr") ? f.nameFr : f.nameEn}
                </option>
              ))}
            </select>
          </label>
        );
      case "zoom":
        return (
          <>
            {field(t("videoLayers.scale"), effect.scale, (scale) => set({ scale }), 1, MAX_ZOOM)}
            <div className="properties-row">
              {field(t("videoLayers.focusX"), effect.x, (x) => set({ x }), 0, 1)}
              {field(t("videoLayers.focusY"), effect.y, (y) => set({ y }), 0, 1)}
            </div>
          </>
        );
      case "blur":
        return field(t("videoLayers.radius"), effect.radius, (radius) => set({ radius }), 1, MAX_BLUR);
      case "freeze":
        return null;
      case "preset":
        return field(t("videoLayers.radius"), effect.strength, (strength) => set({ strength }), 0.1, 1);
      case "shake":
        return field(t("videoLayers.radius"), effect.intensity, (intensity) => set({ intensity }), 0.5, MAX_SHAKE);
      case "flash":
        return field(t("videoLayers.radius"), effect.strength, (strength) => set({ strength }), 0.1, 1);
      case "lightning":
        return field(t("videoLayers.focusX"), effect.x, (x) => set({ x }), 0, 1);
    }
  };

  return (
    <div className="properties-section">
      <span className="properties-label">{t("videoLayers.title")}</span>
      <p className="video-layer-hint">{t("videoLayers.hint")}</p>
      {layers.map((layer) => (
        <fieldset className={`video-layer${selectedId === layer.id ? " selected" : ""}`} key={layer.id}>
          <legend>{layerLabel(layer.effect, t, i18n.language)}</legend>
          <div className="properties-row">
            {field(t("videoLayers.start"), layer.start, (start) => replace({ ...layer, start }), 0, clipDuration)}
            {field(
              t("videoLayers.duration"),
              layer.duration,
              (duration) => replace(withDuration(layer, duration, clipDuration)),
              MIN_LAYER_DURATION,
              clipDuration,
            )}
          </div>
          {effectFields(layer)}
          <button
            type="button"
            className="icon-btn"
            title={t("videoLayers.remove")}
            aria-label={t("videoLayers.remove")}
            onClick={() => onChange(layers.filter((l) => l.id !== layer.id))}
          >
            <Trash2 size={13} />
          </button>
        </fieldset>
      ))}
    </div>
  );
}
