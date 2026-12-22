import type { VoiceCleanup } from "../../lib/voice";
import {
  listMediaSubs,
  removeMediaSub,
  saveMediaSub,
  type AddReport,
  type MediaOrigin,
  type MediaSubEntry,
} from "../../lib/subs/commands";
// Le pont entre la vue Vidéo et le moteur Rust (`commands/video_tool.rs`). Il a la forme de l'API
// que LightCutVidz exposait depuis Electron : les composants n'ont pas à savoir qu'ils tournent
// dans Tauri. Les tests substituent une maquette via `window.electronAPI`.

import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ask } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import i18n from "i18next";
import { translations } from "./i18n";

export interface QueueJob {
  id: number;
  name: string;
  format: string;
  status: "queued" | "running" | "done" | "error" | "cancelled";
  progress: number;
  outputPath: string;
  error: string | null;
  notice?: string | null;
}

export interface RecentEntry {
  kind: "video";
  path: string;
  name: string;
  dir: string;
  openedAt: number;
}

export interface ExportRequest {
  inputPath: string;
  outputPath: string;
  segments: { start: number; end: number }[];
  speed: number;
  crop: { x: number; y: number; w: number; h: number } | null;
  filter: string;
  rotation?: number;
  straighten?: number;
  perspectiveH?: number;
  perspectiveV?: number;
  muted: boolean;
  format: string;
  quality?: "high" | "balanced" | "small";
  resolution?: number | null;
  reframe?: { aspect: string; mode: "blur" | "crop" } | null;
  stabilize?: "off" | "light" | "normal" | "strong";
  hardware?: string | null;
  gifWidth?: number;
  gifFps?: number;
  loudness?: number | null;
  voice?: VoiceCleanup | null;
  subtitles?: {
    cues: {
      id?: number;
      start: number;
      end: number;
      text: string;
      words?: { start: number; end: number; text: string }[];
    }[];
    style: {
      fontFamily: string;
      fontSize: number;
      color: string;
      outlineColor: string;
      outlineWidth: number;
      backgroundColor: string;
      backgroundOpacity: number;
      position: "top" | "middle" | "bottom";
      accentColor: string;
    };
    animation: string;
  } | null;
}

export interface Sequence {
  start: number;
  end: number;
}

export interface VideoApi {
  getPathForFile: (file: File) => string;
  toFileUrl: (filePath: string) => Promise<string>;
  /** La même vidéo par HTTP local : le WebView de Linux refuse les protocoles internes dans `<video>`. */
  toStreamUrl: (url: string) => Promise<string>;
  /** Les sous-titres associés à ce fichier. */
  listSubs: (path: string) => Promise<MediaSubEntry[]>;
  saveSub: (path: string, entry: MediaSubEntry) => Promise<void>;
  removeSub: (path: string, id: string) => Promise<void>;
  /** À appeler avant l'export : le fichier écrit rejoindra ces projets. */
  addAfterExport: (
    outputPath: string,
    projects: string[],
    srt: string | null,
    origin?: MediaOrigin | null,
  ) => Promise<void>;
  onAddedToProjects: (callback: (report: AddReport) => void) => () => void;
  openVideo: () => Promise<string | null>;
  saveVideo: (defaultName?: string, format?: string) => Promise<string | null>;
  cancelFfmpeg: () => Promise<void>;
  getCapabilities: () => Promise<{ hardware: string[]; stabilization: boolean }>;
  queueAdd: (options: unknown) => Promise<{ id: number }>;
  queueList: () => Promise<QueueJob[]>;
  queueCancel: (id: number) => Promise<boolean>;
  queueClearFinished: () => Promise<void>;
  queueReveal: (id: number) => Promise<void>;
  onQueueUpdate: (callback: (jobs: QueueJob[]) => void) => () => void;
  listRecent: () => Promise<RecentEntry[]>;
  removeRecent: (path: string) => Promise<void>;
  clearRecent: () => Promise<void>;
  /** `force`: transcode even when the file looks playable (the webview lacks the codec). */
  previewVideo: (filePath: string, force?: boolean) => Promise<string>;
  /** Les séquences de la vidéo, coupées à chaque changement de plan. */
  detectScenes: (path: string) => Promise<Sequence[]>;
  /** Les silences de la bande son (`null` : pas de piste audio). */
  detectSilences: (path: string, thresholdDb: number, minSilence: number) => Promise<Sequence[] | null>;
  /** `count` vignettes (data URL) réparties sur la vidéo, pour la frise de la timeline. */
  videoThumbnails: (path: string, count: number) => Promise<string[]>;
  /** Une vignette (data URL, `""` si indisponible) par instant demandé. */
  videoFrames: (path: string, times: number[]) => Promise<string[]>;
  /** Une image de la vidéo à cet instant (secondes de la source), en PNG pleine taille : son chemin. */
  captureFrame: (path: string, time: number) => Promise<string>;
  /** Copie une capture là où l'utilisateur le choisit ; le chemin écrit, ou `null` s'il renonce. */
  saveCapture: (capture: string, defaultName: string) => Promise<string | null>;
  /** Sépare la piste audio dans un fichier ; son chemin, ou `null` si la vidéo n'a pas de son. */
  extractAudio: (path: string) => Promise<string | null>;
  /** Fusionne ces séquences, dans cet ordre, en une nouvelle vidéo : renvoie son chemin. */
  mergeSequences: (path: string, sequences: Sequence[]) => Promise<string>;
  openSubtitleFile: () => Promise<{ filePath: string; content: string } | null>;
  onPreviewProgress: (callback: (progress: number) => void) => () => void;
  /** `onQueued` reçoit l'identifiant du travail dès qu'il est dans la file (position d'attente). */
  exportVideo: (
    options: ExportRequest,
    onQueued?: (id: number) => void,
  ) => Promise<{ success: boolean; outputPath: string; notice?: string | null }>;
  onProgress: (callback: (progress: number) => void) => () => void;
}

