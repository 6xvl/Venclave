//! Pictures: which files are some, and how they become ones a model can see.
use image::{
    AnimationDecoder, DynamicImage, Frame, ImageDecoder, ImageFormat, Limits, RgbaImage,
    codecs::{gif, png, webp},
    imageops::FilterType,
    metadata::Orientation,
};
use std::{borrow::Cow, io::Cursor, path::Path};

/// 5 MB as text, which is how a picture is sent.
const MOST: usize = (5 << 20) / 4 * 3;
/// Models make bigger ones smaller themselves, so nothing they would see is lost.
const LONGEST: u32 = 2000;
/// Longer than this they are refused.
const REFUSED: u32 = 8000;

/// By its ending.
fn format(file: &Path) -> Option<ImageFormat> {
    use ImageFormat::*;
    let f = ImageFormat::from_path(file).ok()?;
    matches!(f, Png | Jpeg | Gif | WebP | Bmp | Tiff | Ico).then_some(f)
}
pub fn is_one(file: &Path) -> bool {
    format(file).is_some()
}

/// The right way up: a phone writes down how it was held instead of turning the picture.
fn open(bytes: &[u8]) -> image::ImageResult<DynamicImage> {
    sound(|| read(bytes)).unwrap_or_else(|| Err(std::io::Error::other("it is damaged").into()))
}
/// None if the reading itself broke: what reads pictures doesn't expect every kind of damage.
fn sound<T>(read: impl FnOnce() -> T) -> Option<T> {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(read)).ok()
}
fn read(bytes: &[u8]) -> image::ImageResult<DynamicImage> {
    let mut decoder = image::ImageReader::new(Cursor::new(bytes)).with_guessed_format()?.into_decoder()?;
    // A small file can say that it is gigantic.
    Limits::default().reserve(decoder.total_bytes())?;
    let held = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let mut picture = DynamicImage::from_decoder(decoder)?;
    picture.apply_orientation(held);
    Ok(picture)
}

/// What to send of a picture, with its kind. As it is, if a model takes it like that; else as a PNG or, when that is
/// still too big, a JPEG.
pub fn ready(bytes: &[u8]) -> Result<(&'static str, Cow<'_, [u8]>), String> {
    use ImageFormat::*;
    let text = |e: image::ImageError| format!("the picture can't be read: {e}");
    // Looked up in the content: an ending can be wrong.
    let format = image::guess_format(bytes).map_err(text)?;
    let mut decoder = image::ImageReader::with_format(Cursor::new(bytes), format).into_decoder().map_err(text)?;
    let (wide, high) = decoder.dimensions();
    let upright = matches!(decoder.orientation(), Ok(Orientation::NoTransforms) | Err(_));
    let fits = bytes.len() <= MOST && wide.max(high) <= REFUSED;
    if upright && fits && matches!(format, Png | Jpeg | Gif | WebP) {
        return Ok((format.to_mime_type(), bytes.into()));
    }
    let mut picture = open(bytes).map_err(text)?;
    if wide.max(high) > LONGEST {
        picture = picture.resize(LONGEST, LONGEST, FilterType::Triangle);
    }
    let small = to_png(&picture)?;
    if small.len() <= MOST {
        return Ok(("image/png", small.into()));
    }
    let mut out = vec![];
    picture.to_rgb8().write_to(&mut Cursor::new(&mut out), Jpeg).map_err(text)?;
    Ok(("image/jpeg", out.into()))
}

