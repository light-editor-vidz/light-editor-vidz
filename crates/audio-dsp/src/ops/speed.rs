use crate::audio::AudioBuffer;
use crate::error::coded;
use crate::job::Job;
use anyhow::{bail, Result};
use rubato::audioadapter_buffers::direct::InterleavedSlice;
use rubato::{
    Async, FixedAsync, Indexing, Resampler, SincInterpolationParameters, SincInterpolationType,
    WindowFunction,
};

fn invalid(message: &str) -> anyhow::Error {
    coded("speed_invalid", &[], message)
}

/// 128 taps with 128x oversampling is transparent for this use and about
/// twice as fast as the 256/256 preset, the costliest step of the pipeline.
fn sinc_params() -> SincInterpolationParameters {
    SincInterpolationParameters {
        sinc_len: 128,
        f_cutoff: Some(0.95),
        interpolation: SincInterpolationType::Linear,
        oversampling_factor: 128,
        window: WindowFunction::BlackmanHarris2,
    }
}

/// Bornes du facteur de vitesse accepté.
pub const MIN_SPEED: f64 = 0.05;
pub const MAX_SPEED: f64 = 50.0;

pub fn change_speed(buf: &mut AudioBuffer, factor: f64, job: &Job) -> Result<()> {
    if !factor.is_finite() {
        return Err(invalid("Speed factor must be a finite number"));
    }
    if factor <= 0.0 {
        return Err(invalid("Speed factor must be positive"));
    }
    // Un facteur extrême demanderait une allocation géante puis un abandon du processus.
    if !(MIN_SPEED..=MAX_SPEED).contains(&factor) {
        return Err(invalid("Speed factor must be between 0.05 and 50"));
    }
    if (factor - 1.0).abs() < 1e-6 {
        return Ok(());
    }
    let channels = buf.channels();
    let frames = buf.num_frames();
    if channels == 0 || frames == 0 {
        bail!("Cannot change the speed of an empty buffer");
    }

    let resample_ratio = 1.0 / factor;
    let expected = (frames as f64 * resample_ratio).round() as usize;

    // Channels are independent for the resampler: one thread per channel (stereo: two cores
    // instead of one). Each thread consumes its input channel and frees it as soon as its output
    // is built; only channel 0 reports progress.
    let inputs: Vec<Vec<f32>> = buf.samples.iter_mut().map(std::mem::take).collect();
    let results: Vec<Result<Vec<f32>>> = std::thread::scope(|scope| {
        let handles: Vec<_> = inputs
            .into_iter()
            .enumerate()
            .map(|(c, input)| {
                scope.spawn(move || resample_channel(input, resample_ratio, expected, c == 0, job))
            })
            .collect();
        handles
            .into_iter()
            .map(|h| {
                h.join()
                    .unwrap_or_else(|_| Err(anyhow::anyhow!("resampler thread panicked")))
            })
            .collect()
    });
    let mut outputs = Vec::with_capacity(channels);
    for r in results {
        outputs.push(r?);
    }
    buf.samples = outputs;
    Ok(())
}