declare global {
  interface Window {
    electronAPI: Partial<VideoApi>;
  }
}

const subscribe = <T>(event: string, callback: (payload: T) => void): (() => void) => {
  let off: (() => void) | undefined;
  let cancelled = false;
  listen<T>(event, (e) => callback(e.payload))
    .then((fn) => (cancelled ? fn() : (off = fn)))
    .catch(() => {});
  return () => {
    cancelled = true;
    off?.();
  };
};

// Les exports lancés depuis la fenêtre d'export (qui les attend) : « Arrêter » les annule où
// qu'ils en soient dans la file. Chaque onglet Vidéo (`owner`) a les siens : fermer la fenêtre de
// l'un n'annule rien chez l'autre, et sa barre de progression ne suit que ses travaux.
interface OwnerState {
  dialogJobs: Set<number>;
  progressListeners: Set<(pct: number) => void>;
}
const ownerStates = new Map<string, OwnerState>();
const ownerState = (owner: string): OwnerState => {
  let state = ownerStates.get(owner);
  if (!state) ownerStates.set(owner, (state = { dialogJobs: new Set(), progressListeners: new Set() }));
  return state;
};

/** Convertit un fichier local en URL lisible par `<video>` (protocole `asset:`), après l'avoir autorisé. */
async function fileUrl(path: string): Promise<string> {
  await invoke("audio_allow_asset", { path });
  return assetUrl(path);
}

/** Le fichier local derrière chaque URL `asset:` donnée au lecteur. */
const localPaths = new Map<string, string>();
const assetUrl = (path: string) => {
  const url = convertFileSrc(path);
  localPaths.set(url, path);
  return url;
};

