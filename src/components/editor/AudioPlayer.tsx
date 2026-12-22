import { useEffect, useRef } from "react";
import type { AudioTrack } from "../../bindings/AudioTrack";
import type { Project } from "../../bindings/Project";
import { reportMediaDuration } from "../../lib/mediaDurations";
import { useMediaSource } from "../../lib/useMediaSource";
import { audioFadeGain, audioSourceTime, isAudioTrackActive, isTrackAudible } from "../../lib/audio";
import { syncMedia } from "../../lib/mediaSync";
import { useClockValue, type PlaybackClock } from "../../lib/playbackClock";
import { duckGain, type VoiceRange } from "../../lib/ducking";
import { useVoiceRanges } from "../../lib/useVoiceRanges";

interface TrackProps {
  track: AudioTrack;
  projectDir: string;
  projectDuration: number;
  clock: PlaybackClock;
  playing: boolean;
  audible: boolean;
  voices: VoiceRange[];
}

function SingleAudio({ track, projectDir, projectDuration, clock, playing, audible, voices }: TrackProps) {
  const ref = useRef<HTMLAudioElement>(null);
  const { src: mediaSrc, usingBlob, fallBack } = useMediaSource(projectDir, track.src);
  // Seul le volume (qui ne varie que pendant un fondu) fait re-rendre la piste : la position, elle,
  // change à chaque image et est suivie hors de React (abonnement ci-dessous).
  const gain = useClockValue(clock, (t) =>
    audible ? audioFadeGain(track, t, projectDuration) * duckGain(voices, t, track.duck_db) : 0,
  );
  const volume = Math.min(1, Math.max(0, track.volume)) * gain;

  useEffect(() => {
    if (ref.current) ref.current.volume = volume;
  }, [volume]);

  // Vitesse : la hauteur du son est conservée, comme le filtre `atempo` de l'export.
  useEffect(() => {
    const audio = ref.current;
    if (!audio) return;
    audio.playbackRate = track.speed;
    audio.preservesPitch = true;
  }, [track.speed, mediaSrc]);

  // Lecture, pause et position suivent l'horloge à chaque changement de celle-ci, sans re-rendu
  // (voir `syncMedia` : saut, ajustement de vitesse ou rien). La piste se tait dès la fin de son
  // clip ou de son fichier, sans attendre un rendu.
  useEffect(() => {
    // `play`/`pause` ne sont demandés qu'au changement d'état.
    let wanted: boolean | null = null;
    const sync = () => {
      const audio = ref.current;
      if (!audio) return;
      const time = clock.get();
      // `track.start_time` est absolu sur la timeline globale (pistes non rattachées aux scènes).
      const target = audioSourceTime(track, time);
      const past = audio.duration > 0 && target >= audio.duration;
      const inClip = isAudioTrackActive(track.start_time, track.duration, time) && !past;
      const next = inClip && playing;
      if (next !== wanted) {
        wanted = next;
        if (next) audio.play().catch(() => {});
        else audio.pause();
      }
      if (inClip) syncMedia(audio, target, playing, track.speed);
    };
    sync();
    return clock.subscribe(sync);
  }, [playing, clock, track, mediaSrc]);

  return (
    <audio
      ref={ref}
      src={mediaSrc ?? undefined}
      preload="auto"
      onLoadedMetadata={(e) => reportMediaDuration(projectDir, track.src, e.currentTarget.duration)}
      onError={() => !usingBlob && fallBack()}
    />
  );
}

/** Lecture des pistes audio globales du projet, synchronisée sur l'horloge de l'éditeur
 * (invisible). */
export default function AudioPlayer({
  project,
  projectDir,
  clock,
  playing,
}: {
  project: Project;
  projectDir: string;
  clock: PlaybackClock;
  playing: boolean;
}) {
  const voices = useVoiceRanges(project, projectDir);
  return (
    <>
      {project.audio_tracks.map((track) => (
        <SingleAudio
          key={track.id}
          track={track}
          projectDir={projectDir}
          projectDuration={project.duration}
          clock={clock}
          playing={playing}
          audible={isTrackAudible(track, project.audio_tracks)}
          voices={voices}
        />
      ))}
    </>
  );
}