fn resample_channel(
    input_samples: Vec<f32>,
    resample_ratio: f64,
    expected: usize,
    report: bool,
    job: &Job,
) -> Result<Vec<f32>> {
    let chunk_size = 1024usize;
    let frames = input_samples.len();
    let mut resampler = Async::<f32>::new_sinc(
        resample_ratio,
        2.0,
        &sinc_params(),
        chunk_size,
        1,
        FixedAsync::Input,
    )?;
    // The sinc filter needs half its length of history before it emits the
    // sample matching input frame 0; those leading frames are dropped below.
    let delay = resampler.output_delay();

    // One output block, reused for every call.
    let mut block = vec![0.0f32; resampler.output_frames_max()];
    let block_frames = block.len();
    let mut output: Vec<f32> = Vec::with_capacity(expected + delay + block_frames);
    // A mono slice is its own interleaved form.
    let input = InterleavedSlice::new(&input_samples[..], 1, frames)?;

    let mut pos = 0usize;
    while pos < frames {
        job.check()?;
        if report {
            job.progress(pos as f32 / frames as f32);
        }
        let end = (pos + chunk_size).min(frames);
        // A short last chunk is zero-padded up to the chunk size.
        let indexing = Indexing {
            input_offset: pos,
            output_offset: 0,
            partial_len: (end - pos < chunk_size).then_some(end - pos),
            active_channels_mask: None,
        };
        let mut out = InterleavedSlice::new_mut(&mut block[..], 1, block_frames)?;
        let (_, written) = resampler.process_into_buffer(&input, &mut out, Some(&indexing))?;
        output.extend_from_slice(&block[..written]);
        pos = end;
    }

    // Keep flushing silence until the tail that the delay pushed out has come
    // through, otherwise the truncation below eats the end of the audio.
    let silence = Indexing {
        input_offset: 0,
        output_offset: 0,
        partial_len: Some(0),
        active_channels_mask: None,
    };
    while output.len() < expected + delay {
        let mut out = InterleavedSlice::new_mut(&mut block[..], 1, block_frames)?;
        let (_, written) = resampler.process_into_buffer(&input, &mut out, Some(&silence))?;
        if written == 0 {
            break;
        }
        output.extend_from_slice(&block[..written]);
    }
    drop(input_samples);

    output.drain(..delay.min(output.len()));
    output.truncate(expected);
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::AudioBuffer;
    use crate::job::Job;

    fn dc_buf(frames: usize, channels: usize, level: f32) -> AudioBuffer {
        AudioBuffer {
            samples: vec![vec![level; frames]; channels],
            sample_rate: 44100,
        }
    }

    fn sine_buf(frames: usize, freq: f64, sr: u32) -> AudioBuffer {
        AudioBuffer {
            samples: vec![(0..frames)
                .map(|i| (2.0 * std::f64::consts::PI * freq * i as f64 / sr as f64).sin() as f32)
                .collect()],
            sample_rate: sr,
        }
    }

    #[test]
    fn an_extreme_speed_is_refused_before_anything_is_allocated() {
        let mut buf = dc_buf(1000, 1, 0.5);
        for factor in [0.0001, 1e9, f64::INFINITY] {
            assert!(
                change_speed(&mut buf, factor, &Job::detached()).is_err(),
                "{factor}"
            );
        }
        assert_eq!(buf.num_frames(), 1000);
    }

    #[test]
    fn speeding_up_halves_the_length() {
        let mut buf = dc_buf(44_100, 1, 0.5);
        change_speed(&mut buf, 2.0, &Job::detached()).unwrap();
        assert_eq!(buf.num_frames(), 22_050);
    }

    #[test]
    fn slowing_down_doubles_the_length() {
        let mut buf = dc_buf(22_050, 1, 0.5);
        change_speed(&mut buf, 0.5, &Job::detached()).unwrap();
        assert_eq!(buf.num_frames(), 44_100);
    }

    #[test]
    fn non_integer_factor_gives_the_expected_length() {
        let mut buf = dc_buf(30_000, 1, 0.5);
        change_speed(&mut buf, 1.5, &Job::detached()).unwrap();
        assert_eq!(buf.num_frames(), 20_000);
    }

    #[test]
    fn every_channel_keeps_the_same_length() {
        let mut buf = dc_buf(44_100, 2, 0.5);
        change_speed(&mut buf, 2.0, &Job::detached()).unwrap();
        assert_eq!(buf.channels(), 2);
        assert_eq!(buf.samples[0].len(), buf.samples[1].len());
        assert_eq!(buf.samples[0].len(), 22_050);
    }

    #[test]
    fn the_output_does_not_start_with_resampler_latency() {
        // Regression: the ~128 frames of sinc latency used to be kept at the
        // head of the output, shifting the whole track and cutting its tail.
        let mut buf = dc_buf(44_100, 1, 0.5);
        change_speed(&mut buf, 2.0, &Job::detached()).unwrap();
        let head_peak = buf.samples[0][..64]
            .iter()
            .map(|s| s.abs())
            .fold(0.0f32, f32::max);
        assert!(
            head_peak > 0.1,
            "output starts with silence: peak {head_peak}"
        );
    }

    #[test]
    fn the_output_keeps_its_tail() {
        let mut buf = dc_buf(44_100, 1, 0.5);
        change_speed(&mut buf, 2.0, &Job::detached()).unwrap();
        let n = buf.num_frames();
        let tail_peak = buf.samples[0][n - 200..n - 100]
            .iter()
            .map(|s| s.abs())
            .fold(0.0f32, f32::max);
        assert!(
            tail_peak > 0.1,
            "output ends with silence: peak {tail_peak}"
        );
    }

    #[test]
    fn a_steady_level_is_preserved_through_the_middle() {
        let mut buf = dc_buf(44_100, 1, 0.5);
        change_speed(&mut buf, 2.0, &Job::detached()).unwrap();
        let mid = buf.num_frames() / 2;
        assert!((buf.samples[0][mid] - 0.5).abs() < 0.01);
    }

    #[test]
    fn speeding_up_a_sine_raises_its_pitch() {
        // 1kHz sped up 2x lands at 2kHz: count zero crossings to check.
        let sr = 44_100u32;
        let mut buf = sine_buf(sr as usize, 1000.0, sr);
        change_speed(&mut buf, 2.0, &Job::detached()).unwrap();

        let s = &buf.samples[0];
        let mid = s.len() / 4..s.len() * 3 / 4;
        let window = &s[mid];
        let crossings = window
            .windows(2)
            .filter(|w| w[0] <= 0.0 && w[1] > 0.0)
            .count();
        let seconds = window.len() as f64 / sr as f64;
        let freq = crossings as f64 / seconds;
        assert!(
            (freq - 2000.0).abs() < 60.0,
            "expected ~2000Hz after 2x speed-up, measured {freq:.0}Hz"
        );
    }

    #[test]
    fn a_neutral_factor_leaves_the_buffer_untouched() {
        let mut buf = dc_buf(1000, 1, 0.5);
        change_speed(&mut buf, 1.0, &Job::detached()).unwrap();
        assert_eq!(buf.num_frames(), 1000);
        assert!(buf.samples[0].iter().all(|s| *s == 0.5));
    }

    #[test]
    fn a_zero_or_negative_factor_is_rejected() {
        let mut buf = dc_buf(100, 1, 0.5);
        assert!(change_speed(&mut buf, 0.0, &Job::detached()).is_err());
        assert!(change_speed(&mut buf, -1.0, &Job::detached()).is_err());
    }

    #[test]
    fn a_bad_factor_has_a_translatable_code() {
        let mut buf = dc_buf(100, 1, 0.5);
        let e = crate::error::CmdError::from(
            change_speed(&mut buf, 0.0, &Job::detached()).unwrap_err(),
        );
        assert_eq!(e.code, "speed_invalid");
    }

    #[test]
    fn a_cancelled_job_stops_the_resampling() {
        use std::sync::atomic::AtomicBool;
        use std::sync::Arc;
        let mut buf = dc_buf(44_100, 1, 0.5);
        let job = Job::new(Arc::new(AtomicBool::new(true)), |_| {});
        let e = crate::error::CmdError::from(change_speed(&mut buf, 2.0, &job).unwrap_err());
        assert_eq!(e.code, "cancelled");
    }

    #[test]
    fn resampling_reports_increasing_progress() {
        use std::sync::atomic::AtomicBool;
        use std::sync::{Arc, Mutex};
        let seen = Arc::new(Mutex::new(Vec::new()));
        let sink = seen.clone();
        let job = Job::new(Arc::new(AtomicBool::new(false)), move |f| {
            sink.lock().unwrap().push(f)
        });
        let mut buf = dc_buf(44_100, 1, 0.5);
        change_speed(&mut buf, 2.0, &job).unwrap();
        let seen = seen.lock().unwrap();
        assert!(seen.len() > 10);
        assert!(seen.windows(2).all(|w| w[0] <= w[1]));
    }

    #[test]
    fn a_non_finite_factor_is_rejected() {
        let mut buf = dc_buf(100, 1, 0.5);
        assert!(change_speed(&mut buf, f64::NAN, &Job::detached()).is_err());
        assert!(change_speed(&mut buf, f64::INFINITY, &Job::detached()).is_err());
    }

    #[test]
    fn an_empty_buffer_is_rejected() {
        let mut buf = AudioBuffer {
            samples: vec![],
            sample_rate: 44100,
        };
        assert!(change_speed(&mut buf, 2.0, &Job::detached()).is_err());

        let mut buf = dc_buf(0, 1, 0.5);
        assert!(change_speed(&mut buf, 2.0, &Job::detached()).is_err());
    }

    #[test]
    fn a_length_that_is_an_exact_multiple_of_the_chunk_keeps_its_tail() {
        let mut buf = dc_buf(1024 * 40, 2, 0.5);
        change_speed(&mut buf, 0.5, &Job::detached()).unwrap();
        assert_eq!(buf.num_frames(), 1024 * 80);
        let n = buf.num_frames();
        assert!((buf.samples[1][n - 200] - 0.5).abs() < 0.05);
    }

    #[test]
    fn a_buffer_shorter_than_one_chunk_still_resamples() {
        let mut buf = dc_buf(300, 1, 0.5);
        change_speed(&mut buf, 2.0, &Job::detached()).unwrap();
        assert_eq!(buf.num_frames(), 150);
    }
}
