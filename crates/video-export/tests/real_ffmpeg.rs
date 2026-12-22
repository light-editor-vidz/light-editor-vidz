//! Exports réels avec le ffmpeg embarqué (ignorés s'il est introuvable).

use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use video_export::export::export_video;
use video_export::ffmpeg::{FfError, ProcessRunner, Runner};
use video_export::plan::{validate_export_options, ExportOptions, RawExportOptions};

fn runner() -> Option<ProcessRunner> {
    let r = ProcessRunner::system(Arc::new(AtomicBool::new(false)));
    std::process::Command::new(&r.ffmpeg)
        .arg("-version")
        .output()
        .ok()?;
    Some(r)
}

/// Un clip de 6 s avec son et motif tremblé (utile à la stabilisation).
fn make_clip(runner: &ProcessRunner, dir: &Path) -> String {
    let path = dir.join("src.mp4").to_string_lossy().into_owned();
    let args: Vec<String> = [
        "-f",
        "lavfi",
        "-i",
        "testsrc2=s=320x240:r=25:d=6",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:d=6",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-shortest",
        &path,
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    runner
        .run(&args, &mut |_| {})
        .expect("le clip de test se crée");
    path
}

fn options(input: &str, output: &str, patch: serde_json::Value) -> ExportOptions {
    let mut base = serde_json::json!({
        "inputPath": input, "outputPath": output, "format": "mp4",
        "segments": [{"start": 0.5, "end": 2.5}, {"start": 4.0, "end": 5.0}],
    });
    for (k, v) in patch.as_object().unwrap() {
        base[k] = v.clone();
    }
    validate_export_options(serde_json::from_value::<RawExportOptions>(base).unwrap()).unwrap()
}

fn export(runner: &ProcessRunner, o: &ExportOptions) -> Result<(), FfError> {
    let work = tempfile::tempdir().unwrap();
    export_video(runner, o, work.path(), &mut |_| {}, &mut |_| {})
}

fn duration(runner: &ProcessRunner, path: &str) -> f64 {
    runner.probe(path).unwrap().duration.unwrap()
}

#[test]
fn cutting_joins_the_kept_parts() {
    let Some(r) = runner() else { return };
    let dir = tempfile::tempdir().unwrap();
    let src = make_clip(&r, dir.path());
    let out = dir.path().join("out.mp4").to_string_lossy().into_owned();

    export(&r, &options(&src, &out, serde_json::json!({}))).unwrap();

    // 2 s + 1 s conservées.
    assert!(
        (duration(&r, &out) - 3.0).abs() < 0.3,
        "{}",
        duration(&r, &out)
    );
    let info = r.probe(&out).unwrap();
    assert!(info.streams.iter().any(|s| s.codec_type == "audio"));
}

#[test]
fn a_late_segment_is_exported_correctly_with_an_input_seek() {
    let Some(r) = runner() else { return };
    let dir = tempfile::tempdir().unwrap();
    let src = make_clip(&r, dir.path());
    let out = dir.path().join("late.mp4").to_string_lossy().into_owned();

    // Rien avant 4,5 s : l'export saute directement là (`-ss` avant `-i`), sans décaler les coupes.
    let o = options(
        &src,
        &out,
        serde_json::json!({"segments": [{"start": 4.5, "end": 5.5}]}),
    );
    export(&r, &o).unwrap();

    let info = r.probe(&out).unwrap();
    assert!(
        (duration(&r, &out) - 1.0).abs() < 0.3,
        "{}",
        duration(&r, &out)
    );
    assert!(info.streams.iter().any(|s| s.codec_type == "audio"));
    // Les premières images viennent bien de 4,5 s : le compteur de testsrc2 ne repart pas de 0.
    let png = dir.path().join("first.png").to_string_lossy().into_owned();
    let early = dir.path().join("early.png").to_string_lossy().into_owned();
    r.run(
        &["-y", "-i", &out, "-frames:v", "1", &png].map(String::from),
        &mut |_| {},
    )
    .unwrap();
    r.run(
        &["-y", "-i", &src, "-frames:v", "1", &early].map(String::from),
        &mut |_| {},
    )
    .unwrap();
    assert_ne!(std::fs::read(&png).unwrap(), std::fs::read(&early).unwrap());
}

#[test]
fn thumbnails_are_extracted_by_seeking_one_frame_each() {
    let Some(r) = runner() else { return };
    let dir = tempfile::tempdir().unwrap();
    let src = make_clip(&r, dir.path());
    let pattern = dir.path().join("t_%03d.jpg").to_string_lossy().into_owned();

    r.run(
        &video_export::preview::thumbnail_args(&src, &pattern, 5, 6.0, None),
        &mut |_| {},
    )
    .unwrap();

    for i in 1..=5 {
        assert!(
            dir.path().join(format!("t_{i:03}.jpg")).is_file(),
            "thumbnail {i}"
        );
    }
}

#[test]
fn the_exported_sound_reaches_the_loudness_target() {
    let Some(r) = runner() else { return };
    let dir = tempfile::tempdir().unwrap();
    let src = make_clip(&r, dir.path());
    let out = dir.path().join("loud.mp4").to_string_lossy().into_owned();

    export(
        &r,
        &options(&src, &out, serde_json::json!({"loudness": -14.0})),
    )
    .unwrap();

    let log = std::process::Command::new(&r.ffmpeg)
        .args(["-hide_banner", "-nostats", "-i", &out])
        .args(["-vn", "-af", "ebur128", "-f", "null", "-"])
        .output()
        .unwrap();
    let log = String::from_utf8_lossy(&log.stderr).into_owned();
    let measured: f64 = log
        .rsplit("I:")
        .next()
        .and_then(|v| v.split_whitespace().next()?.parse().ok())
        .expect("mesure ebur128");
    assert!((measured + 14.0).abs() < 1.0, "{measured} LUFS");
}

#[test]
fn every_voice_cleanup_level_exports_with_the_loudness_target() {
    let Some(r) = runner() else { return };
    let dir = tempfile::tempdir().unwrap();
    let src = make_clip(&r, dir.path());
    for level in ["light", "medium", "strong"] {
        let out = dir
            .path()
            .join(format!("{level}.mp4"))
            .to_string_lossy()
            .into_owned();
        let patch = serde_json::json!({
            "voice": {"level": level, "denoise": true, "gate": true},
            "loudness": -16.0,
        });
        export(&r, &options(&src, &out, patch)).unwrap();
        assert!((duration(&r, &out) - 3.0).abs() < 0.3, "{level}");
    }
}

#[test]
fn speed_shortens_the_output_and_keeps_audio_in_sync() {
    let Some(r) = runner() else { return };
    let dir = tempfile::tempdir().unwrap();
    let src = make_clip(&r, dir.path());
    let out = dir.path().join("out.mp4").to_string_lossy().into_owned();

    export(&r, &options(&src, &out, serde_json::json!({"speed": 2.0}))).unwrap();

    assert!(
        (duration(&r, &out) - 1.5).abs() < 0.3,
        "{}",
        duration(&r, &out)
    );
}

#[test]
fn crop_rotation_and_resolution_give_the_expected_even_size() {
    let Some(r) = runner() else { return };
    let dir = tempfile::tempdir().unwrap();
    let src = make_clip(&r, dir.path());
    let out = dir.path().join("out.mp4").to_string_lossy().into_owned();

    // Recadrage 200×100 sur l'image non tournée, puis quart de tour → 100×200.
    export(&r, &options(&src, &out, serde_json::json!({"crop": {"x": 10.0, "y": 10.0, "w": 200.0, "h": 100.0}, "rotation": 90.0}))).unwrap();

    let v = r
        .probe(&out)
        .unwrap()
        .streams
        .into_iter()
        .find(|s| s.codec_type == "video")
        .unwrap();
    assert_eq!((v.width, v.height), (Some(100), Some(200)));
}

#[test]
fn a_social_reframe_has_the_target_ratio() {
    let Some(r) = runner() else { return };
    let dir = tempfile::tempdir().unwrap();
    let src = make_clip(&r, dir.path());
    for (mode, aspect, ratio) in [("blur", "9:16", 9.0 / 16.0), ("crop", "1:1", 1.0)] {
        let out = dir
            .path()
            .join(format!("{mode}.mp4"))
            .to_string_lossy()
            .into_owned();
        export(
            &r,
            &options(
                &src,
                &out,
                serde_json::json!({"reframe": {"aspect": aspect, "mode": mode}}),
            ),
        )
        .unwrap();
        let v = r
            .probe(&out)
            .unwrap()
            .streams
            .into_iter()
            .find(|s| s.codec_type == "video")
            .unwrap();
        let got = v.width.unwrap() as f64 / v.height.unwrap() as f64;
        assert!((got - ratio).abs() < 0.03, "{mode} {aspect}: {got}");
    }
}

#[test]
fn every_format_is_written() {
    let Some(r) = runner() else { return };
    let dir = tempfile::tempdir().unwrap();
    let src = make_clip(&r, dir.path());
    for format in ["mp4", "mov", "webm", "avi", "gif"] {
        let out = dir
            .path()
            .join(format!("o.{format}"))
            .to_string_lossy()
            .into_owned();
        export(
            &r,
            &options(
                &src,
                &out,
                serde_json::json!({"format": format, "gifWidth": 160, "quality": "small"}),
            ),
        )
        .unwrap_or_else(|e| panic!("{format}: {e}"));
        let d = duration(&r, &out);
        assert!((d - 3.0).abs() < 0.5, "{format}: {d}");
    }
}

#[test]
fn all_twenty_colour_filters_run() {
    let Some(r) = runner() else { return };
    let dir = tempfile::tempdir().unwrap();
    let src = make_clip(&r, dir.path());
    for f in video_export::filters::all() {
        let out = dir.path().join("f.mp4").to_string_lossy().into_owned();
        export(
            &r,
            &options(
                &src,
                &out,
                serde_json::json!({"filter": f.id, "segments": [{"start": 0.0, "end": 0.6}]}),
            ),
        )
        .unwrap_or_else(|e| panic!("{}: {e}", f.id));
    }
}

#[test]
fn stabilisation_runs_both_passes() {
    let Some(r) = runner() else { return };
    // Les ffmpeg sans libvidstab (macOS Homebrew, runner CI) n'ont pas le filtre : rien à tester.
    let filters = std::process::Command::new(&r.ffmpeg)
        .args(["-hide_banner", "-filters"])
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
        .unwrap_or_default();
    if !filters.contains("vidstabdetect") {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let src = make_clip(&r, dir.path());
    let out = dir.path().join("out.mp4").to_string_lossy().into_owned();

    export(
        &r,
        &options(&src, &out, serde_json::json!({"stabilize": "light"})),
    )
    .unwrap();

    assert!((duration(&r, &out) - 3.0).abs() < 0.3);
}

#[test]
fn subtitles_are_burned_in_and_the_duration_is_kept() {
    let Some(r) = runner() else { return };
    let dir = tempfile::tempdir().unwrap();
    let src = make_clip(&r, dir.path());
    let style = serde_json::json!({
        "fontFamily": "Arial", "fontSize": 8.0, "color": "#ffffff", "outlineColor": "#000000", "outlineWidth": 2.0,
        "backgroundColor": "#000000", "backgroundOpacity": 0.4, "position": "bottom", "accentColor": "#ffcc00"});
    for animation in ["word-pop", "typewriter", "sentence-slide", "rainbow"] {
        let out = dir
            .path()
            .join(format!("{animation}.mp4"))
            .to_string_lossy()
            .into_owned();
        let sub = serde_json::json!({"cues": [{"start": 0.6, "end": 2.0, "text": "bonjour tout le monde"}], "style": style, "animation": animation});
        export(
            &r,
            &options(&src, &out, serde_json::json!({"subtitles": sub})),
        )
        .unwrap_or_else(|e| panic!("{animation}: {e}"));
        assert!((duration(&r, &out) - 3.0).abs() < 0.3, "{animation}");
    }
}

#[test]
fn a_cancelled_export_stops_with_cancelled() {
    let Some(mut r) = runner() else { return };
    let dir = tempfile::tempdir().unwrap();
    let src = make_clip(&r, dir.path());
    let out = dir.path().join("out.mp4").to_string_lossy().into_owned();
    r.cancel = Arc::new(AtomicBool::new(true));

    assert_eq!(
        export(&r, &options(&src, &out, serde_json::json!({}))),
        Err(FfError::Cancelled)
    );
}

#[test]
fn an_unreadable_source_reports_the_reason() {
    let Some(r) = runner() else { return };
    let dir = tempfile::tempdir().unwrap();
    let bad = dir.path().join("bad.mp4");
    std::fs::write(&bad, b"not a video").unwrap();
    let out = dir.path().join("out.mp4").to_string_lossy().into_owned();

    let err = export(
        &r,
        &options(&bad.to_string_lossy(), &out, serde_json::json!({})),
    )
    .unwrap_err();

    assert!(matches!(err, FfError::Failed(m) if !m.is_empty()));
}

/// Un clip de 4 s avec son : 2 s rouges puis 2 s bleues (un changement de plan net à 2 s).
fn make_two_scene_clip(runner: &ProcessRunner, dir: &Path) -> String {
    let path = dir.join("scenes.mp4").to_string_lossy().into_owned();
    let args: Vec<String> = [
        "-f",
        "lavfi",
        "-i",
        "color=red:s=320x240:r=25:d=2",
        "-f",
        "lavfi",
        "-i",
        "color=blue:s=320x240:r=25:d=2",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:d=4",
        "-filter_complex",
        "[0:v][1:v]concat=n=2:v=1:a=0[v]",
        "-map",
        "[v]",
        "-map",
        "2:a",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        &path,
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    runner
        .run(&args, &mut |_| {})
        .expect("le clip de test se crée");
    path
}

#[test]
fn scenes_are_detected_and_merged_in_the_chosen_order() {
    use video_export::sequences::{
        merge_args, parse_scene_times, scene_detect_args, sequences_from_cuts,
    };
    let Some(r) = runner() else { return };
    let dir = tempfile::tempdir().unwrap();
    let src = make_two_scene_clip(&r, dir.path());
    let log = dir.path().join("scenes.log").to_string_lossy().into_owned();

    r.run(&scene_detect_args(&src, &log), &mut |_| {}).unwrap();
    let times = parse_scene_times(&std::fs::read_to_string(&log).unwrap_or_default());
    let sequences = sequences_from_cuts(&times, duration(&r, &src));
    assert_eq!(sequences.len(), 2, "{times:?}");
    assert!((sequences[0].end - 2.0).abs() < 0.2, "{sequences:?}");

    // La seconde séquence d'abord, la première supprimée de la fusion.
    let out = dir.path().join("merged.mp4").to_string_lossy().into_owned();
    r.run(
        &merge_args(&src, &out, &[sequences[1]], true, None),
        &mut |_| {},
    )
    .unwrap();
    assert!((duration(&r, &out) - 2.0).abs() < 0.3);

    let out = dir
        .path()
        .join("swapped.mp4")
        .to_string_lossy()
        .into_owned();
    let swapped = [sequences[1], sequences[0]];
    r.run(&merge_args(&src, &out, &swapped, true, None), &mut |_| {})
        .unwrap();
    assert!((duration(&r, &out) - 4.0).abs() < 0.3);
    assert!(r
        .probe(&out)
        .unwrap()
        .streams
        .iter()
        .any(|s| s.codec_type == "audio"));
}

#[test]
fn the_audio_track_is_separated_without_the_video() {
    use video_export::audio_extract::{extract_args, plan};
    let Some(r) = runner() else { return };
    let dir = tempfile::tempdir().unwrap();
    let src = make_clip(&r, dir.path());

    let info = r.probe(&src).unwrap();
    let audio = info
        .streams
        .iter()
        .find(|s| s.codec_type == "audio")
        .unwrap();
    let plan = plan(&audio.codec_name);
    assert_eq!(plan.ext, "m4a");

    let out = dir
        .path()
        .join(format!("src (audio).{}", plan.ext))
        .to_string_lossy()
        .into_owned();
    r.run(&extract_args(&src, &out, plan.copy), &mut |_| {})
        .unwrap();

    let extracted = r.probe(&out).unwrap();
    assert!(extracted.streams.iter().all(|s| s.codec_type == "audio"));
    assert!((duration(&r, &out) - 6.0).abs() < 0.3);

    // Un codec sans conteneur audio propre est ré-encodé en FLAC.
    let flac = dir.path().join("src.flac").to_string_lossy().into_owned();
    r.run(&extract_args(&src, &flac, false), &mut |_| {})
        .unwrap();
    assert_eq!(r.probe(&flac).unwrap().streams[0].codec_name, "flac");
}

/// Une mire HLG 10 bits construite depuis une mire SDR dont le blanc de référence est à 203 nits.
fn make_hdr_clip(runner: &ProcessRunner, dir: &Path) -> String {
    let path = dir.join("hdr.mp4").to_string_lossy().into_owned();
    let args: Vec<String> = [
        "-f",
        "lavfi",
        "-i",
        "smptehdbars=s=640x360:r=10:d=1",
        "-vf",
        "format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv,\
         zscale=t=linear:npl=203,format=gbrpf32le,\
         zscale=p=bt2020:t=arib-std-b67:m=bt2020nc:r=tv:npl=203,format=yuv420p10le",
        "-c:v",
        "libx264",
        "-crf",
        "8",
        &path,
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    runner
        .run(&args, &mut |_| {})
        .expect("le clip HDR de test se crée");
    path
}

/// La couleur moyenne (RVB) d'un carré au milieu de la barre cyan de la mire.
fn cyan_patch(runner: &ProcessRunner, path: &str) -> [u8; 3] {
    let out = std::process::Command::new(&runner.ffmpeg)
        .args(["-v", "error", "-i", path, "-vf"])
        .arg("crop=40:40:230:60,scale=1:1:flags=area,format=rgb24")
        .args(["-frames:v", "1", "-f", "rawvideo", "-"])
        .output()
        .unwrap();
    [out.stdout[0], out.stdout[1], out.stdout[2]]
}

#[test]
fn an_hdr_source_is_exported_as_sdr_with_its_colours() {
    let Some(r) = runner() else { return };
    let dir = tempfile::tempdir().unwrap();
    let src = make_hdr_clip(&r, dir.path());
    assert_eq!(
        r.probe(&src).unwrap().streams[0].color_transfer.as_deref(),
        Some("arib-std-b67")
    );
    let out = dir.path().join("out.mp4").to_string_lossy().into_owned();

    export(
        &r,
        &options(
            &src,
            &out,
            serde_json::json!({"segments": [{"start": 0.0, "end": 1.0}]}),
        ),
    )
    .unwrap();

    let video = r.probe(&out).unwrap().streams.remove(0);
    assert_eq!(video.color_transfer.as_deref(), Some("bt709"));
    assert_eq!(video.pix_fmt.as_deref(), Some("yuv420p"));
    // Cyan d'origine : (0, 191, 190). Sans conversion, il sort délavé, vers (113, 158, 160).
    let [red, green, blue] = cyan_patch(&r, &out);
    assert!(
        red < 25 && green.abs_diff(188) < 12 && blue.abs_diff(187) < 12,
        "({red}, {green}, {blue})"
    );
}

#[test]
fn the_silences_of_a_real_file_are_found() {
    use video_export::silence::{parse_silences, silence_detect_args};
    let Some(r) = runner() else { return };
    let dir = tempfile::tempdir().unwrap();
    let src = dir.path().join("gaps.wav").to_string_lossy().into_owned();
    // 1 s de son, 2 s de silence, 1 s de son, puis 1 s de silence jusqu'à la fin.
    let args: Vec<String> = [
        "-f",
        "lavfi",
        "-i",
        "sine=d=5",
        "-af",
        "volume=0:enable='between(t,1,3)+gte(t,4)'",
        &src,
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    r.run(&args, &mut |_| {}).unwrap();
    let log = dir.path().join("sil.log").to_string_lossy().into_owned();

    r.run(&silence_detect_args(&src, &log, -35.0, 0.4), &mut |_| {})
        .unwrap();

    let found = parse_silences(&std::fs::read_to_string(&log).unwrap(), 5.0);
    assert_eq!(found.len(), 2, "{found:?}");
    for (silence, (start, end)) in found.iter().zip([(1.0, 3.0), (4.0, 5.0)]) {
        assert!(
            (silence.start - start).abs() < 0.1 && (silence.end - end).abs() < 0.1,
            "{found:?}"
        );
    }
}

#[test]
fn a_capture_is_a_full_size_png_of_the_asked_moment() {
    let Some(runner) = runner() else { return };
    let dir = tempfile::tempdir().unwrap();
    let clip = make_clip(&runner, dir.path());
    let early = dir.path().join("early.png").to_string_lossy().into_owned();
    let late = dir.path().join("late.png").to_string_lossy().into_owned();

    for (out, time) in [(&early, 0.5), (&late, 4.0)] {
        let args = video_export::preview::capture_args(&clip, out, time, None);
        runner.run(&args, &mut |_| {}).expect("la capture se fait");
    }

    let a = std::fs::read(&early).unwrap();
    let b = std::fs::read(&late).unwrap();
    assert_eq!(&a[..8], b"\x89PNG\r\n\x1a\n");
    // Taille d'origine (320 × 240), et deux instants différents donnent deux images différentes.
    assert_eq!(u32::from_be_bytes(a[16..20].try_into().unwrap()), 320);
    assert_eq!(u32::from_be_bytes(a[20..24].try_into().unwrap()), 240);
    assert_ne!(a, b);
}
