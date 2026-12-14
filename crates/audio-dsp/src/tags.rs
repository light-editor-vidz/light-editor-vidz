//! Descriptive metadata (title, artist, cover…) carried from the opened file to
//! the exported one. Best effort: a file whose tags cannot be read is exported
//! without them rather than not at all.

use std::io::{Read, Seek};
use std::path::Path;
use symphonia::core::formats::probe::Hint;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::{
    MetadataOptions, MetadataRevision, StandardTag, StandardVisualKey, Tag,
};

/// Longest text value passed on; anything longer is almost certainly lyrics or
/// binary junk, and ffmpeg takes it on the command line.
const MAX_VALUE_CHARS: usize = 1000;
/// Largest cover accepted.
const MAX_COVER_BYTES: usize = 16 * 1024 * 1024;
/// Largest `INFO` list of a WAV file that is read.
const MAX_INFO_BYTES: u32 = 1024 * 1024;

#[derive(Debug, PartialEq, Eq)]
pub struct Cover {
    pub data: Vec<u8>,
    /// File extension ffmpeg recognises the image by: `jpg` or `png`.
    pub ext: &'static str,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Tags {
    /// `(ffmpeg metadata key, value)`, in a stable order.
    pub pairs: Vec<(&'static str, String)>,
    pub cover: Option<Cover>,
}

/// The ffmpeg key for a tag, if it is one worth carrying over.
fn key_for(tag: &StandardTag) -> Option<&'static str> {
    Some(match tag {
        StandardTag::TrackTitle(_) => "title",
        StandardTag::Artist(_) => "artist",
        StandardTag::Album(_) => "album",
        StandardTag::AlbumArtist(_) => "album_artist",
        StandardTag::Genre(_) => "genre",
        StandardTag::RecordingDate(_)
        | StandardTag::RecordingYear(_)
        | StandardTag::ReleaseDate(_)
        | StandardTag::ReleaseYear(_) => "date",
        StandardTag::TrackNumber(_) => "track",
        StandardTag::DiscNumber(_) => "disc",
        StandardTag::Composer(_) => "composer",
        StandardTag::Comment(_) => "comment",
        _ => return None,
    })
}

fn clean(raw: &str) -> Option<String> {
    let text: String = raw.chars().filter(|c| *c != '\0').collect();
    let text = text.trim();
    if text.is_empty() {
        return None;
    }
    Some(text.chars().take(MAX_VALUE_CHARS).collect())
}

/// Adds one value, unless its key is already known.
fn push(tags: &mut Tags, key: &'static str, raw: &str) {
    if tags.pairs.iter().any(|(k, _)| *k == key) {
        return;
    }
    match clean(raw) {
        // ID3v1 says "0" where there is no track number.
        Some(text) if !(key == "track" && text == "0") => tags.pairs.push((key, text)),
        _ => {}
    }
}

/// The ffmpeg key for an entry of a RIFF `INFO` list.
fn info_key(id: &[u8; 4]) -> Option<&'static str> {
    Some(match &id.to_ascii_lowercase()[..] {
        b"inam" | b"titl" => "title",
        b"iart" => "artist",
        b"iprd" => "album",
        b"ignr" | b"genr" | b"isgn" => "genre",
        b"icrd" | b"year" => "date",
        b"iprt" | b"itrk" | b"trck" | b"prt1" => "track",
        b"imus" => "composer",
        b"icmt" | b"cmnt" | b"comm" => "comment",
        _ => return None,
    })
}

/// The tags of a WAV file. Symphonia 0.6.1 parses its `INFO` list and then drops it, so it is read
/// here. Only the chunks in front of the audio are looked at.
fn read_wav_info(mut file: impl Read + Seek, tags: &mut Tags) -> std::io::Result<()> {
    let mut head = [0u8; 12];
    file.read_exact(&mut head)?;
    if &head[..4] != b"RIFF" || &head[8..] != b"WAVE" {
        return Ok(());
    }
    loop {
        let (id, len) = chunk_header(&mut file)?;
        // Chunks are padded to an even size.
        let padded = i64::from(len) + i64::from(len & 1);
        match &id {
            b"data" => return Ok(()),
            b"LIST" if (4..=MAX_INFO_BYTES).contains(&len) => {
                let mut list = vec![0u8; len as usize];
                file.read_exact(&mut list)?;
                file.seek_relative(padded - i64::from(len))?;
                let Some(mut entries) = list.strip_prefix(b"INFO") else {
                    continue;
                };
                while let Ok((id, len)) = chunk_header(&mut entries) {
                    let len = (len as usize).min(entries.len());
                    if let Some(key) = info_key(&id) {
                        push(tags, key, &String::from_utf8_lossy(&entries[..len]));
                    }
                    entries = entries.get(len + (len & 1)..).unwrap_or_default();
                }
            }
            _ => {
                file.seek_relative(padded)?;
            }
        }
    }
}