const makeTauriApi = (owner: string): VideoApi => {
  const { dialogJobs, progressListeners } = ownerState(owner);
  return {
    getPathForFile: () => "",
    toFileUrl: fileUrl,
    toStreamUrl: (url) => invoke<string>("video_stream_url", { path: localPaths.get(url) ?? url }),
    listSubs: listMediaSubs,
    saveSub: saveMediaSub,
    removeSub: removeMediaSub,
    addAfterExport: (outputPath, projects, srt, origin = null) =>
      invoke("video_add_after_export", { outputPath, projects, srt, origin }),
    onAddedToProjects: (callback) => subscribe<AddReport>("video-export-added", callback),
    openVideo: () => invoke<string | null>("video_pick_file"),
    saveVideo: async (defaultName, format) => {
      const choice = await invoke<{ path: string; confirm_overwrite: boolean } | null>("video_pick_output", {
        defaultName: defaultName ?? null,
        format: format ?? "",
      });
      if (!choice) return null;
      if (choice.confirm_overwrite) {
        const name = choice.path.split(/[\\/]/).pop() ?? choice.path;
        const lang = i18n.resolvedLanguage === "fr" ? "fr" : "en";
        const ok = await ask(translations[lang].overwrite_confirm(name), { kind: "warning" });
        if (!ok) return null;
      }
      return choice.path;
    },
    cancelFfmpeg: async () => {
      await Promise.all([...dialogJobs].map((id) => invoke("video_queue_cancel", { id })));
      await invoke("video_cancel_preview", { owner });
    },
    getCapabilities: () => invoke("video_capabilities"),
    queueAdd: async (options) => ({ id: await invoke<number>("video_queue_add", { options }) }),
    queueList: () => invoke("video_queue_list"),
    queueCancel: (id) => invoke("video_queue_cancel", { id }),
    queueClearFinished: () => invoke("video_queue_clear_finished"),
    queueReveal: async (id) => {
      const jobs = await invoke<QueueJob[]>("video_queue_list");
      const job = jobs.find((j) => j.id === id);
      if (job && job.status === "done") await revealItemInDir(job.outputPath);
    },
    onQueueUpdate: (callback) => subscribe<QueueJob[]>("video-queue", callback),
    listRecent: async () => {
      const items = await invoke<{ path: string; name: string; dir: string }[]>("video_recent_list");
      return items.map((i) => ({ kind: "video" as const, openedAt: 0, ...i }));
    },
    removeRecent: (path) => invoke("video_recent_forget", { path }),
    clearRecent: () => invoke("video_recent_forget", { path: null }),
    previewVideo: async (filePath, force = false) => {
      const preview = await invoke<{ path: string; transcoded: boolean }>("video_preview", {
        path: filePath,
        force,
        owner,
      });
      return assetUrl(preview.path);
    },
    detectScenes: (path) => invoke<Sequence[]>("video_detect_scenes", { path, owner }),
    detectSilences: (path, thresholdDb, minSilence) =>
      invoke<Sequence[] | null>("video_detect_silences", { path, thresholdDb, minSilence, owner }),
    videoThumbnails: (path, count) => invoke<string[]>("video_thumbnails", { path, count }),
    videoFrames: (path, times) => invoke<string[]>("video_frames", { path, times }),
    captureFrame: (path, time) => invoke<string>("video_capture_frame", { path, time }),
    saveCapture: async (capture, defaultName) => {
      const choice = await invoke<{ path: string; confirm_overwrite: boolean } | null>("video_pick_capture_output", {
        defaultName,
      });
      if (!choice) return null;
      if (choice.confirm_overwrite) {
        // L'extension a été complétée après le dialogue natif : c'est à nous de demander.
        const name = choice.path.split(/[\\/]/).pop() ?? choice.path;
        if (!(await ask(i18n.t("audioTool.overwriteConfirm", { name }), { kind: "warning" }))) return null;
      }
      await invoke("video_save_capture", { capture, destination: choice.path });
      return choice.path;
    },
    extractAudio: (path) => invoke<string | null>("video_extract_audio", { path, owner }),
    mergeSequences: (path, sequences) => invoke<string>("video_merge_sequences", { path, sequences, owner }),
    openSubtitleFile: async () => {
      const r = await invoke<{ path: string; content: string } | null>("video_pick_subtitles");
      return r && { filePath: r.path, content: r.content };
    },
    onPreviewProgress: (callback) =>
      subscribe<{ owner: string; percent: number }>("video-preview-progress", (p) => {
        if (p.owner === owner) callback(p.percent);
      }),
    // La fenêtre d'export attend la fin de son travail : il passe par la file, dont les
    // instantanés disent où il en est.
    exportVideo: async (options, onQueued) => {
      // Écouter d'abord, puis relire la file : un travail vite terminé ne laisse pas la fenêtre en attente.
      let onJobs: (jobs: QueueJob[]) => void = () => {};
      const off = await listen<QueueJob[]>("video-queue", (e) => onJobs(e.payload));
      let id: number;
      try {
        id = await invoke<number>("video_queue_add", { options });
      } catch (e) {
        off();
        throw e;
      }
      dialogJobs.add(id);
      onQueued?.(id);
      return new Promise((resolve, reject) => {
        const done = () => {
          onJobs = () => {};
          off();
          dialogJobs.delete(id);
        };
        onJobs = (jobs) => {
          const job = jobs.find((j) => j.id === id);
          if (!job) return;
          progressListeners.forEach((l) => l(job.progress));
          if (job.status === "done") {
            done();
            resolve({ success: true, outputPath: job.outputPath, notice: job.notice });
          } else if (job.status === "error") {
            done();
            reject(new Error(job.error ?? "Export failed"));
          } else if (job.status === "cancelled") {
            done();
            reject(new Error("cancelled"));
          }
        };
        invoke<QueueJob[]>("video_queue_list")
          .then((jobs) => onJobs(jobs))
          .catch(() => {});
      });
    },
    onProgress: (callback) => {
      progressListeners.add(callback);
      return () => progressListeners.delete(callback);
    },
  };
};

const tauriApis = new Map<string, VideoApi>();

/**
 * L'API de la vue : la maquette des tests si elle existe, sinon le moteur Tauri. `owner` identifie
 * l'onglet Vidéo : l'aperçu, l'annulation et la progression ne concernent que lui.
 */
export function getApi(owner = ""): VideoApi {
  let api = tauriApis.get(owner);
  if (!api) tauriApis.set(owner, (api = makeTauriApi(owner)));
  return { ...api, ...(typeof window !== "undefined" ? (window.electronAPI ?? {}) : {}) } as VideoApi;
}
