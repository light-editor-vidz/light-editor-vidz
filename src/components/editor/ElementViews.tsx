import { PAUSED_TOLERANCE_SECONDS, syncMedia } from "../../lib/mediaSync";
import { useStableCallback } from "../../lib/useStableCallback";
import { useTabActive } from "../../lib/menuBridge";
import { VIGNETTE_GRADIENT, videoEffectsStyle } from "../../lib/videoFx";
import {
  boltPaths,
  presetShapes,
  type ActiveEffects,
  type Shape,
  effectsAt,
  motionOf,
  sourceElapsed,
  speedAt,
} from "../../lib/videoLayers";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import type { Element } from "../../bindings/Element";
import { assetUrl } from "../../lib/assetUrl";
import { reportMediaDuration } from "../../lib/mediaDurations";
import { useMediaSource } from "../../lib/useMediaSource";
import KeyedVideoCanvas from "./KeyedVideoCanvas";

/**
 * Vues de rendu des éléments du canvas (texte, image, vidéo — les formes ont déjà `ShapeView`).
 * Mémoïsées : pendant la lecture, le parent re-rend à chaque frame mais les props de ces vues
 * ne changent que si l'élément lui-même change (ou, pour la vidéo, le temps local — nécessaire
 * à la synchronisation).
 */

/** Longueur du modèle (rayon, bordure, ombre) → CSS : `--u` = pixels par unité (1/1000 de la
 * largeur du canvas, posée par `CanvasStage`), comme `LENGTH_UNITS_PER_WIDTH` côté export. */
const units = (value: number) => `calc(var(--u, 1px) * ${value})`;

/** Hauteur de ligne (multiplicateur de la taille de police) quand elle n'est pas réglée. */
const DEFAULT_LINE_HEIGHT = 1.25;
/** Taille de repli (cqw) du mode « auto » tant que la boîte n'a pas pu être mesurée. */
const AUTO_FONT_FALLBACK_CQW = 4;
const AUTO_FONT_MIN_CQW = 0.05;
const AUTO_FONT_MAX_CQW = 100;
const AUTO_FONT_STEPS = 12;

type TextElement = Extract<Element, { type: "text" }>;

function textStyle(element: TextElement, fontSizeCqw: number): CSSProperties {
  return {
    fontSize: `${fontSizeCqw}cqw`,
    fontFamily: element.font_family || undefined,
    fontWeight: element.font_weight === "bold" ? 800 : 500,
    fontStyle: element.font_style ?? undefined,
    letterSpacing: element.letter_spacing ? `${element.letter_spacing}cqw` : undefined,
    lineHeight: element.line_height ?? DEFAULT_LINE_HEIGHT,
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  };
}

/**
 * Plus grande taille de police (cqw) pour laquelle le texte complet tient dans la boîte — même
 * recherche par dichotomie que `autofit_font_size_px` (export). `probe` est une copie masquée du
 * texte, de la largeur de la boîte, dont on mesure la hauteur.
 */
function fitFontSize(box: HTMLElement, probe: HTMLElement): number | null {
  const w = box.clientWidth;
  const h = box.clientHeight;
  if (!w || !h) return null;
  const fits = (cqw: number) => {
    probe.style.fontSize = `${cqw}cqw`;
    return probe.offsetHeight <= h + 0.5 && probe.scrollWidth <= w + 0.5;
  };
  let lo = AUTO_FONT_MIN_CQW;
  let hi = AUTO_FONT_MAX_CQW;
  if (!fits(lo)) return lo;
  for (let i = 0; i < AUTO_FONT_STEPS; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

export const TextElementView = memo(function TextElementView({
  element,
  content,
}: {
  element: TextElement;
  content: string;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const probeRef = useRef<HTMLDivElement>(null);
  const [autoSize, setAutoSize] = useState<number | null>(null);
  const isAuto = element.font_size === null;

  // Taille « auto » : mesurée sur le texte complet (pas sur le texte partiellement révélé), et
  // recalculée quand la boîte est redimensionnée.
  useLayoutEffect(() => {
    if (!isAuto) return;
    const box = boxRef.current;
    const probe = probeRef.current;
    if (!box || !probe) return;
    // Chaque mesure force plusieurs mises en page (une dichotomie de 13 pas) : pendant un
    // redimensionnement elles sont regroupées à une par image, et sautées si la boîte n'a pas changé.
    let frame = 0;
    let lastW = -1;
    let lastH = -1;
    const update = () => {
      frame = 0;
      if (box.clientWidth === lastW && box.clientHeight === lastH) return;
      lastW = box.clientWidth;
      lastH = box.clientHeight;
      setAutoSize(fitFontSize(box, probe));
    };
    lastW = -1;
    update(); // la première mesure est immédiate (pas d'image sans taille)
    const observer = new ResizeObserver(() => {
      if (!frame) frame = requestAnimationFrame(update);
    });
    observer.observe(box);
    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [
    isAuto,
    element.content,
    element.font_family,
    element.font_weight,
    element.font_style,
    element.letter_spacing,
    element.line_height,
  ]);

  const fontSize = element.font_size ?? autoSize ?? AUTO_FONT_FALLBACK_CQW;
  return (
    <div
      ref={boxRef}
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems:
          element.vertical_alignment === "top"
            ? "flex-start"
            : element.vertical_alignment === "bottom"
              ? "flex-end"
              : "center",
        justifyContent:
          element.alignment === "left" ? "flex-start" : element.alignment === "right" ? "flex-end" : "center",
        textAlign: element.alignment,
        color: element.color,
        background: element.background_color ?? undefined,
        // Flou et décalage de l'ombre : 2,5 / 5 unités, comme `SHADOW_*_FRACTION` côté export.
        textShadow: element.text_shadow ? `${units(2.5)} ${units(2.5)} ${units(5)} ${element.text_shadow}` : undefined,
        textDecoration:
          element.underline && element.strikethrough
            ? "underline line-through"
            : element.underline
              ? "underline"
              : element.strikethrough
                ? "line-through"
                : undefined,
        pointerEvents: "none",
        ...textStyle(element, fontSize),
      }}
    >
      {isAuto && (
        <div
          ref={probeRef}
          aria-hidden
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: "100%",
            visibility: "hidden",
            ...textStyle(element, 1),
          }}
        >
          {element.content}
        </div>
      )}
      {content}
    </div>
  );
});

