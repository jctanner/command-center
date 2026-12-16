//! Immutable per-decision snapshots. Only references are repeated in history.
use super::{Action, Item, Write, bad, check, conflict, error};
use crate::{
    ApiError, AppState,
    whiteboard_images::{BYTE_LIMIT, normalize},
};
use axum::{
    extract::{Path, Query, State},
    http::{StatusCode, header},
    response::IntoResponse,
};
use image::ImageFormat;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{io::Cursor, sync::Arc, time::Duration};
use uuid::Uuid;

static SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Snapshot {
    sha256: String,
    source_sha256: String,
    width: u32,
    height: u32,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Preview {
    title: String,
    alt: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    host: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    export_id: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    snapshot: Option<Snapshot>,
    #[serde(skip)]
    bytes: Option<(Vec<u8>, Vec<u8>)>,
}

pub(super) fn validate(images: &[Preview]) -> Result<(), ApiError> {
    if images.len() > 4 {
        return Err(bad("At most four decision images"));
    }
    for i in images {
        if check(&i.title, 160).is_err() || check(&i.alt, 500).is_err() {
            return Err(bad(
                "Image title and alt text are required (160 and 500 bytes maximum)",
            ));
        }
        match (&i.host, &i.path, i.export_id) {
            (Some(h), Some(p), None)
                if check(h, 80).is_ok()
                    && h.bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
                    && check(p, 4096).is_ok()
                    && p.len() > 1
                    && p.starts_with('/')
                    && !p.starts_with("//")
                    && !p.contains(char::is_control) => {}
            (None, None, Some(_)) => {}
            _ => {
                return Err(bad(
                    "Use one image source: configured host ID and absolute path, or export_id",
                ));
            }
        }
    }
    Ok(())
}

fn encode(bytes: &[u8]) -> Result<(Snapshot, Vec<u8>, Vec<u8>), ApiError> {
    if !matches!(
        image::guess_format(bytes),
        Ok(ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::WebP)
    ) {
        return Err(bad(
            "Expected PNG, JPEG or WebP bytes. SVG and video are unsupported",
        ));
    }
    let (r, png) = normalize(bytes)?;
    let thumb = if r.width.max(r.height) <= 480 {
        png.clone()
    } else {
        let mut out = Cursor::new(Vec::new());
        image::load_from_memory_with_format(&png, ImageFormat::Png)
            .map_err(error)?
            .thumbnail(480, 480)
            .write_to(&mut out, ImageFormat::Png)
            .map_err(error)?;
        out.into_inner()
    };
    Ok((
        Snapshot {
            sha256: r.id,
            source_sha256: format!("{:x}", Sha256::digest(bytes)),
            width: r.width,
            height: r.height,
        },
        png,
        thumb,
    ))
}

pub(super) async fn prepare(s: &Arc<AppState>, w: &mut Write) -> Result<(), ApiError> {
    let (brief, create) = match &mut w.action {
        Action::Create { brief, .. } => (brief, true),
        Action::Revise { brief } => (brief, false),
        _ => return Ok(()),
    };
    if brief.images.is_empty() {
        return Ok(());
    }
    check(&w.actor, 100)?;
    brief.validate()?;
    let id = w.id.to_string();
    let revision = w.revision;
    let prior = s
        .board
        .with(move |c| {
            let raw: Option<String> = c
                .query_row("SELECT data FROM command_decisions WHERE id=?", [id], |r| {
                    r.get(0)
                })
                .optional()
                .map_err(error)?;
            match raw {
                None if create && revision == 0 => Ok(Vec::new()),
                Some(raw) if !create => {
                    let d: Item = serde_json::from_str(&raw).map_err(error)?;
                    if d.revision != revision
                        || !matches!(d.status, super::Status::Open | super::Status::Snoozed)
                    {
                        return Err(conflict());
                    }
                    Ok(d.brief.images)
                }
                _ => Err(conflict()),
            }
        })
        .await?;
    // No machine IO or decoding inside a database transaction. persist rechecks revision.
    tokio::time::timeout(
        Duration::from_secs(24),
        capture(s, &mut brief.images, &prior),
    )
    .await
    .map_err(|_| {
        ApiError(
            StatusCode::GATEWAY_TIMEOUT,
            "Decision image capture timed out".into(),
        )
    })?
}

async fn capture(
    s: &Arc<AppState>,
    images: &mut [Preview],
    prior: &[Preview],
) -> Result<(), ApiError> {
    for (index, i) in images.iter_mut().enumerate() {
        if i.snapshot.is_some() {
            let retained = prior.iter().any(|old| {
                old.snapshot == i.snapshot
                    && old.host == i.host
                    && old.path == i.path
                    && old.export_id == i.export_id
            });
            if !retained {
                return Err(bad(
                    "Only unchanged snapshots from the current decision can be retained. Omit snapshot to capture the source again.",
                ));
            }
            continue;
        }
        let slot = SLOTS.try_acquire().map_err(|_| {
            ApiError(
                StatusCode::TOO_MANY_REQUESTS,
                "Decision image processing busy".into(),
            )
        })?;
        let explain = |e: ApiError| ApiError(e.0, format!("Image {}: {}", index + 1, e.1));
        let bytes = match (&i.host, &i.path, i.export_id) {
            (None, None, Some(export)) => s
                .board
                .with(move |c| crate::whiteboard_exports::preview(c, &export.to_string()))
                .await
                .map_err(explain)?
                .into(),
            (Some(host), Some(path), None) => {
                crate::downloads::snapshot(s.clone(), host.clone(), path.clone(), BYTE_LIMIT)
                    .await
                    .map_err(explain)?
            }
            _ => return Err(bad("Invalid image source")),
        };
        let (meta, png, thumb) = tokio::task::spawn_blocking(move || {
            let _slot = slot;
            encode(&bytes)
        })
        .await
        .map_err(error)?
        .map_err(explain)?;
        i.snapshot = Some(meta);
        i.bytes = Some((png, thumb));
    }
    Ok(())
}

pub(super) fn store(c: &Connection, id: &str, images: &[Preview]) -> Result<(), ApiError> {
    for image in images {
        let meta = image
            .snapshot
            .as_ref()
            .ok_or_else(|| bad("Image was not captured"))?;
        if let Some((png, thumb)) = &image.bytes {
            c.execute(
                "INSERT OR IGNORE INTO command_images VALUES(?,?,?,?)",
                params![id, meta.sha256, png, thumb],
            )
            .map_err(error)?;
        }
    }
    Ok(())
}

#[derive(Deserialize, Default)]
pub(super) struct Options {
    #[serde(default)]
    thumbnail: bool,
}
pub(super) async fn get(
    State(s): State<Arc<AppState>>,
    Path((id, hash)): Path<(Uuid, String)>,
    Query(q): Query<Options>,
) -> Result<impl IntoResponse, ApiError> {
    let bytes: Vec<u8> = s
        .board
        .with(move |c| {
            let sql = if q.thumbnail {
                "SELECT thumb FROM command_images WHERE decision=? AND sha256=?"
            } else {
                "SELECT png FROM command_images WHERE decision=? AND sha256=?"
            };
            c.query_row(sql, params![id.to_string(), hash], |row| row.get(0))
                .optional()
                .map_err(error)?
                .ok_or_else(|| ApiError(StatusCode::NOT_FOUND, "Decision image not found".into()))
        })
        .await?;
    Ok((
        [
            (header::CONTENT_TYPE, "image/png"),
            (header::CACHE_CONTROL, "private, no-store"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (
                header::CONTENT_SECURITY_POLICY,
                "sandbox; default-src 'none'",
            ),
        ],
        bytes,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn fixture() -> Preview {
        serde_json::from_value(
            json!({"title":"Cut","alt":"Preview","host":"local","path":"/demo.jpg"}),
        )
        .unwrap()
    }
    #[test]
    fn one_machine_source_or_managed_export() {
        let mut image = fixture();
        for path in [
            "//server/share",
            "relative.png",
            "https://example.org/file",
            "/tmp/x\n",
        ] {
            image.path = Some(path.into());
            assert!(validate(std::slice::from_ref(&image)).is_err());
        }
        image.path = Some("/preview".into());
        image.export_id = Some(Uuid::new_v4());
        assert!(validate(std::slice::from_ref(&image)).is_err());
        image.path = None;
        image.host = None;
        validate(&[image]).unwrap();
        assert!(validate(&(0..5).map(|_| fixture()).collect::<Vec<_>>()).is_err());
    }
    #[test]
    fn raster_only_and_atomic_snapshots() {
        let mut c = Connection::open_in_memory().unwrap();
        super::super::init(&c).unwrap();
        assert!(encode(b"<svg/>").is_err());
        assert!(encode(b"GIF89a").is_err());
        let mut bytes = Cursor::new(Vec::new());
        image::RgbImage::new(960, 360)
            .write_to(&mut bytes, ImageFormat::Jpeg)
            .unwrap();
        let (meta, png, thumb) = encode(bytes.get_ref()).unwrap();
        assert_eq!(meta.width, 960);
        assert_eq!(meta.sha256, format!("{:x}", Sha256::digest(&png)));
        assert_ne!(meta.sha256, meta.source_sha256);
        assert_eq!(image::load_from_memory(&thumb).unwrap().width(), 480);
        let mut i = fixture();
        i.snapshot = Some(meta);
        i.bytes = Some((png, thumb));
        let images = [i];
        let tx = c.transaction().unwrap();
        store(&tx, "one", &images).unwrap();
        store(&tx, "one", &images).unwrap();
        let count = |db: &Connection| {
            db.query_row("SELECT count(*) FROM command_images", [], |r| {
                r.get::<_, u64>(0)
            })
            .unwrap()
        };
        assert_eq!(count(&tx), 1);
        tx.rollback().unwrap();
        assert_eq!(count(&c), 0);
    }
}
