import { useTranslation } from "react-i18next";
import { layerLabel } from "../../lib/videoLayerLabel";
import { COLOR_FILTERS } from "../../lib/videoFx";
import { CATALOG, type CatalogEntry, type EffectCategory } from "../../lib/videoLayers";

const CATEGORIES: EffectCategory[] = ["speed", "motion", "light", "style", "decor", "color"];

const ENTRIES: CatalogEntry[] = [
  ...CATALOG,
  ...COLOR_FILTERS.filter((f) => f.id !== "none").map((f): CatalogEntry => ({
    id: f.id,
    category: "color",
    effect: { kind: "color", filter: f.id },
  })),
];

/** Les effets à poser sur une vidéo, rangés par famille ; double-clic pour ajouter. */
export default function EffectsLibrary({ onAdd, search }: { onAdd: (entry: CatalogEntry) => void; search: string }) {
  const { t, i18n } = useTranslation();
  const name = ({ effect }: CatalogEntry) =>
    // Sans la valeur (« Vitesse », pas « Vitesse ×0,5 »).
    effect.kind === "speed" || effect.kind === "zoom"
      ? t(`videoLayers.${effect.kind}`)
      : layerLabel(effect, t, i18n.language);
  const query = search.trim().toLowerCase();
  return (
    <>
      {CATEGORIES.map((category) => {
        const entries = ENTRIES.filter((e) => e.category === category && name(e).toLowerCase().includes(query));
        if (entries.length === 0) return null;
        return (
          <section key={category}>
            <div className="library-section-label">{t(`videoLayers.category.${category}`)}</div>
            <div className="library-grid-2">
              {entries.map((entry) => (
                <button
                  type="button"
                  className="library-tile effect-tile"
                  key={entry.id}
                  onDoubleClick={() => onAdd(entry)}
                >
                  {name(entry)}
                </button>
              ))}
            </div>
          </section>
        );
      })}
    </>
  );
}