/// Identifier and size of the next RIFF chunk.
fn chunk_header(reader: &mut impl Read) -> std::io::Result<([u8; 4], u32)> {
    let (mut id, mut len) = ([0u8; 4], [0u8; 4]);
    reader.read_exact(&mut id)?;
    reader.read_exact(&mut len)?;
    Ok((id, u32::from_le_bytes(len)))
}

/// Adds what `revision` knows; what an earlier revision already said wins.
fn collect(revision: &MetadataRevision, tags: &mut Tags) {
    for Tag { raw, std } in &revision.media.tags {
        // Symphonia files the composer atom of an MP4 under "writer".
        let composer = (raw.key == "\u{a9}wrt").then_some("composer");
        let Some(key) = composer.or_else(|| std.as_ref().and_then(key_for)) else {
            continue;
        };
        // The raw value keeps what the file says ("3/12"), where the parsed one only has "3".
        push(tags, key, &raw.value.to_string());
    }
    if tags.cover.is_some() {
        return;
    }
    // The front cover if the file says which one it is, else the first image.
    let visuals = &revision.media.visuals;
    let chosen = visuals
        .iter()
        .find(|v| v.usage == Some(StandardVisualKey::FrontCover))
        .or_else(|| visuals.first());
    if let Some(v) = chosen {
        let ext = match v.media_type.as_deref().unwrap_or_default() {
            "image/jpeg" | "image/jpg" => Some("jpg"),
            "image/png" => Some("png"),
            _ => None,
        };
        if let Some(ext) = ext {
            if !v.data.is_empty() && v.data.len() <= MAX_COVER_BYTES {
                tags.cover = Some(Cover {
                    data: v.data.to_vec(),
                    ext,
                });
            }
        }
    }
}

/// Reads the tags of `path`. Never fails: no tags is a valid answer.
pub fn read(path: &str) -> Tags {
    let mut tags = Tags::default();
    let Ok(file) = std::fs::File::open(path) else {
        return tags;
    };
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    if let Some(ext) = Path::new(path).extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }
    let Ok(mut format) = symphonia::default::get_probe().probe(
        &hint,
        mss,
        FormatOptions::default(),
        MetadataOptions::default(),
    ) else {
        return tags;
    };

    // Tags in front of the stream (ID3v2) first, then those of the container.
    // The revisions come oldest first.
    let mut metadata = format.metadata();
    while let Some(revision) = metadata.current() {
        collect(revision, &mut tags);
        if metadata.pop().is_none() {
            break;
        }
    }
    // A file that cannot be read this way simply keeps the tags found above.
    if let Ok(file) = std::fs::File::open(path) {
        let _ = read_wav_info(std::io::BufReader::new(file), &mut tags);
    }
    tags
}

#[cfg(test)]
mod tests {
    use super::*;
    use symphonia::core::meta::{
        MetadataBuilder, MetadataInfo, RawValue, Visual, METADATA_ID_NULL,
    };

    /// The standard tags, without their value: only their kind matters here.
    #[derive(Clone, Copy)]
    enum K {
        TrackTitle,
        Artist,
        Album,
        AlbumArtist,
        Genre,
        Date,
        TrackNumber,
        DiscNumber,
        Composer,
        Comment,
        Bpm,
    }

    fn standard(key: K) -> StandardTag {
        let text = Default::default();
        match key {
            K::TrackTitle => StandardTag::TrackTitle(text),
            K::Artist => StandardTag::Artist(text),
            K::Album => StandardTag::Album(text),
            K::AlbumArtist => StandardTag::AlbumArtist(text),
            K::Genre => StandardTag::Genre(text),
            K::Date => StandardTag::RecordingDate(text),
            K::TrackNumber => StandardTag::TrackNumber(0),
            K::DiscNumber => StandardTag::DiscNumber(0),
            K::Composer => StandardTag::Composer(text),
            K::Comment => StandardTag::Comment(text),
            K::Bpm => StandardTag::Bpm(0),
        }
    }

    fn tag(key: Option<K>, raw: &str, value: &str) -> Tag {
        Tag::new_from_parts(raw, value, key.map(standard))
    }

