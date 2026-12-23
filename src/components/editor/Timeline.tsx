import { exceedsMedia, useMediaDuration } from "../../lib/mediaDurations";
import { useEditMenu } from "./EditMenu";
import { NumberField } from "./properties/NumberField";
import { Fragment, memo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { Scissors, Trash2, Copy, Search, Plus, ChevronLeft, ChevronRight } from "lucide-react";
import type { Project } from "../../bindings/Project";
import type { Composition } from "../../bindings/Composition";
import type { Element } from "../../bindings/Element";
import type { AudioTrack } from "../../bindings/AudioTrack";
import { startHorizontalDrag, startVerticalDrag } from "../../lib/pointerDrag";
import { snap, SNAP_PX, trimAudioStart, trimElementStart } from "../../lib/timelineEdit";
import type { ElementPatch } from "../../lib/elements";
import { useClockValue, type PlaybackClock } from "../../lib/playbackClock";
import { MIN_LAYER_DURATION, sourceElapsed, timelineElapsed } from "../../lib/videoLayers";
import { layerLabel } from "../../lib/videoLayerLabel";
import type { VideoLayer } from "../../bindings/VideoLayer";

interface Props {
  project: Project;
  activeCompositionId: string;
  selectedElementIds: string[];
  clock: PlaybackClock;
  /** Une seule piste visuelle sélectionnée : la coupe n'existe pas pour les pistes audio. */
  canSplit: boolean;
  onSelectComposition: (id: string) => void;
  onSelectElement: (id: string) => void;
  onAddComposition: () => void;
  onSeek: (t: number) => void;
  onResizeComposition: (compId: string, duration: number) => void;
  onUpdateOverlap: (compId: string, overlap: number) => void;
  onRenameComposition: (compId: string, name: string) => void;
  onReorderComposition: (compId: string, direction: -1 | 1) => void;
  onDeleteComposition: (compId: string) => void;
  onDuplicateComposition: (compId: string) => void;
  onUpdateElementTiming: (elementId: string, startTime: number, duration: number | null) => void;
  onUpdateAudioTiming: (trackId: string, startTime: number, duration: number | null) => void;
  onUpdateVideoLayer: (elementId: string, layer: VideoLayer) => void;
  /** Rognage par le bord gauche : le nouvel état du clip, calculé depuis son état au début du geste. */
  onTrimElement: (elementId: string, patch: ElementPatch) => void;
  onTrimAudio: (trackId: string, patch: Partial<AudioTrack>) => void;
  /** Glisser une ligne vers le haut ou le bas : l'élément prend cette place dans l'ordre d'empilement. */
  onReorderElement: (elementId: string, toIndex: number) => void;
  /** Calque d'effet sélectionné : « Supprimer » ne retire alors que lui. */
  selectedEffectId?: string | null;
  onSelectEffect: (elementId: string, layerId: string) => void;
  onSplit: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  /** Ouvre le média d'un clip (image, vidéo, piste audio) dans son onglet d'édition. */
  onEditElement?: (id: string) => void;
  /** Dossier du projet : les durées des médias connues servent à signaler les clips trop longs. */
  projectDir?: string;
}

const COLOR_BY_TYPE: Record<Element["type"], string> = {
  text: "var(--color-text)",
  video: "var(--color-video)",
  image: "var(--color-image)",
  shape: "var(--color-shape)",
};

const MIN_DURATION = 0.2;

/** Déplacer le clip, ou tirer son bord gauche (`start`) ou droit (`resize`). */
type Mode = "move" | "start" | "resize";

/** Tête de lecture : seul élément de la timeline qui suit l'horloge image par image. */
function Playhead({
  clock,
  pxPerSec,
  onPointerDown,
}: {
  clock: PlaybackClock;
  pxPerSec: number;
  onPointerDown: (e: ReactPointerEvent) => void;
}) {
  const time = useClockValue(clock, (t) => t);
  return (
    <div className="timeline-playhead" style={{ left: time * pxPerSec }} onPointerDown={onPointerDown}>
      <span className="timeline-playhead-handle" />
    </div>
  );
}

function formatRulerLabel(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

const COMP_COLORS = ["#5c86ff", "#a45cff", "#2fc4b6", "#ff8a5c", "#38d17a"];

function Timeline({
  project,
  activeCompositionId,
  selectedElementIds,
  clock,
  canSplit,
  onSelectComposition,
  onSelectElement,
  onAddComposition,
  onSeek,
  onResizeComposition,
  onUpdateOverlap,
  onRenameComposition,
  onReorderComposition,
  onDeleteComposition,
  onDuplicateComposition,
  onUpdateElementTiming,
  onUpdateAudioTiming,
  onUpdateVideoLayer,
  onTrimElement,
  onTrimAudio,
  onReorderElement,
  selectedEffectId,
  onSelectEffect,
  onSplit,
  onDelete,
  onDuplicate,
  searchQuery,
  onSearchChange,
  onEditElement,
  projectDir = "",
}: Props) {
  const { t, i18n } = useTranslation();
  const editMenu = useEditMenu();
  const mediaDuration = useMediaDuration(projectDir);
  const lanesRef = useRef<HTMLDivElement>(null);
  const [pxPerSec, setPxPerSec] = useState(40);
  const [renamingCompId, setRenamingCompId] = useState<string | null>(null);
  const displayDuration = Math.max(30, Math.ceil(project.duration / 5) * 5);

  const ticks: number[] = [];
  for (let t = 0; t <= displayDuration; t += 5) ticks.push(t);

  function timeFromClientX(clientX: number): number {
    const rect = lanesRef.current?.getBoundingClientRect();
    if (!rect) return 0;
    return Math.max(0, Math.min(project.duration, (clientX - rect.left) / pxPerSec));
  }

  function handleRulerPointerDown(e: ReactPointerEvent) {
    onSeek(timeFromClientX(e.clientX));
    function onMove(ev: PointerEvent) {
      if (ev.buttons === 0) {
        onUp();
        return;
      }
      onSeek(timeFromClientX(ev.clientX));
    }
    function onUp() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  function startCompositionResize(comp: Composition, e: ReactPointerEvent) {
    const startDuration = comp.duration;
    startSnappedDrag(e, comp.id, [comp.start_time + startDuration], (delta) => {
      onResizeComposition(comp.id, Math.max(MIN_DURATION, startDuration + delta));
    });
  }

  // Repère sur lequel le bord déplacé est collé, affiché pendant le geste.
  const [guide, setGuide] = useState<number | null>(null);
  // Ligne qu'on glisse pour changer l'ordre d'empilement, et celle sur laquelle elle tomberait.
  const [reorder, setReorder] = useState<{ id: string; targetId: string } | null>(null);

  /** Les bords sur lesquels se coller : scènes, clips, calques, pistes, fins des fichiers et tête
   * de lecture, sauf ceux qui bougent avec ce qu'on déplace. */
  function snapTargets(moving: string): number[] {
    const targets = [0, clock.get()];
    const add = (start: number, duration: number) => targets.push(start, start + duration);
    // Scène redimensionnée : sa fin, les scènes suivantes et les clips « jusqu'à la fin » suivent.
    const resized = project.compositions.findIndex((c) => c.id === moving);
    project.compositions.forEach((comp, i) => {
      if (resized < 0 || i < resized) add(comp.start_time, comp.duration);
      if (comp.id !== activeCompositionId && comp.id !== moving) return;
      for (const el of comp.elements) {
        if (el.id === moving) continue;
        const start = comp.start_time + el.start_time;
        targets.push(start);
        if (el.duration !== null || comp.id !== moving) {
          targets.push(start + (el.duration ?? comp.duration - el.start_time));
        }
        if (el.type !== "video") continue;
        for (const layer of el.layers ?? []) if (layer.id !== moving) add(start + layer.start, layer.duration);
        const media = mediaDuration(el.src);
        if (media !== undefined && !el.loop_video) {
          targets.push(start + timelineElapsed(el.playback_speed, el.layers, media - el.video_offset));
        }
      }
    });
    for (const track of project.audio_tracks) {
      if (track.id === moving) continue;
      targets.push(track.start_time);
      if (track.duration !== null || resized < 0) {
        targets.push(track.start_time + (track.duration ?? project.duration - track.start_time));
      }
      const media = mediaDuration(track.src);
      if (media !== undefined) targets.push(track.start_time + (media - track.audio_offset) / track.speed);
    }
    return targets;
  }

  /** Glisse des bords (en temps global) : `apply` reçoit le décalage en secondes, aimanté sauf si
   * Alt est enfoncée. */
  function startSnappedDrag(e: ReactPointerEvent, moving: string, edges: number[], apply: (delta: number) => void) {
    const targets = snapTargets(moving);
    startHorizontalDrag(
      e,
      (deltaPx, event) => {
        const delta = deltaPx / pxPerSec;
        const found = event.altKey
          ? null
          : snap(
              edges.map((edge) => edge + delta),
              targets,
              SNAP_PX / pxPerSec,
            );
        setGuide(found?.target ?? null);
        apply(delta + (found?.delta ?? 0));
      },
      () => setGuide(null),
    );
  }

  /** L'élément sur lequel la ligne glissée atterrirait : celui dont la ligne est sous le pointeur. */
  function rowUnder(clientY: number, shown: Element[]): Element | undefined {
    const rows = lanesRef.current?.parentElement?.querySelectorAll<HTMLElement>("[data-element-row]");
    let target: Element | undefined;
    rows?.forEach((row) => {
      if (row.getBoundingClientRect().top <= clientY) {
        target = shown.find((el) => el.id === row.dataset.elementRow) ?? target;
      }
    });
    return target ?? shown[0];
  }

  function startRowDrag(comp: Composition, el: Element, shown: Element[], e: ReactPointerEvent) {
    onSelectElement(el.id);
    let target: Element = el;
    startVerticalDrag(
      e,
      (clientY) => {
        target = rowUnder(clientY, shown) ?? el;
        setReorder({ id: el.id, targetId: target.id });
      },
      (moved) => {
        setReorder(null);
        if (!moved || target.id === el.id) return;
        const toIndex = comp.elements.findIndex((other) => other.id === target.id);
        if (toIndex >= 0) onReorderElement(el.id, toIndex);
      },
    );
  }

  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

  function startElementDrag(comp: Composition, el: Element, mode: Mode, e: ReactPointerEvent) {
    onSelectElement(el.id);
    const startStartTime = el.start_time;
    const startDuration = el.duration ?? comp.duration - el.start_time;
    const origin = comp.start_time + startStartTime;
    const edges =
      mode === "move" ? [origin, origin + startDuration] : mode === "start" ? [origin] : [origin + startDuration];
    startSnappedDrag(e, el.id, edges, (delta) => {
      if (mode === "move") {
        // Un clip qui dure « jusqu'à la fin de la scène » (durée nulle) le reste après un
        // déplacement ; un clip de durée fixe ne doit pas dépasser la fin de la scène.
        const latestStart =
          comp.duration - (el.duration === null ? MIN_DURATION : Math.min(startDuration, comp.duration));
        const newStart = clamp(startStartTime + delta, 0, latestStart);
        onUpdateElementTiming(el.id, newStart, el.duration === null ? null : startDuration);
      } else if (mode === "start") {
        const newStart = clamp(startStartTime + delta, 0, startStartTime + startDuration - MIN_DURATION);
        onTrimElement(el.id, trimElementStart(el, newStart));
      } else {
        const newDuration = clamp(startDuration + delta, MIN_DURATION, comp.duration - startStartTime);
        onUpdateElementTiming(el.id, startStartTime, newDuration);
      }
    });
  }

  // Un calque d'effet se règle dans les bornes de son clip (`origin` : début du clip).
  function startLayerDrag(
    el: Element,
    origin: number,
    clipDuration: number,
    layer: VideoLayer,
    mode: Mode,
    e: ReactPointerEvent,
  ) {
    onSelectElement(el.id);
    onSelectEffect(el.id, layer.id);
    const from = origin + layer.start;
    const to = from + layer.duration;
    const edges = mode === "move" ? [from, to] : mode === "start" ? [from] : [to];
    startSnappedDrag(e, layer.id, edges, (delta) => {
      if (mode === "move") {
        const start = clamp(layer.start + delta, 0, clipDuration - layer.duration);
        onUpdateVideoLayer(el.id, { ...layer, start });
      } else if (mode === "start") {
        const end = layer.start + layer.duration;
        const start = clamp(layer.start + delta, 0, end - MIN_LAYER_DURATION);
        onUpdateVideoLayer(el.id, { ...layer, start, duration: end - start });
      } else {
        const duration = clamp(layer.duration + delta, MIN_LAYER_DURATION, clipDuration - layer.start);
        onUpdateVideoLayer(el.id, { ...layer, duration });
      }
    });
  }

  // Les pistes audio sont globales au projet : leur position/durée se règlent sur la timeline
  // entière (elles peuvent couvrir plusieurs scènes), pas dans les bornes d'une scène.
  function startAudioDrag(track: AudioTrack, mode: Mode, e: ReactPointerEvent) {
    onSelectElement(track.id);
    const startStartTime = track.start_time;
    const startDuration = track.duration ?? Math.max(1, project.duration - track.start_time);
    const end = startStartTime + startDuration;
    const edges = mode === "move" ? [startStartTime, end] : mode === "start" ? [startStartTime] : [end];
    startSnappedDrag(e, track.id, edges, (delta) => {
      if (mode === "move") {
        const latestStart =
          project.duration - (track.duration === null ? MIN_DURATION : Math.min(startDuration, project.duration));
        const newStart = clamp(startStartTime + delta, 0, latestStart);
        onUpdateAudioTiming(track.id, newStart, track.duration === null ? null : startDuration);
      } else if (mode === "start") {
        onTrimAudio(track.id, trimAudioStart(track, clamp(startStartTime + delta, 0, end - MIN_DURATION)));
      } else {
        const newDuration = clamp(startDuration + delta, MIN_DURATION, project.duration - startStartTime);
        onUpdateAudioTiming(track.id, startStartTime, newDuration);
      }
    });
  }

  const activeComp = project.compositions.find((c) => c.id === activeCompositionId);
  const query = searchQuery.trim().toLowerCase();
  const matchesQuery = (name: string) => query === "" || name.toLowerCase().includes(query);
  // Une ligne par élément (et par piste audio), plutôt qu'une ligne par type contenant tous les
  // éléments de ce type superposés — sinon plusieurs éléments actifs en même temps se recouvrent
  // visuellement dans la même ligne.
  const visibleElements = activeComp?.elements.filter((el) => matchesQuery(el.name)) ?? [];
  // Le dessus de la pile (dernier du tableau) en haut, comme dans le panneau des calques.
  const shownElements = [...visibleElements].reverse();
  // Pistes globales au projet : toujours affichées, quelle que soit la scène active.
  const visibleAudioTracks = project.audio_tracks.filter((track) => matchesQuery(track.name));

  /** Le trait de dépôt : au-dessus de la ligne visée quand on monte, en dessous quand on descend. */
  function reorderMark(id: string): string {
    if (!reorder || reorder.targetId !== id || reorder.id === id) return "";
    const from = visibleElements.findIndex((el) => el.id === reorder.id);
    const to = visibleElements.findIndex((el) => el.id === id);
    return to > from ? " drop-above" : " drop-below";
  }

  return (
    <section className="editor-timeline">
      {editMenu.menu}
      <div className="timeline-toolbar">
        <div className="timeline-toolbar-left">
          <button type="button" className="timeline-action" onClick={onSplit} disabled={!canSplit}>
            <Scissors size={13} />
            {t("timeline.split")}
          </button>
          <button
            type="button"
            className="timeline-action"
            onClick={onDelete}
            disabled={selectedElementIds.length === 0}
          >
            <Trash2 size={13} />
            {t("timeline.delete")}
          </button>
          <button
            type="button"
            className="timeline-action"
            onClick={onDuplicate}
            disabled={selectedElementIds.length === 0}
          >
            <Copy size={13} />
            {t("timeline.duplicate")}
          </button>
          <span className="timeline-toolbar-divider" />
          <button
            type="button"
            className="timeline-action"
            onClick={() => onReorderComposition(activeCompositionId, -1)}
            disabled={project.compositions.findIndex((c) => c.id === activeCompositionId) <= 0}
            title={t("timeline.moveSceneLeft")}
          >
            <ChevronLeft size={13} />
          </button>
          <button
            type="button"
            className="timeline-action"
            onClick={() => onReorderComposition(activeCompositionId, 1)}
            disabled={
              project.compositions.findIndex((c) => c.id === activeCompositionId) >= project.compositions.length - 1
            }
            title={t("timeline.moveSceneRight")}
          >
            <ChevronRight size={13} />
          </button>
          <button
            type="button"
            className="timeline-action"
            onClick={() => onDuplicateComposition(activeCompositionId)}
            title={t("timeline.duplicateScene")}
          >
            <Copy size={13} />
            {t("timeline.duplicateScene")}
          </button>
          <button
            type="button"
            className="timeline-action"
            onClick={() => onDeleteComposition(activeCompositionId)}
            disabled={project.compositions.length <= 1}
            title={t("timeline.deleteScene")}
          >
            <Trash2 size={13} />
            {t("timeline.deleteScene")}
          </button>
        </div>
        <div className="timeline-toolbar-right">
          <Search size={13} />
          <input
            type="text"
            className="timeline-search"
            placeholder={t("library.searchPlaceholder")}
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
          />
          <input
            type="range"
            min={15}
            max={120}
            value={pxPerSec}
            onChange={(e) => setPxPerSec(Number(e.target.value))}
            className="timeline-zoom"
          />
        </div>
      </div>

      <div className="timeline-body">
        <div className="timeline-labels">
          <div className="timeline-label-row timeline-label-scenes">{t("timeline.scenes")}</div>
          {shownElements.map((el) => (
            <Fragment key={el.id}>
              <div
                className={`timeline-label-row timeline-label-draggable${reorder?.id === el.id ? " dragging" : ""}${reorderMark(el.id)}`}
                data-element-row={el.id}
                title={t("timeline.reorderHint")}
                onPointerDown={(e) => activeComp && startRowDrag(activeComp, el, shownElements, e)}
              >
                <span className="timeline-label-dot" style={{ background: COLOR_BY_TYPE[el.type] }} />
                <span className="timeline-label-name">{el.name}</span>
              </div>
              {el.type === "video" &&
                el.layers?.map((layer) => (
                  <div className="timeline-label-row timeline-layer-row" key={layer.id}>
                    <span className="timeline-label-name">↳ {layerLabel(layer.effect, t, i18n.language)}</span>
                  </div>
                ))}
            </Fragment>
          ))}
          {visibleAudioTracks.map((track) => (
            <div className="timeline-label-row" key={track.id}>
              <span className="timeline-label-dot" style={{ background: "var(--color-audio)" }} />
              <span className="timeline-label-name">{track.name}</span>
            </div>
          ))}
        </div>

        <div className="timeline-lanes" ref={lanesRef} style={{ minWidth: displayDuration * pxPerSec }}>
          <div className="timeline-ruler" onPointerDown={handleRulerPointerDown}>
            {ticks.map((t) => (
              <div className="timeline-tick mono" key={t} style={{ left: t * pxPerSec }}>
                {formatRulerLabel(t)}
              </div>
            ))}
          </div>

          <div className="timeline-lane timeline-lane-scenes" onPointerDown={handleRulerPointerDown}>
            {project.compositions.map((comp, i) => (
              <div
                key={comp.id}
                className={`timeline-scene-block${comp.id === activeCompositionId ? " active" : ""}`}
                style={{
                  left: comp.start_time * pxPerSec,
                  width: Math.max(20, comp.duration * pxPerSec - 2),
                  background: COMP_COLORS[i % COMP_COLORS.length],
                }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onSelectComposition(comp.id);
                }}
              >
                {renamingCompId === comp.id ? (
                  <input
                    autoFocus
                    className="timeline-scene-name-input"
                    defaultValue={comp.name}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    onBlur={(e) => {
                      onRenameComposition(comp.id, e.target.value.trim() || comp.name);
                      setRenamingCompId(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.currentTarget.blur();
                      if (e.key === "Escape") setRenamingCompId(null);
                    }}
                  />
                ) : (
                  <span
                    className="timeline-scene-name"
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setRenamingCompId(comp.id);
                    }}
                    title={t("timeline.renameSceneHint")}
                  >
                    {comp.name}
                  </span>
                )}
                {i < project.compositions.length - 1 && (
                  // NumberField garde le texte en cours de frappe : « 0. » puis « 0.5 » restent tapables
                  // (un champ contrôlé qui renvoie Number("") = 0 effaçait la saisie).
                  <NumberField
                    className="timeline-scene-overlap mono"
                    step={0.1}
                    min={0}
                    value={comp.overlap_next}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(value) => onUpdateOverlap(comp.id, value)}
                    title={t("timeline.overlap")}
                  />
                )}
                <span className="timeline-scene-resize" onPointerDown={(e) => startCompositionResize(comp, e)} />
              </div>
            ))}
            <button
              type="button"
              className="timeline-add-scene"
              style={{
                left:
                  (project.compositions[project.compositions.length - 1]
                    ? project.compositions[project.compositions.length - 1].start_time +
                      project.compositions[project.compositions.length - 1].duration
                    : 0) *
                    pxPerSec +
                  6,
              }}
              onPointerDown={(e) => {
                e.stopPropagation();
                onAddComposition();
              }}
              title={t("timeline.addScene")}
            >
              <Plus size={13} />
            </button>
          </div>

          {activeComp &&
            shownElements.map((el) => {
              const dur = el.duration ?? activeComp.duration - el.start_time;
              const left = (activeComp.start_time + el.start_time) * pxPerSec;
              const width = Math.max(10, dur * pxPerSec - 2);
              const tooLong =
                el.type === "video" &&
                !el.loop_video &&
                exceedsMedia(
                  el.video_offset,
                  sourceElapsed(el.playback_speed, el.layers, dur),
                  1,
                  mediaDuration(el.src),
                );
              const clipLane = (
                <div className="timeline-lane" onPointerDown={handleRulerPointerDown}>
                  <div
                    className={`timeline-clip${selectedElementIds.includes(el.id) ? " selected" : ""}${tooLong ? " beyond-media" : ""}`}
                    title={tooLong ? t("timeline.beyondMedia") : undefined}
                    style={{ left, width, background: COLOR_BY_TYPE[el.type] }}
                    onPointerDown={(e) => startElementDrag(activeComp, el, "move", e)}
                    {...(onEditElement && (el.type === "image" || el.type === "video")
                      ? {
                          onDoubleClick: () => onEditElement(el.id),
                          onContextMenu: (e: React.MouseEvent) => editMenu.open(e, () => onEditElement(el.id)),
                        }
                      : {})}
                  >
                    <span
                      className="timeline-clip-trim"
                      onPointerDown={(e) => startElementDrag(activeComp, el, "start", e)}
                    />
                    <span className="timeline-clip-name">{el.name}</span>
                    <span
                      className="timeline-clip-resize"
                      onPointerDown={(e) => startElementDrag(activeComp, el, "resize", e)}
                    />
                  </div>
                </div>
              );
              return (
                <Fragment key={el.id}>
                  {clipLane}
                  {el.type === "video" &&
                    el.layers?.map((layer) => (
                      <div
                        className="timeline-lane timeline-layer-row"
                        key={layer.id}
                        onPointerDown={handleRulerPointerDown}
                      >
                        <div
                          className={`timeline-clip timeline-layer${selectedEffectId === layer.id ? " selected" : ""}`}
                          style={{
                            left: left + layer.start * pxPerSec,
                            // Ce qui dépasse la fin du clip n'a pas d'effet : ce n'est pas dessiné.
                            width: Math.max(6, Math.min(layer.duration, dur - layer.start) * pxPerSec - 2),
                          }}
                          onPointerDown={(e) =>
                            startLayerDrag(el, activeComp.start_time + el.start_time, dur, layer, "move", e)
                          }
                        >
                          <span
                            className="timeline-clip-trim"
                            onPointerDown={(e) =>
                              startLayerDrag(el, activeComp.start_time + el.start_time, dur, layer, "start", e)
                            }
                          />
                          <span className="timeline-clip-name">{layerLabel(layer.effect, t, i18n.language)}</span>
                          <span
                            className="timeline-clip-resize"
                            onPointerDown={(e) =>
                              startLayerDrag(el, activeComp.start_time + el.start_time, dur, layer, "resize", e)
                            }
                          />
                        </div>
                      </div>
                    ))}
                </Fragment>
              );
            })}

          {visibleAudioTracks.map((track) => {
            const dur = track.duration ?? Math.max(1, project.duration - track.start_time);
            const left = track.start_time * pxPerSec;
            const width = Math.max(10, dur * pxPerSec - 2);
            const tooLong =
              track.duration !== null && exceedsMedia(track.audio_offset, dur, track.speed, mediaDuration(track.src));
            return (
              <div className="timeline-lane" key={track.id} onPointerDown={handleRulerPointerDown}>
                <div
                  className={`timeline-clip${selectedElementIds.includes(track.id) ? " selected" : ""}${tooLong ? " beyond-media" : ""}`}
                  title={tooLong ? t("timeline.beyondMedia") : undefined}
                  style={{ left, width, background: "var(--color-audio)" }}
                  onPointerDown={(e) => startAudioDrag(track, "move", e)}
                  {...(onEditElement
                    ? {
                        onDoubleClick: () => onEditElement(track.id),
                        onContextMenu: (e: React.MouseEvent) => editMenu.open(e, () => onEditElement(track.id)),
                      }
                    : {})}
                >
                  <span className="timeline-clip-trim" onPointerDown={(e) => startAudioDrag(track, "start", e)} />
                  <span className="timeline-clip-name">{track.name}</span>
                  <span className="timeline-clip-resize" onPointerDown={(e) => startAudioDrag(track, "resize", e)} />
                </div>
              </div>
            );
          })}

          {guide !== null && <div className="timeline-snap-guide" style={{ left: guide * pxPerSec }} />}
          <Playhead clock={clock} pxPerSec={pxPerSec} onPointerDown={handleRulerPointerDown} />
        </div>
      </div>
    </section>
  );
}

export default memo(Timeline);
