//! Fixed drawing code in a bounded embedded runtime; no JS filesystem/network bindings.
use crate::whiteboard::Scene;
use anyhow::{Context, Result, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    io::{Read, Write},
    time::{Duration, Instant},
};
const ROUGH: &str = include_str!("whiteboard_render/roughjs-4.6.6.cjs");
const CORE: &str = include_str!("../web/src/whiteboard-render-core.js");
const BOLD_FONT: &[u8] = include_bytes!("../web/public/fonts/LiberationSans-Bold.ttf");
const FONT: &[u8] = include_bytes!("../web/public/fonts/LiberationSans-Regular.ttf");
pub const ARTIFACT_LIMIT: usize = 8 * 1024 * 1024;
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}
impl Bounds {
    pub fn valid(&self) -> bool {
        [self.x, self.y, self.w, self.h]
            .iter()
            .all(|n| n.is_finite() && n.abs() <= 200_000.)
            && self.w > 0.
            && self.h > 0.
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Job {
    #[serde(default)]
    pub images: std::collections::BTreeMap<String, String>,
    pub scene: Scene,
    #[serde(default)]
    pub routing_context: Vec<crate::whiteboard::Element>,
    pub bounds: Option<Bounds>,
    pub theme: String,
    pub scale: f64,
}
#[derive(Serialize, Deserialize)]
pub(crate) struct Rendered {
    pub svg: String,
    pub png: String,
    pub width: u32,
    pub height: u32,
}
// Only these diagnostics may cross the worker boundary. Never forward raw
// exception text, parser errors, stderr or data from the scene.
#[derive(Debug, Serialize, Deserialize)]
pub(crate) enum Failure {
    Pixels { width: u32, height: u32, fit: f64 },
    Deadline,
    JsMemory,
    Drawing,
    SvgSize,
    SvgParse,
    PngMemory,
    PngEncode,
    PngSize,
    Input,
}
impl std::error::Error for Failure {}
impl std::fmt::Display for Failure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let message = match self {
            Self::Pixels { width, height, fit } => {
                let pixels = u64::from(*width) * u64::from(*height);
                write!(f, "Requested {width} × {height} px ({pixels} pixels). ")?;
                if *width > 8192 || *height > 8192 {
                    write!(f, "Side limit exceeded (8192 px). ")?;
                }
                if pixels > 8_000_000 {
                    write!(f, "Pixel limit exceeded (8000000 pixels). ")?;
                }
                if *fit >= 0.25 {
                    return write!(f, "Use scale {fit} or smaller");
                }
                "Use a smaller scope. Even scale 0.25 exceeds the limits"
            }
            Self::Deadline => "Renderer exceeded the 6 second render deadline",
            Self::JsMemory => "Drawing exceeded the 64 MiB JavaScript memory limit",
            Self::Drawing => "JavaScript drawing generation failed",
            Self::SvgSize => "SVG exceeds the 8 MiB artifact limit",
            Self::SvgParse => "Renderer could not parse the generated SVG",
            Self::PngMemory => "Renderer could not allocate the PNG pixel buffer",
            Self::PngEncode => "Renderer could not encode the PNG",
            Self::PngSize => "PNG exceeds the 8 MiB artifact limit",
            Self::Input => "Renderer could not validate the scene or stored image data",
        };
        f.write_str(message)
    }
}
pub(crate) fn palette(theme: &str) -> Result<Value> {
    let all: Value = serde_json::from_str(include_str!("../web/src/theme-palettes.json"))?;
    let palette = all["themes"]
        .as_array()
        .context("Missing palettes")?
        .iter()
        .find(|p| p["colors"]["mode"] == theme)
        .context("Unknown theme")?;
    let drawings: Value =
        serde_json::from_str(include_str!("../web/src/whiteboard-palettes.json"))?;
    Ok(drawings[palette["id"].as_str().context("Missing palette ID")?].clone())
}
pub(crate) fn render(job: &Job) -> Result<Rendered> {
    ensure!(job.theme == "light" || job.theme == "dark", "Invalid theme");
    ensure!(
        job.scale.is_finite() && (0.25..=4.).contains(&job.scale),
        "Invalid scale"
    );
    ensure!(
        job.scene.elements.len() <= 300
            && job.routing_context.len() <= 300
            && job
                .routing_context
                .iter()
                .all(|e| crate::whiteboard::valid(&e.drawing))
            && job
                .scene
                .elements
                .iter()
                .all(|e| crate::whiteboard::valid(&e.drawing)),
        "Invalid scene"
    );
    ensure!(
        job.bounds.as_ref().is_none_or(Bounds::valid),
        "Invalid bounds"
    );
    let mut image_bytes = 0usize;
    let mut image_pixels = 0u64;
    let mut allowed = std::collections::HashSet::new();
    for e in &job.scene.elements {
        if let Some(r) = &e.drawing.image {
            if allowed.contains(&r.id) {
                continue;
            }
            let value = job.images.get(&r.id).context("Missing stored image")?;
            let bytes = STANDARD.decode(
                value
                    .strip_prefix("data:image/png;base64,")
                    .context("Only stored PNG data allowed")?,
            )?;
            use sha2::{Digest, Sha256};
            ensure!(
                format!("{:x}", Sha256::digest(&bytes)) == r.id
                    && image::guess_format(&bytes)? == image::ImageFormat::Png,
                "Stored image digest/type mismatch"
            );
            let dims = image::ImageReader::with_format(
                std::io::Cursor::new(&bytes),
                image::ImageFormat::Png,
            )
            .into_dimensions()?;
            ensure!(
                dims == (r.width, r.height),
                "Stored image dimensions mismatch"
            );
            image_bytes += bytes.len();
            image_pixels += u64::from(r.width) * u64::from(r.height);
            ensure!(
                image_bytes <= crate::whiteboard_images::BYTE_LIMIT && image_pixels <= 16_000_000,
                "Stored image budget exceeded"
            );
            allowed.insert(r.id.clone());
        }
    }
    ensure!(job.images.len() == allowed.len(), "Unreferenced image data");
    let deadline = Instant::now() + Duration::from_secs(6);
    let rt = rquickjs::Runtime::new()?;
    rt.set_memory_limit(64 * 1024 * 1024);
    rt.set_max_stack_size(1024 * 1024);
    rt.set_interrupt_handler(Some(Box::new(move || Instant::now() > deadline)));
    let context = rquickjs::Context::full(&rt)?;
    let input = json!({
        "images":job.images,"items":job.scene.elements,"context":job.routing_context,
        "palette":palette(&job.theme)?,"bounds":job.bounds,"scale":job.scale,
        "boldFont":if job.scene.elements.iter().any(|e|e.drawing.bold==Some(true)&&!e.drawing.text.is_empty()){STANDARD.encode(BOLD_FONT)}else{String::new()},
        "font":if job.scene.elements.iter().any(|e|!e.drawing.text.is_empty()&&e.drawing.kind!="freehand"){STANDARD.encode(FONT)}else{String::new()}
    });
    let output:String=context.with(|ctx|{
        let generate=||->rquickjs::Result<String>{
            ctx.eval::<(),_>(format!("var rough=(function(){{var module={{exports:{{}}}};{ROUGH};return module.exports;}})();"))?;
            ctx.eval::<(),_>(CORE.replace("export function ","function "))?;
            ctx.globals().set("__input",input.to_string())?;
            ctx.eval(r#"(()=>{
                const j=JSON.parse(__input),b=j.bounds||drawingBounds(j.items,j.context);
                const {width,height,scale,requested}=exportSize(b,j.scale,8000000);
                if(requested)return JSON.stringify({...requested,fit:scale});
                const svg=sceneSVG(rough.generator(),j.items,j.palette,b,scale,j.font,j.images,j.boldFont,j.context);
                return JSON.stringify({svg,width,height});
            })()"#)
        };
        rquickjs::CaughtError::catch(&ctx,generate()).map_err(|error|{
            if Instant::now()>=deadline{return Failure::Deadline;}
            match error{
                rquickjs::CaughtError::Error(rquickjs::Error::Allocation)=>Failure::JsMemory,
                rquickjs::CaughtError::Exception(e) if e.message().as_deref()==Some("out of memory")=>Failure::JsMemory,
                _=>Failure::Drawing,
            }
        })
    })?;
    #[derive(Deserialize)]
    struct Svg {
        svg: String,
        width: u32,
        height: u32,
    }
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Drawing {
        Ready(Svg),
        TooLarge { width: u32, height: u32, fit: f64 },
    }
    let result = match serde_json::from_str(&output).map_err(|_| Failure::Drawing)? {
        Drawing::Ready(svg) => svg,
        Drawing::TooLarge { width, height, fit } => {
            return Err(Failure::Pixels { width, height, fit }.into());
        }
    };
    ensure!(result.svg.len() <= ARTIFACT_LIMIT, Failure::SvgSize);
    ensure!(Instant::now() < deadline, Failure::Deadline);
    let mut options = resvg::usvg::Options {
        font_family: "Liberation Sans".into(),
        image_href_resolver: resvg::usvg::ImageHrefResolver {
            resolve_data: Box::new(move |mime, bytes, _| {
                use sha2::{Digest, Sha256};
                if mime == "image/png"
                    && allowed.contains(&format!("{:x}", Sha256::digest(bytes.as_slice())))
                {
                    Some(resvg::usvg::ImageKind::PNG(bytes))
                } else {
                    None
                }
            }),
            resolve_string: Box::new(|_, _| None),
        },
        ..Default::default()
    };
    options.fontdb_mut().load_font_data(FONT.to_vec());
    options.fontdb_mut().load_font_data(BOLD_FONT.to_vec());
    options
        .fontdb_mut()
        .set_sans_serif_family("Liberation Sans");
    let tree = resvg::usvg::Tree::from_str(&result.svg, &options).map_err(|_| Failure::SvgParse)?;
    let mut pixmap =
        resvg::tiny_skia::Pixmap::new(result.width, result.height).ok_or(Failure::PngMemory)?;
    resvg::render(
        &tree,
        resvg::tiny_skia::Transform::identity(),
        &mut pixmap.as_mut(),
    );
    let png = pixmap.encode_png().map_err(|_| Failure::PngEncode)?;
    ensure!(png.len() <= ARTIFACT_LIMIT, Failure::PngSize);
    ensure!(Instant::now() < deadline, Failure::Deadline);
    Ok(Rendered {
        svg: result.svg,
        png: STANDARD.encode(png),
        width: result.width,
        height: result.height,
    })
}
/// Private subprocess protocol. Runs before service initialization/listeners.
pub fn worker_main() -> Result<()> {
    let mut input = Vec::new();
    std::io::stdin()
        .take(12 * 1024 * 1024 + 1)
        .read_to_end(&mut input)?;
    ensure!(
        input.len() <= 12 * 1024 * 1024,
        "Render input exceeded budget"
    );
    let job: Job = serde_json::from_slice(&input)?;
    let result = render(&job).inspect_err(|error| {
        let failure = error.downcast_ref::<Failure>().unwrap_or(&Failure::Input);
        let _ = serde_json::to_writer(std::io::stdout(), failure);
    })?;
    std::io::stdout().write_all(&serde_json::to_vec(&result)?)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn job() -> Job {
        let id = uuid::Uuid::new_v4().to_string();
        let scene:Scene=serde_json::from_value(json!({"id":uuid::Uuid::new_v4().to_string(),"name":"Fixture","revision":1,"metadata_revision":"metadata","ticket":null,"updated_at":1,"elements":[{"id":id,"revision":"revision","kind":"rectangle","x":0,"y":0,"w":180,"h":90,"text":"<script> & hello","color":"accent","seed":7,"clean":false,"author":"fixture","created_by":"fixture","updated_at":1}]})).unwrap();
        Job {
            images: Default::default(),
            routing_context: vec![],
            scene,
            bounds: None,
            theme: "dark".into(),
            scale: 1.,
        }
    }
    #[test]
    fn renders_deterministic_seeded_paths_and_embedded_font() {
        let a = render(&job()).unwrap();
        assert!(a.svg.contains("&lt;script&gt; &amp; hello"));
        assert!(!a.svg.contains("<script>"));
        assert!(a.svg.contains("data:font/ttf;base64,"));
        let mut same = job();
        same.scene.elements[0].id = "stable".into();
        let b = render(&same).unwrap();
        let c = render(&same).unwrap();
        assert_eq!(b.svg, c.svg);
        assert_eq!(b.png, c.png);
        assert!(
            STANDARD
                .decode(a.png)
                .unwrap()
                .starts_with(b"\x89PNG\r\n\x1a\n")
        );
    }
    #[test]
    fn clean_and_rough_modes_differ_and_raster_dimensions_scale() {
        let mut scene = job();
        let rough = render(&scene).unwrap();
        scene.scene.elements[0].drawing.clean = true;
        scene.scale = 2.;
        let clean = render(&scene).unwrap();
        assert_ne!(rough.svg, clean.svg);
        assert_eq!(
            (rough.width * 2, rough.height * 2),
            (clean.width, clean.height)
        );
        let png = STANDARD.decode(clean.png).unwrap();
        let image = resvg::tiny_skia::Pixmap::decode_png(&png).unwrap();
        assert_eq!((image.width(), image.height()), (clean.width, clean.height));
        assert_eq!(image.pixel(0, 0).unwrap().alpha(), 255);
    }
    #[test]
    fn stored_images_render_pixels_and_reject_external_or_tampered_sources() {
        use sha2::{Digest, Sha256};
        let mut j = job();
        let mut bytes = std::io::Cursor::new(vec![]);
        image::RgbaImage::from_pixel(32, 16, image::Rgba([250, 10, 20, 255]))
            .write_to(&mut bytes, image::ImageFormat::Png)
            .unwrap();
        let bytes = bytes.into_inner();
        let id = format!("{:x}", Sha256::digest(&bytes));
        let d = &mut j.scene.elements[0].drawing;
        d.kind = "image".into();
        d.text.clear();
        d.x = 0.;
        d.y = 0.;
        d.w = 64.;
        d.h = 32.;
        d.image = Some(crate::whiteboard_images::ImageRef {
            id: id.clone(),
            width: 32,
            height: 16,
        });
        j.images.insert(
            id.clone(),
            format!("data:image/png;base64,{}", STANDARD.encode(&bytes)),
        );
        j.bounds = Some(Bounds {
            x: 0.,
            y: 0.,
            w: 64.,
            h: 32.,
        });
        j.scale = 2.;
        let rendered = render(&j).unwrap();
        assert!(rendered.svg.contains("<image"));
        assert!(rendered.svg.contains("data:image/png;base64,"));
        let png = STANDARD.decode(rendered.png).unwrap();
        let pixels = resvg::tiny_skia::Pixmap::decode_png(&png).unwrap();
        let pixel = pixels.pixel(64, 32).unwrap();
        assert_eq!((pixel.red(), pixel.green(), pixel.blue()), (250, 10, 20));
        j.images
            .insert(id.clone(), "https://example.org/private.png".into());
        assert!(render(&j).is_err());
        j.images.insert(id, "data:image/png;base64,AA==".into());
        assert!(render(&j).is_err());
    }
    #[test]
    fn arrow_labels_and_styled_shapes_render_in_both_formats_and_themes() {
        for theme in ["light", "dark"] {
            let mut j = job();
            j.theme = theme.into();
            let d = &mut j.scene.elements[0].drawing;
            d.line_style = Some("dotted".into());
            d.line_weight = Some("bold".into());
            d.corner_radius = Some(14.);
            d.text_size = Some("heading".into());
            d.bold = Some(true);
            let mut arrow = j.scene.elements[0].clone();
            arrow.id = "arrow".into();
            let d = &mut arrow.drawing;
            d.kind = "arrow".into();
            d.corner_radius = None;
            d.x = 0.;
            d.y = 150.;
            d.w = 180.;
            d.h = 0.;
            d.text = "Request".into();
            d.arrowheads = Some("both".into());
            j.scene.elements.push(arrow);
            let styled = render(&j).unwrap();
            assert!(styled.svg.contains("stroke-dasharray=\"1 5\""));
            assert!(styled.svg.contains("stroke-width=\"3.6\""));
            assert!(styled.svg.contains("font-weight=\"bold\""));
            assert!(styled.svg.contains(">Request</tspan>"));
            j.scene.elements[1].drawing.text.clear();
            assert_ne!(styled.png, render(&j).unwrap().png);
        }
    }
    #[test]
    fn named_strokes_and_soft_fills_render_in_both_themes_with_legacy_stickies() {
        let colors = [
            "ink", "accent", "blue", "magenta", "yellow", "red", "orange", "green", "teal",
            "purple", "gray",
        ];
        for theme in ["dark", "light"] {
            let p = palette(theme).unwrap();
            let mut j = job();
            j.theme = theme.into();
            let original = j.scene.elements[0].clone();
            j.scene.elements = colors
                .iter()
                .enumerate()
                .map(|(i, color)| {
                    let mut e = original.clone();
                    e.id = uuid::Uuid::new_v4().to_string();
                    let d = &mut e.drawing;
                    d.x = i as f64 * 44.;
                    d.y = 0.;
                    d.w = 40.;
                    d.h = 40.;
                    d.text.clear();
                    d.color = (*color).into();
                    d.fill = Some("soft".into());
                    d.clean = true;
                    e
                })
                .collect();
            j.bounds = Some(Bounds {
                x: 0.,
                y: 0.,
                w: 484.,
                h: 40.,
            });
            let result = render(&j).unwrap();
            let pixels =
                resvg::tiny_skia::Pixmap::decode_png(&STANDARD.decode(&result.png).unwrap())
                    .unwrap();
            for (i, color) in colors.iter().enumerate() {
                let soft = p[format!("{color}_soft")].as_str().unwrap();
                assert!(
                    result
                        .svg
                        .contains(&format!("stroke=\"{}\"", p[*color].as_str().unwrap()))
                );
                assert!(result.svg.contains(&format!("fill=\"{soft}\"")));
                let pixel = pixels.pixel(i as u32 * 44 + 20, 20).unwrap();
                let rgb = (1..7)
                    .step_by(2)
                    .map(|n| u8::from_str_radix(&soft[n..n + 2], 16).unwrap())
                    .collect::<Vec<_>>();
                assert_eq!(
                    [pixel.red(), pixel.green(), pixel.blue()],
                    rgb.as_slice(),
                    "{theme}/{color}"
                );
            }
            j.scene.elements.truncate(1);
            j.scene.elements[0].drawing.kind = "sticky".into();
            j.scene.elements[0].drawing.fill = None;
            assert!(render(&j).unwrap().svg.contains(if theme == "dark" {
                "#403923"
            } else {
                "#fff0ad"
            }));
            j.scene.elements[0].drawing.fill = Some("none".into());
            let svg = render(&j).unwrap().svg;
            assert!(!svg.contains(if theme == "dark" {
                "#403923"
            } else {
                "#fff0ad"
            }));
        }
    }
    #[test]
    fn oversized_pixels_invalid_scale_and_geometry_fail_closed() {
        let mut scene = job();
        scene.bounds = Some(Bounds {
            x: 0.,
            y: 0.,
            w: 100000.,
            h: 100000.,
        });
        assert!(render(&scene).is_err());
        scene.bounds = None;
        scene.scale = f64::NAN;
        assert!(render(&scene).is_err());
        scene.scale = 1.;
        scene.scene.elements[0].drawing.x = f64::INFINITY;
        assert!(render(&scene).is_err());
    }
}