/** Style du média selon le mode d'ajustement : le conteneur (flex, centré, rogné) porte le fond ;
 * `fit-width` / `fit-height` fixent une seule dimension et laissent l'autre déborder (rognée),
 * comme `fit_scale` côté export. */
function mediaFit(mode: Extract<Element, { type: "image" | "video" }>["fit_mode"]): CSSProperties {
  switch (mode) {
    case "stretch":
      return { width: "100%", height: "100%", objectFit: "fill" };
    case "cover":
      return { width: "100%", height: "100%", objectFit: "cover" };
    case "fit-width":
      return { width: "100%", height: "auto", flexShrink: 0 };
    case "fit-height":
      return { width: "auto", height: "100%", flexShrink: 0 };
    default:
      return { width: "100%", height: "100%", objectFit: "contain" };
  }
}

/** Conteneur rogné d'une image/vidéo : rayon d'angle, bordure intérieure (en unités du modèle). */
function mediaFrameStyle(element: Extract<Element, { type: "image" | "video" }>): CSSProperties {
  return {
    position: "relative",
    width: "100%",
    height: "100%",
    overflow: "hidden",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    background: element.background_color ?? undefined,
    borderRadius: element.corner_radius ? units(element.corner_radius) : undefined,
    ...(element.border_color
      ? {
          borderWidth: units(element.border_width ?? 2),
          borderStyle: "solid" as const,
          borderColor: element.border_color,
        }
      : {}),
    boxSizing: "border-box",
  };
}

export const ImageElementView = memo(function ImageElementView({
  element,
  projectDir,
  panTransform,
}: {
  element: Extract<Element, { type: "image" }>;
  projectDir: string;
  panTransform: string;
}) {
  return (
    <div style={mediaFrameStyle(element)}>
      <img
        src={assetUrl(projectDir, element.src)}
        alt={element.name}
        style={{
          ...mediaFit(element.fit_mode),
          pointerEvents: "none",
          transform: panTransform || undefined,
        }}
      />
    </div>
  );
});

/** Flash et éclair d'un calque d'effet, par-dessus la vidéo (`draw_overlay` à l'export). */
function LayerOverlay({ shapes, flash, bolt }: Pick<ActiveEffects, "flash" | "bolt"> & { shapes: Shape[] }) {
  if (shapes.length === 0 && flash <= 0 && !bolt) return null;
  const strokes: [string, number][] = [
    ["rgba(140,180,255,0.59)", 14],
    ["#fff", 4],
  ];
  return (
    <svg
      className="video-layer-overlay"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}
    >
      {shapes.map((shape, i) => {
        const points = shape.points.map(([x, y]) => `${x * 100},${y * 100}`).join(" ");
        const color = `rgb(${shape.color.join(",")})`;
        return shape.width === null ? (
          <polygon key={i} points={points} fill={color} opacity={shape.alpha} />
        ) : (
          <polyline
            key={i}
            points={points}
            fill="none"
            stroke={color}
            opacity={shape.alpha}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
            style={{ strokeWidth: units(shape.width) }}
          />
        );
      })}
      {flash > 0 && <rect width="100" height="100" fill="#fff" opacity={flash} />}
      {bolt &&
        strokes.map(([color, width]) =>
          boltPaths(bolt.x, bolt.variant).map((points, i) => (
            <polyline
              key={`${width}-${i}`}
              points={points.map(([x, y]) => `${x * 100},${y * 100}`).join(" ")}
              fill="none"
              stroke={color}
              vectorEffect="non-scaling-stroke"
              style={{ strokeWidth: units(width) }}
            />
          )),
        )}
    </svg>
  );
}