/// For a pasted picture: Windows gives them without any compression. None if it is one already.
pub fn as_png(bytes: &[u8]) -> Result<Option<Vec<u8>>, String> {
    if image::guess_format(bytes).is_ok_and(|f| f == ImageFormat::Png) {
        return Ok(None);
    }
    to_png(&open(bytes).map_err(|e| e.to_string())?).map(Some)
}
/// A small one to look at, `high` pixels high. A very wide or narrow picture is cut to between `least` and `most` times
/// as wide as it is high.
pub fn small(bytes: &[u8], high: u32, least: f32, most: f32) -> Result<RgbaImage, String> {
    let picture = open(bytes).map_err(|e| e.to_string())?;
    let (w, h) = (picture.width() as f32, picture.height() as f32);
    let shape = (w / h).clamp(least, most);
    let (cut_w, cut_h) = (w.min(h * shape).max(1.), h.min(w / shape).max(1.));
    let picture = picture.crop_imm(((w - cut_w) / 2.) as u32, ((h - cut_h) / 2.) as u32, cut_w as u32, cut_h as u32);
    let wide = (high as f32 * shape).round() as u32;
    Ok(picture.resize_exact(wide, high, FilterType::Triangle).to_rgba8())
}
/// To look at in full, but no larger than a graphics card takes. More than one when it moves.
pub fn large(bytes: &[u8]) -> Result<Vec<Frame>, String> {
    if let Some(frames) = sound(|| moving(bytes)).flatten() {
        return Ok(frames);
    }
    let picture = open(bytes).map_err(|e| e.to_string())?;
    let most = 4096;
    let fits = picture.width().max(picture.height()) <= most;
    let picture = if fits { picture } else { picture.resize(most, most, FilterType::Triangle) };
    Ok(vec![Frame::new(picture.to_rgba8())])
}
/// None if it stands still, is damaged, or has too much in it to be kept.
fn moving(bytes: &[u8]) -> Option<Vec<Frame>> {
    const MOST: usize = 256 << 20;
    let from = Cursor::new(bytes);
    let (size, frames) = match image::guess_format(bytes).ok()? {
        ImageFormat::Gif => {
            let mut d = gif::GifDecoder::new(from).ok()?;
            d.set_limits(Limits::default()).ok()?; // a frame can say that it is larger than the whole
            (d.dimensions(), d.into_frames())
        }
        ImageFormat::WebP => {
            let d = webp::WebPDecoder::new(from).ok().filter(|d| d.has_animation())?;
            (d.dimensions(), d.into_frames())
        }
        _ => return None,
    };
    let most = MOST / (size.0 as usize * size.1 as usize * 4).max(1);
    if most < 2 {
        return None; // even asking for the first would take the memory
    }
    let frames: Vec<_> = frames.take(most + 1).collect::<Result<_, _>>().ok()?;
    (2..=most).contains(&frames.len()).then_some(frames)
}
fn to_png(picture: &DynamicImage) -> Result<Vec<u8>, String> {
    let mut out = vec![];
    let quick = png::PngEncoder::new_with_quality(&mut out, png::CompressionType::Fast, png::FilterType::Adaptive);
    picture.write_with_encoder(quick).map_err(|e| e.to_string())?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn picture(wide: u32, high: u32, format: ImageFormat) -> Vec<u8> {
        // Noise can't be compressed.
        let mut n = 1u32;
        let noise = image::RgbImage::from_fn(wide, high, |_, _| {
            n = n.wrapping_mul(1664525).wrapping_add(1013904223);
            image::Rgb([(n >> 24) as u8, (n >> 16) as u8, (n >> 8) as u8])
        });
        let mut out = vec![];
        noise.write_to(&mut Cursor::new(&mut out), format).unwrap();
        out
    }
    fn size(bytes: &[u8]) -> (u32, u32) {
        let p = image::load_from_memory(bytes).unwrap();
        (p.width(), p.height())
    }

    #[test]
    fn every_picture_can_be_sent() {
        let small = picture(30, 20, ImageFormat::Png);
        assert_eq!(ready(&small).unwrap(), ("image/png", Cow::from(&small)));
        let bmp = picture(30, 20, ImageFormat::Bmp);
        let (kind, sent) = ready(&bmp).unwrap();
        assert_eq!((kind, size(&sent)), ("image/png", (30, 20)));
        for big in [picture(3000, 1500, ImageFormat::Png), picture(9000, 10, ImageFormat::Png)] {
            let (_, sent) = ready(&big).unwrap();
            assert!(sent.len() <= MOST && size(&sent).0 == LONGEST);
        }
        assert!(ready(b"not a picture").is_err());
    }

    #[test]
    fn a_photo_is_turned_upright() {
        let jpeg = picture(30, 20, ImageFormat::Jpeg);
        // "Held on its side", as a phone writes it.
        let mut photo = jpeg[..2].to_vec();
        photo.extend(b"\xff\xe1\0\x22Exif\0\0II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\x06\0\0\0\0\0\0\0");
        photo.extend(&jpeg[2..]);
        assert_eq!(size(&ready(&photo).unwrap().1), (20, 30));
        let large = |b: &[u8]| large(b).unwrap()[0].buffer().dimensions();
        assert_eq!(large(&photo), (20, 30));
        assert_eq!(small(&photo, 30, 0.1, 9.).unwrap().dimensions(), (20, 30));
        assert_eq!(large(&picture(9000, 9, ImageFormat::Bmp)), (4096, 4));
    }

    #[test]
    fn a_moving_one_moves() {
        let mut gif = vec![];
        let frame = || Frame::new(RgbaImage::new(9, 9));
        gif::GifEncoder::new(&mut gif).encode_frames([frame(), frame(), frame()]).unwrap();
        assert_eq!(large(&gif).unwrap().len(), 3);
        assert_eq!(large(&picture(9, 9, ImageFormat::Gif)).unwrap().len(), 1);
    }

    #[test]
    fn a_gigantic_frame_in_a_tiny_one_is_refused() {
        let mut gif = b"GIF89a\x01\0\x01\0\x80\0\0\0\0\0\xff\xff\xff".to_vec();
        gif.extend(b"\x2c\0\0\0\0\x01\0\x01\0\0\x02\x02\x44\x01\0");
        gif.extend(b"\x2c\0\0\0\0\xff\xff\xff\xff\0\x02\x02\x44\x01\0\x3b");
        // Where there is room for the 17 GB nothing breaks, but it takes long.
        let start = std::time::Instant::now();
        assert_eq!(large(&gif).unwrap().len(), 1);
        assert!(start.elapsed().as_secs() < 2, "{:?}", start.elapsed());
    }

    #[test]
    fn a_gigantic_moving_webp_is_refused() {
        let chunk = |name: &[u8], body: &[u8]| [name, &(body.len() as u32).to_le_bytes(), body].concat();
        // 65535 x 65535, moving.
        let size = b"\x02\0\0\0\xfe\xff\0\xfe\xff\0";
        let still = picture(2, 2, ImageFormat::WebP);
        let frame = [&[0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 9, 0, 0, 0][..], &still[12..]].concat();
        let all = [b"WEBP".to_vec(), chunk(b"VP8X", size), chunk(b"ANIM", &[0; 6]), chunk(b"ANMF", &frame)].concat();
        let start = std::time::Instant::now();
        assert!(moving(&chunk(b"RIFF", &all)).is_none());
        assert!(start.elapsed().as_secs() < 2, "{:?}", start.elapsed());
    }

    #[test]
    fn a_broken_one_breaks_nothing() {
        // Its transparency is for another size than its colours: reading it breaks the decoder.
        let chunk = |name: &[u8], body: &[u8]| {
            [name, &(body.len() as u32).to_le_bytes(), body, &[0][..body.len() % 2]].concat()
        };
        let colours = [b"\x30\x01\0\x9d\x01\x2a\x10\0\x10\0".to_vec(), vec![0; 4000]].concat();
        let still = [chunk(b"ALPH", &[0, 1, 1, 1, 1]), chunk(b"VP8 ", &colours)].concat();
        let file = |flags: u8, rest: Vec<u8>| {
            let size = [flags, 0, 0, 0, 15, 0, 0, 1, 0, 0];
            chunk(b"RIFF", &[b"WEBP".to_vec(), chunk(b"VP8X", &size), rest].concat())
        };
        let frame = [&[0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 9, 0, 0, 0][..], &still].concat();
        let moving = file(0x12, [chunk(b"ANIM", &[0; 6]), chunk(b"ANMF", &frame)].concat());
        for broken in [file(0x10, still), moving] {
            assert!(small(&broken, 10, 0.5, 2.).is_err() && large(&broken).is_err() && as_png(&broken).is_err());
        }
        assert!(sound(|| panic!("a test")).is_none_or(|()| false));
    }

    #[test]
    fn a_gigantic_one_is_refused() {
        let mut bmp = picture(2, 2, ImageFormat::Bmp);
        bmp[18..22].copy_from_slice(&30000i32.to_le_bytes());
        bmp[22..26].copy_from_slice(&30000i32.to_le_bytes());
        assert!(matches!(open(&bmp), Err(image::ImageError::Limits(_))));
    }

    #[test]
    fn small_ones_have_the_right_shape() {
        for (wide, high, shown) in
            [(400, 200, (200, 100)), (2000, 10, (240, 100)), (10, 2000, (50, 100)), (1, 1, (100, 100))]
        {
            let p = small(&picture(wide, high, ImageFormat::Bmp), 100, 0.5, 2.4).unwrap();
            assert_eq!(p.dimensions(), shown, "{wide} x {high}");
        }
    }
}