    fn visual(media_type: &str, usage: Option<StandardVisualKey>, data: &[u8]) -> Visual {
        Visual {
            media_type: Some(media_type.into()),
            dimensions: None,
            color_mode: None,
            usage,
            tags: vec![],
            data: data.into(),
        }
    }

    fn revision(tags: Vec<Tag>, visuals: Vec<Visual>) -> MetadataRevision {
        let mut b = MetadataBuilder::new(MetadataInfo {
            metadata: METADATA_ID_NULL,
            short_name: "test",
            long_name: "test",
        });
        for t in tags {
            b.add_tag(t);
        }
        for v in visuals {
            b.add_visual(v);
        }
        b.build()
    }

    fn collected(rev: &MetadataRevision) -> Tags {
        let mut t = Tags::default();
        collect(rev, &mut t);
        t
    }

    #[test]
    fn the_common_tags_are_carried_under_ffmpeg_names() {
        let rev = revision(
            vec![
                tag(Some(K::TrackTitle), "TIT2", "Song"),
                tag(Some(K::Artist), "TPE1", "Me"),
                tag(Some(K::Album), "TALB", "Record"),
                tag(Some(K::AlbumArtist), "TPE2", "Us"),
                tag(Some(K::Genre), "TCON", "Folk"),
                tag(Some(K::Date), "TDRC", "2024"),
                tag(Some(K::TrackNumber), "TRCK", "3"),
                tag(Some(K::DiscNumber), "TPOS", "1"),
                tag(Some(K::Composer), "TCOM", "Them"),
                tag(Some(K::Comment), "COMM", "hi"),
            ],
            vec![],
        );
        let pairs: Vec<_> = collected(&rev).pairs.into_iter().collect();
        assert_eq!(
            pairs,
            vec![
                ("title", "Song".to_string()),
                ("artist", "Me".to_string()),
                ("album", "Record".to_string()),
                ("album_artist", "Us".to_string()),
                ("genre", "Folk".to_string()),
                ("date", "2024".to_string()),
                ("track", "3".to_string()),
                ("disc", "1".to_string()),
                ("composer", "Them".to_string()),
                ("comment", "hi".to_string()),
            ]
        );
    }

    #[test]
    fn numbers_are_written_as_text() {
        let rev = revision(
            vec![Tag::new_from_parts(
                "TRCK",
                RawValue::UnsignedInt(7),
                Some(standard(K::TrackNumber)),
            )],
            vec![],
        );
        assert_eq!(collected(&rev).pairs, vec![("track", "7".to_string())]);
    }

    #[test]
    fn unknown_empty_and_blank_tags_are_left_out() {
        let rev = revision(
            vec![
                tag(None, "XXXX", "mystery"),
                tag(Some(K::Bpm), "TBPM", "120"),
                tag(Some(K::Artist), "TPE1", "   "),
                tag(Some(K::Album), "TALB", ""),
            ],
            vec![],
        );
        assert!(collected(&rev).pairs.is_empty());
    }

    #[test]
    fn nul_bytes_are_dropped_and_long_values_cut() {
        let long = "x".repeat(5000);
        let rev = revision(
            vec![
                tag(Some(K::TrackTitle), "TIT2", "So\0ng\0"),
                tag(Some(K::Comment), "COMM", &long),
            ],
            vec![],
        );
        let t = collected(&rev);
        assert_eq!(t.pairs[0].1, "Song");
        assert_eq!(t.pairs[1].1.chars().count(), MAX_VALUE_CHARS);
    }

    #[test]
    fn the_first_value_of_a_key_wins() {
        let rev = revision(
            vec![
                tag(Some(K::Artist), "TPE1", "First"),
                tag(Some(K::Artist), "TPE1", "Second"),
            ],
            vec![],
        );
        assert_eq!(collected(&rev).pairs, vec![("artist", "First".to_string())]);
    }

    #[test]
    fn an_earlier_revision_beats_a_later_one() {
        let first = revision(vec![tag(Some(K::Artist), "TPE1", "Front")], vec![]);
        let second = revision(
            vec![
                tag(Some(K::Artist), "ARTIST", "Container"),
                tag(Some(K::Album), "ALBUM", "Record"),
            ],
            vec![],
        );
        let mut t = Tags::default();
        collect(&first, &mut t);
        collect(&second, &mut t);
        assert_eq!(
            t.pairs,
            vec![
                ("artist", "Front".to_string()),
                ("album", "Record".to_string())
            ]
        );
    }