interface VideoViewProps {
  element: Extract<Element, { type: "video" }>;
  projectDir: string;
  localTime: number;
  /** Durée du clip sur la timeline (résolue) : les calques d'effet s'y rapportent. */
  clipDuration?: number;
  /** Hauteur / largeur du projet : les dessins des effets gardent leurs proportions. */
  aspect?: number;
  playing: boolean;
  panTransform: string;
}

export const VideoElementView = memo(function VideoElementView(props: VideoViewProps) {
  // Lire les pixels (fond vert) exige un chargement CORS, que `<video>` ne prend en compte qu'à sa
  // création : activer ou retirer le fond vert recrée la vue.
  return <VideoElementBody key={props.element.chroma_key ? "keyed" : "plain"} {...props} />;
});

function VideoElementBody({
  element,
  projectDir,
  localTime,
  clipDuration = Infinity,
  aspect = 9 / 16,
  playing,
  panTransform,
}: VideoViewProps) {
  const tabActive = useTabActive();
  const ref = useRef<HTMLVideoElement>(null);
  const [mediaError, setError] = useState<{ code: number; message: string } | null>(null);
  const {
    src: mediaSrc,
    usingBlob,
    blobError,
    fallBack,
  } = useMediaSource(projectDir, element.src, {
    readablePixels: !!element.chroma_key,
  });
  const { t } = useTranslation();
  const [keyingFailed, setKeyingFailed] = useState(false);
  const onKeyingUnavailable = useCallback(() => setKeyingFailed(true), []);
  const keyed = !!element.chroma_key && !keyingFailed;
  const clipTime = Math.max(0, localTime - element.start_time);
  const effects = effectsAt(element.layers, clipTime, clipDuration);
  const speed = speedAt(element.playback_speed, element.layers, clipTime);
  const frozen = speed === 0;
  const colorFilter = effects.colorFilter ?? element.color_filter;
  // Zoom et secousse d'un calque par-dessus le Ken Burns, comme à l'export.
  const motion = motionOf(effects);
  const transform =
    motion.scale > 1
      ? `translate(${motion.x}%, ${motion.y}%) scale(${motion.scale}) ${panTransform}`.trim()
      : panTransform || undefined;

  // Un échec de chargement du repli blob est affiché comme erreur de décodage.
  const error = blobError ? { code: 0, message: blobError } : mediaError;

  // Réglages : seulement quand ils changent (pas à chaque image de lecture).
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    // À 0 (arrêt sur image), la vidéo est mise en pause plus bas.
    if (speed > 0) video.playbackRate = speed;
    // Le volume et le muet de l'élément s'appliquent aussi en preview (même comportement
    // qu'à l'export).
    video.volume = Math.min(1, Math.max(0, element.volume));
    video.muted = element.muted || element.volume <= 0.001;
  }, [speed, element.volume, element.muted, mediaSrc]);

  const seekWaiting = useRef(false);
  const handleSeeked = (video: HTMLVideoElement) => {
    if (!seekWaiting.current) return;
    seekWaiting.current = false;
    if (!playing) syncMedia(video, sourceTarget(video), false, speed);
  };

  /** La position dans la source qui correspond à l'horloge de l'éditeur. */
  const sourceTarget = useStableCallback((video: HTMLVideoElement) => {
    let targetTime = sourceElapsed(element.playback_speed, element.layers, clipTime) + element.video_offset;
    // Une fois la source vidéo épuisée (élément plus long que la source), soit on boucle
    // (retour au point d'entrée `video_offset`), soit on fige sur la dernière frame — sans quoi
    // `currentTime` continue de dépasser `duration`, ce que le navigateur clamp en boucle et
    // qui produit un scintillement visible.
    const sourceDuration = video.duration;
    if (sourceDuration > 0 && targetTime >= sourceDuration) {
      const loopSpan = sourceDuration - element.video_offset;
      targetTime =
        element.loop_video && loopSpan > 0.05
          ? ((targetTime - element.video_offset) % loopSpan) + element.video_offset
          : sourceDuration - 0.05;
      targetTime = Math.max(0, targetTime);
    }
    return targetTime;
  });

  // Lecture / pause : seulement quand `playing` change ou quand la source arrive.
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    if (playing) {
      // Se placer avant de démarrer : après un ralenti, la vidéo est arrêtée au milieu de sa source
      // et repartirait un instant de là avant de revenir au début.
      const target = sourceTarget(video);
      // Se placer lève aussi l'état « terminée » d'une source jouée jusqu'au bout.
      if (Math.abs(video.currentTime - target) > PAUSED_TOLERANCE_SECONDS) video.currentTime = target;
    }
    if (playing && !frozen && !video.ended) {
      video.play().catch((e: unknown) => {
        // Une pause qui interrompt un démarrage n'est pas un refus : relancer la lecture ici la
        // ferait continuer alors que l'éditeur est en pause.
        if ((e as DOMException | null)?.name === "AbortError") return;
        // Politique d'autoplay : si la lecture avec son est refusée, rejouer en muet plutôt
        // que de figer la vidéo.
        video.muted = true;
        video.play().catch(() => {});
      });
    } else {
      video.pause();
    }
  }, [playing, frozen, mediaSrc, sourceTarget]);

  // Synchronisation de la position sur l'horloge de l'éditeur (à chaque image : un test de
  // dérive ; voir `syncMedia` pour les seuils).
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    // En pause (glissement de la tête de lecture), un nouveau saut annulerait celui en cours avant
    // que son image ne s'affiche : on attend la fin du premier, puis on va à la dernière position.
    if (!playing && video.seeking) {
      seekWaiting.current = true;
      return;
    }
    const targetTime = sourceTarget(video);
    syncMedia(video, targetTime, playing && !frozen && !video.ended, speed);
  }, [
    localTime,
    playing,
    mediaSrc,
    element.start_time,
    element.video_offset,
    element.playback_speed,
    element.layers,
    element.loop_video,
    clipTime,
    speed,
    frozen,
    sourceTarget,
  ]);

  return (
    <div
      style={{
        ...mediaFrameStyle(element),
        ...(effects.blur > 0 ? { filter: `blur(${units(effects.blur)})` } : {}),
      }}
    >
      <video
        ref={ref}
        onSeeked={(e) => handleSeeked(e.currentTarget)}
        crossOrigin={element.chroma_key ? "anonymous" : undefined}
        src={mediaSrc ?? undefined}
        style={{
          ...mediaFit(element.fit_mode),
          ...videoEffectsStyle({ color_filter: colorFilter, crop: element.crop }),
          pointerEvents: "none",
          transform,
          // Détourée, la vidéo ne sert plus que de source : le canvas la montre.
          ...(keyed ? { position: "absolute", opacity: 0 } : {}),
        }}
        // Un onglet masqué (ils restent montés) ne garde pas ses vidéos préchargées en mémoire.
        preload={tabActive ? "auto" : "metadata"}
        loop={element.loop_video}
        onError={(e) => {
          const failure = e.currentTarget.error;
          // Le flux `lvmedia://` refusé par la webview : on retente avec l'URL blob avant de
          // signaler une erreur à l'utilisateur.
          if (!usingBlob) {
            fallBack();
            return;
          }
          setError({ code: failure?.code ?? 0, message: failure?.message ?? "" });
        }}
        onLoadedMetadata={(e) => reportMediaDuration(projectDir, element.src, e.currentTarget.duration)}
        onLoadedData={() => setError(null)}
      />
      {keyed && (
        <KeyedVideoCanvas
          videoRef={ref}
          chromaKey={element.chroma_key!}
          crop={element.crop}
          colorFilter={colorFilter}
          onUnavailable={onKeyingUnavailable}
          style={{ ...mediaFit(element.fit_mode), pointerEvents: "none", transform }}
        />
      )}
      <LayerOverlay
        shapes={presetShapes(element.layers, clipTime, clipDuration, element.width / (element.height * aspect))}
        flash={effects.flash}
        bolt={effects.bolt}
      />
      {keyingFailed && element.chroma_key && (
        <div className="video-keying-notice" role="status">
          {t("canvas.chromaUnavailable")}
        </div>
      )}
      {!keyed && colorFilter === "vignette" && (
        <div
          className="video-vignette"
          style={{ position: "absolute", inset: 0, pointerEvents: "none", background: VIGNETTE_GRADIENT }}
        />
      )}
      {error && (
        <div className="video-error-overlay">
          <span>{t("canvas.videoDecodeError")}</span>
          <span className="video-error-detail">
            {t("canvas.videoDecodeErrorCode", { code: error.code })}
            {error.message ? ` — ${error.message}` : ""}
          </span>
        </div>
      )}
    </div>
  );
}
