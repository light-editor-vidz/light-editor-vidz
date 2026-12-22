import type { LayerEffect } from "../bindings/LayerEffect";
import { formatNumber } from "./format";
import { COLOR_FILTERS } from "./videoFx";

/** Le nom court d'un calque : « Vitesse ×0,5 », « Noir et blanc », « Zoom ×1,5 », « Flou ». */
export function layerLabel(effect: LayerEffect, t: (key: string) => string, language: string): string {
  if (effect.kind === "speed") return `${t("videoLayers.speed")} ×${formatNumber(effect.factor, 2)}`;
  if (effect.kind === "zoom") return `${t("videoLayers.zoom")} ×${formatNumber(effect.scale, 2)}`;
  if (effect.kind === "preset") return t(`videoLayers.${effect.preset}`);
  if (effect.kind !== "color") return t(`videoLayers.${effect.kind}`);
  const filter = COLOR_FILTERS.find((f) => f.id === effect.filter);
  if (!filter) return t("videoLayers.color");
  return language.startsWith("fr") ? filter.nameFr : filter.nameEn;
}