    #[test]
    fn the_front_cover_is_preferred_over_other_images() {
        let rev = revision(
            vec![],
            vec![
                visual("image/png", Some(StandardVisualKey::BackCover), b"back"),
                visual("image/jpeg", Some(StandardVisualKey::FrontCover), b"front"),
            ],
        );
        assert_eq!(
            collected(&rev).cover,
            Some(Cover {
                data: b"front".to_vec(),
                ext: "jpg"
            })
        );
    }

    #[test]
    fn without_a_marked_front_cover_the_first_image_is_used() {
        let rev = revision(vec![], vec![visual("image/png", None, b"pic")]);
        assert_eq!(collected(&rev).cover.unwrap().ext, "png");
    }

    #[test]
    fn covers_in_other_formats_or_empty_or_huge_are_skipped() {
        let rev = revision(vec![], vec![visual("image/gif", None, b"gif")]);
        assert_eq!(collected(&rev).cover, None);
        let rev = revision(vec![], vec![visual("image/png", None, b"")]);
        assert_eq!(collected(&rev).cover, None);
        let huge = vec![0u8; MAX_COVER_BYTES + 1];
        let rev = revision(vec![], vec![visual("image/png", None, &huge)]);
        assert_eq!(collected(&rev).cover, None);
    }

    #[test]
    fn a_file_that_cannot_be_read_has_no_tags() {
        assert_eq!(read("/nonexistent-dir-lcs/x.mp3"), Tags::default());
        let dir = tempfile::tempdir().unwrap();
        let junk = dir.path().join("junk.mp3");
        std::fs::write(&junk, b"not audio at all").unwrap();
        assert_eq!(read(junk.to_str().unwrap()), Tags::default());
    }

    fn chunk(id: &[u8; 4], body: &[u8]) -> Vec<u8> {
        let mut out = id.to_vec();
        out.extend((body.len() as u32).to_le_bytes());
        out.extend(body);
        out.resize(out.len() + body.len() % 2, 0);
        out
    }

    #[test]
    fn the_info_list_of_a_wav_is_read() {
        let mut info = b"INFO".to_vec();
        for (id, value) in [
            (b"IART", "Me\0"),
            (b"ICRD", "2024\0"),
            (b"INAM", "Song\0"),
            (b"IPRT", "3/12\0"),
            (b"ISFT", "tool\0"),
            (b"IMUS", "Them"),
        ] {
            info.extend(chunk(id, value.as_bytes()));
        }
        let mut body = b"WAVE".to_vec();
        body.extend(chunk(
            b"fmt ",
            &[1, 0, 1, 0, 64, 31, 0, 0, 128, 62, 0, 0, 2, 0, 16, 0],
        ));
        body.extend(chunk(b"LIST", &info));
        body.extend(chunk(b"data", &[0; 8]));
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tagged.wav");
        std::fs::write(&path, chunk(b"RIFF", &body)).unwrap();

        assert_eq!(
            read(path.to_str().unwrap()).pairs,
            vec![
                ("artist", "Me".to_string()),
                ("date", "2024".to_string()),
                ("title", "Song".to_string()),
                ("track", "3/12".to_string()),
                ("composer", "Them".to_string()),
            ]
        );
    }

    #[test]
    fn a_truncated_wav_info_list_has_no_tags() {
        let mut tags = Tags::default();
        let cut = b"RIFF\xff\0\0\0WAVELIST\xf0\0\0\0INFOIART";
        assert!(read_wav_info(std::io::Cursor::new(cut), &mut tags).is_err());
        assert_eq!(tags, Tags::default());
    }

    #[test]
    fn the_composer_of_an_mp4_is_kept_and_a_zero_track_left_out() {
        let rev = revision(
            vec![
                Tag::new_from_parts("\u{a9}wrt", "Them", None),
                Tag::new_from_parts("TRACK", "0", Some(standard(K::TrackNumber))),
            ],
            vec![],
        );
        assert_eq!(
            collected(&rev).pairs,
            vec![("composer", "Them".to_string())]
        );
    }

    #[test]
    fn a_plain_wav_has_no_tags() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("plain.wav").to_str().unwrap().to_string();
        let buf = crate::audio::AudioBuffer {
            samples: vec![vec![0.1; 100]],
            sample_rate: 8000,
        };
        crate::audio::encode_wav(
            &buf,
            &path,
            crate::audio::WavDepth::Float32,
            &crate::job::Job::detached(),
        )
        .unwrap();
        assert_eq!(read(&path), Tags::default());
    }
}
