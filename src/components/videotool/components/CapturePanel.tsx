import { useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { getApi } from "../api";
import { useT } from "../i18n";
import { formatTimePrecise, parseTimeInput } from "../utils/time";
import { CameraIcon } from "./icons";
import "./CapturePanel.css";

interface Props {
  videoPath: string;
  /** Le temps de la source affiché par le lecteur (secondes). */
  getCurrentTime: () => number;
  /** Durée de la source (secondes). */
  duration: number;
  /** Un temps saisi, tel qu'affiché sur la barre (coupes retirées), vers le temps de la source. */
  toSourceTime: (shown: number) => number;
  owner?: string;
  onOpenImage: (path: string) => void;
  onMessage: (message: string) => void;
}

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** Prend une image de la vidéo (celle qui est affichée, ou à un temps saisi), puis propose de
 * l'enregistrer dans un dossier ou de l'ouvrir dans l'onglet Image. */
export default function CapturePanel({
  videoPath,
  getCurrentTime,
  duration,
  toSourceTime,
  owner,
  onOpenImage,
  onMessage,
}: Props) {
  const { t } = useT();
  const [timeText, setTimeText] = useState("");
  const [capture, setCapture] = useState<{ path: string; time: number } | null>(null);
  const [busy, setBusy] = useState(false);

  const take = async (time: number) => {
    // Une image exactement à la dernière seconde n'existe pas toujours : on reste juste avant.
    const at = Math.max(0, Math.min(time, duration - 0.05));
    setBusy(true);
    try {
      const path = await getApi(owner).captureFrame(videoPath, at);
      setCapture({ path, time: at });
    } catch (err) {
      console.error("Capturing a frame failed:", err);
      onMessage(t.capture_error);
    } finally {
      setBusy(false);
    }
  };

  const typed = parseTimeInput(timeText);
  const typedValid = typed !== null && typed >= 0 && typed <= duration;

  const save = async () => {
    if (!capture) return;
    const stem = baseName(videoPath).replace(/\.[^.]+$/, "");
    const stamp = formatTimePrecise(capture.time).replace(/[:.]/g, "-");
    try {
      const saved = await getApi(owner).saveCapture(capture.path, `${stem} ${stamp}.png`);
      if (saved) onMessage(t.capture_saved);
    } catch (err) {
      console.error("Saving the capture failed:", err);
      onMessage(t.capture_save_error);
    }
  };

  return (
    <>
      <button className="capture-btn" disabled={busy} title={t.capture_now} onClick={() => void take(getCurrentTime())}>
        <CameraIcon />
        <span>{t.capture}</span>
      </button>
      <form
        className="capture-time"
        onSubmit={(e) => {
          e.preventDefault();
          if (typedValid) void take(toSourceTime(typed));
        }}
      >
        <input
          className="capture-time-input"
          value={timeText}
          placeholder="0:00.0"
          aria-label={t.capture_time}
          onChange={(e) => setTimeText(e.target.value)}
        />
        <button type="submit" className="capture-btn" disabled={busy || !typedValid}>
          {t.capture_at}
        </button>
      </form>
      {capture && (
        <div className="capture-result" role="dialog" aria-label={t.capture_title}>
          <img src={convertFileSrc(capture.path)} alt="" />
          <div className="capture-result-actions">
            <button className="btn-ghost" onClick={() => void save()}>
              {t.capture_save}
            </button>
            <button
              className="btn-ghost"
              onClick={() => {
                onOpenImage(capture.path);
                setCapture(null);
              }}
            >
              {t.capture_open}
            </button>
            <button className="btn-ghost" onClick={() => setCapture(null)}>
              {t.capture_close}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
