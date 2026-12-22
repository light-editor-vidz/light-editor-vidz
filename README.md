<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" alt="LightEditorVidz" width="128" />
</p>

# LightEditorVidz

Compose scenes on a canvas with text, images, video, audio and shapes, animate them, and export a real `.mp4` — all locally, no cloud, no watermark.

Website: <https://light-editor-vidz.github.io/light-editor-vidz/> (its source is in [`site/`](site)).

![license](https://img.shields.io/badge/license-MIT-blue) ![platforms](https://img.shields.io/badge/platforms-Linux%20%7C%20macOS-lightgrey)

---

## Features

- **Multi-scene timeline** with a real playback clock, not a fixed-interval hack
- **Five element types** — text, image, video, audio and shapes — all drag/resize/rotate through one shared interaction component
- **Composable animations** — fade, slide, zoom, rotate, blur, bounce… that stack instead of overwriting each other, plus composition transitions and Ken Burns pans
- **Editing** — undo/redo, duplicate, split, delete, and an import path for the legacy JSON project format
- **Tabs** — the home screen, every open project and every open audio file each have a tab; File > Open file… (Ctrl+O) picks the right one from the file type: an audio file opens the Audio view, a video or an image becomes a new project holding it
- **Audio view** (from the Audio button on the home screen, or by opening an audio file) — the former LightCutSoundz: waveform with cuts to remove, fades (linear or equal power), speed 0.25×–4×, low-pass / high-pass (12–48 dB/octave) / band-pass filters, peak normalisation, live preview, undo / redo, WAV (16/24-bit, 32-bit float) / MP3 / FLAC / OGG / M4A export with the tags and cover of the source
- **Image view** (from the Image button on the home screen, or by opening an image) — the former LightCutImgz: crop, rotate, flip, resize, extend the canvas, adjustments (levels, curves, white balance…), filters, object removal, colour picker, EXIF, history, export to PNG / JPEG / WebP / BMP / TIFF
- **Video view** (from the Video button on the home screen, or by opening a video) — the former LightCutVidz: multi-segment trim on a filmstrip timeline, speed 0.25×–4×, crop and social ratios (9:16, 4:5, 1:1, 16:9) with a blurred background or a crop, rotation / straighten / perspective, 20 colour filters, burned-in subtitles from an `.srt` with 7 animations, stabilisation, mute, and export to MP4 / MOV / WebM / AVI / GIF with quality, resolution, hardware encoders (VideoToolbox, NVENC, QSV, VAAPI) and an export queue
- **Subtitle generation** (the former LightGenSubz, no dedicated screen) — from a video or a sound in the Video and Audio views, from a video element or an audio track of a project, or for the whole project (its mix, one set of subtitles). Local whisper.cpp (base / small / medium) or Groq / OpenAI / Deepgram / AssemblyAI for transcription; local NLLB-200 or DeepL / OpenAI / Google Translate / Azure Translator for translation. Added to the project as text elements, saved as `.srt` / `.vtt` / `.ass`, or used as the Video view's burned-in subtitles. API keys live in the system keyring; the models are downloaded on first use (checksum-verified)
- **Linked subtitles and project library** — subtitles generated for a video or a sound stay linked to it; in a project they can be switched on per media and follow it on the timeline. Any export can be added to one or several projects' media library
- **Video elements in a project** — colour filter and crop next to the existing trim, speed, volume and loop, previewed live and applied at export
- **Effect layers on a video** — linked to a video of a project, each on its own time range of the clip: speed (slow motion or fast, sound included), color filter, zoom, blur, shake, flash, lightning, freeze frame, and ready-made motion, light, style and overlay effects (punch zoom, strobe, fades, glitch, VHS, cinema bars, snow, confetti, hearts…), sorted in an **Effects** tab. They move, split and are copied with the video, show as their own lines on the timeline, and the clip keeps its length (slow motion plays less of the source)
- **Audio tracks** — trim (source in-point, drag the clip edge), fades with a linear or equal-power curve, speed 0.25×–4× (pitch kept), low-pass / high-pass (12–48 dB/octave) / band-pass filters, mute and solo
- **Publishing helpers** — silence cutting (Video view), loudness normalisation, voice clean-up (Audio and Video views), music lowered under the voice and green screen (projects), safe zones over 9:16 previews, and destination presets that check the exported file (platform limits are indicative)
- **Audio-only export** — the mix of every track and of your videos' sound as WAV (16/24-bit, 32-bit float), MP3, FLAC, OGG Vorbis or M4A
- **Real mp4 export** — frames are rasterized natively (in parallel) and piped to `ffmpeg`, which mixes the audio in the same pass; not a DOM/CSS replay. Cancellable, with a report of any media that could not be read
- **Signed update on demand** — _Help › Check for updates_ checks GitHub Releases, downloads, installs and relaunches (pending changes are saved first)
- **Bilingual** — English and French UI

---

## Install

One command, identical on macOS and Linux:

```bash
curl -fsSL https://raw.githubusercontent.com/light-editor-vidz/light-editor-vidz/main/install.sh | bash
```

| Platform                    | What it installs                                                    |
| --------------------------- | ------------------------------------------------------------------- |
| macOS                       | Homebrew cask `light-editor-vidz/tap/light-editor-vidz`             |
| Linux — Debian / Ubuntu     | `.deb` package                                                      |
| Linux — other distributions | `.AppImage` in `~/.local/bin`, registered in your applications menu |

Re-run the exact same command to upgrade to the latest release.

> The macOS build is a universal binary (Apple Silicon and Intel).

### Manual install

**macOS — Homebrew**

```bash
brew install --cask light-editor-vidz/tap/light-editor-vidz
```

**Linux — Debian / Ubuntu**

Download the `.deb` from the [latest release](https://github.com/light-editor-vidz/light-editor-vidz/releases/latest), then:

```bash
sudo apt install ./LightEditorVidz_*_amd64.deb
```

**Linux — other distributions**

Download the `.AppImage` from the [latest release](https://github.com/light-editor-vidz/light-editor-vidz/releases/latest), then:

```bash
chmod +x LightEditorVidz_*_amd64.AppImage
./LightEditorVidz_*_amd64.AppImage
```

---

## Requirements

None: `ffmpeg` and `ffprobe` (GPL build with x264, vidstab, mp3lame, vorbis) ship inside the app as `ffmpeg-lev` and `ffprobe-lev`, so they never replace the system ones, see [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md). You can still point the app at another build with `LIGHT_EDITOR_VIDZ_FFMPEG` / `LIGHT_EDITOR_VIDZ_FFPROBE`. Supported platforms: Linux x86_64, Linux arm64, macOS Apple Silicon.

## Uninstall

**macOS — Homebrew**

```bash
brew uninstall --cask light-editor-vidz
brew untap light-editor-vidz/tap
```

Add `--zap` to also remove settings, caches and application data:

```bash
brew uninstall --zap --cask light-editor-vidz
```

**Linux — Debian / Ubuntu**

```bash
sudo apt remove light-editor-vidz
```

**Linux — AppImage**

```bash
rm ~/.local/bin/light-editor-vidz.AppImage
rm ~/.local/share/applications/light-editor-vidz.desktop
rm ~/.local/share/icons/hicolor/512x512/apps/light-editor-vidz.png
update-desktop-database ~/.local/share/applications
```

---

## Development

### Prerequisites

- [Rust](https://rustup.rs) stable
- [Node.js](https://nodejs.org) 20+
- Nothing for ffmpeg: `npm run fetch:ffmpeg` downloads the pinned, checksum-verified build for your platform (run automatically by `tauri dev` / `tauri build`)
- The [Tauri system dependencies](https://v2.tauri.app/start/prerequisites/) for your OS
- `cmake` and a C++ toolchain with libclang (`cmake libclang-dev` on Debian/Ubuntu, `brew install cmake` on macOS): whisper.cpp, the local subtitle engine, is compiled with the app

### Setup

```bash
git clone https://github.com/light-editor-vidz/light-editor-vidz.git
cd light-editor-vidz
npm install
npm run gen:types   # TS bindings are generated from the Rust model and git-ignored (also run by `npm run build`)
```

### Run in dev mode

```bash
npm run tauri dev
```

### Scripts

| Command                                                 | What it does                                                    |
| ------------------------------------------------------- | --------------------------------------------------------------- |
| `npm run tauri dev`                                     | Run the app in dev mode with hot reload                         |
| `npm run gen:types`                                     | Regenerate TS bindings from the Rust model (`scene-core`)       |
| `npm run lint`                                          | ESLint over the frontend                                        |
| `npm run format:check`                                  | Prettier check                                                  |
| `npm run test`                                          | Vitest tests (`src/lib/*.ts` and React components)              |
| `cargo test --workspace`                                | Rust unit + integration tests (includes a real mp4 export test) |
| `cargo clippy --workspace --all-targets -- -D warnings` | Rust lints                                                      |
| `cargo fmt`                                             | Format Rust code                                                |
| `npm run tauri build`                                   | Produce release bundles (deb/AppImage on Linux, .app on macOS)  |

---

## Project structure

```
crates/scene-core/   Rust: data model, animation/timeline resolution, frame rasterizer (export), video effects
crates/audio-dsp/    Rust: audio processing graph and export (Audio view, audio-only export), path approval
crates/video-export/ Rust: ffmpeg plan, subtitles (ASS), export queue, hardware encoders, previews (Video view)
src-tauri/           Tauri app: commands, ffmpeg sidecar; src/imgz = image engine, src/subz = subtitle engine
src/                 React frontend: editor UI, i18n, pure logic in src/lib/*.ts; tool views in
                     src/components/{audiotool,imagetool,videotool}, subtitles in src/components/subtitles
install.sh           one-line installer (Homebrew on macOS, deb/AppImage on Linux)
```

A project is a `.lvproj/` folder (`project.json` plus an `assets/` subfolder for imported media) —
portable, no database.

---

## Known limitations

- Video sources are decoded by `ffmpeg` as a stream while exporting (nothing is written to disk); only the part of the file used by the clip is decoded.
- Lengths such as stroke width, corner radius, border and blur are expressed in 1/1000 of the canvas width, so they look the same at any resolution (preview and export).
- Text uses the bundled Manrope / JetBrains Mono fonts; any other font name must be installed on the system for the export to use it.
- `ffmpeg` / `ffprobe` are bundled as the `ffmpeg-lev` / `ffprobe-lev` sidecar binaries, about 170 MB each before compression.
- On Linux the preview goes through the system GStreamer. The `.deb` installs `gstreamer1.0-libav` for H.264 and AAC; with the AppImage or the `.rpm`, a system without it transcodes videos for the Video view, cannot preview them inside a project, and has no AAC preview in the Audio view (exports are not affected).
- Subtitle generation downloads its models on first use (Whisper base / small / medium: about 60 / 190 / 540 MB; NLLB-200 translation: about 900 MB) into the same folder as LightGenSubz, so a model already downloaded by that app is reused.
- The apps this one absorbs (LightCutVidz, LightCutSoundz, LightCutImgz, LightGenSubz) are still published and keep working on their own; the editor does not replace or uninstall them.

---

## Changelog

[CHANGELOG.md](CHANGELOG.md) (English) and [CHANGELOG.fr.md](CHANGELOG.fr.md) (French) list the changes of every version and follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Keep both in step.

---

## License

MIT — see [LICENSE](LICENSE).
