//! Shared, revisioned semantic drawing scenes. No agent messaging or remote IO.
use crate::{ApiError, AppState};
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{StatusCode, header},
    routing::{get, post},
};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashSet},
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};
fn error(code: StatusCode, text: impl Into<String>) -> ApiError {
    ApiError(code, text.into())
}
fn db(_: impl std::fmt::Display) -> ApiError {
    error(
        StatusCode::INTERNAL_SERVER_ERROR,
        "Whiteboard storage unavailable; inspect the same operation before retrying",
    )
}
fn bad(text: &str) -> ApiError {
    error(StatusCode::BAD_REQUEST, text)
}
fn conflict(text: &str) -> ApiError {
    error(StatusCode::CONFLICT, text)
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
fn uuid(s: &str) -> bool {
    s.len() == 36 && uuid::Uuid::parse_str(s).is_ok()
}
fn rev() -> String {
    uuid::Uuid::new_v4().to_string()
}
pub(crate) fn init(c: &Connection) -> anyhow::Result<()> {
    crate::whiteboard_images::init(c)?;
    c.execute_batch("CREATE TABLE IF NOT EXISTS whiteboards(id TEXT PRIMARY KEY,data TEXT NOT NULL,deleted INTEGER NOT NULL DEFAULT 0); CREATE TABLE IF NOT EXISTS whiteboard_operations(board TEXT NOT NULL,id TEXT NOT NULL,digest TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(board,id)); CREATE TABLE IF NOT EXISTS whiteboard_element_ids(board TEXT NOT NULL,id TEXT NOT NULL,revision TEXT NOT NULL,creator TEXT NOT NULL,PRIMARY KEY(board,id)); CREATE TABLE IF NOT EXISTS whiteboard_history(board TEXT NOT NULL,revision INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(board,revision));")?;
    Ok(())
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(crate) struct Point {
    pub(crate) x: f64,
    pub(crate) y: f64,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(crate) struct Drawing {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<crate::whiteboard_images::ImageRef>,
    pub kind: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    #[serde(default)]
    pub text: String,
    #[serde(default = "ink")]
    pub color: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line_style: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line_weight: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub corner_radius: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub arrowheads: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parallel: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_size: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bold: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub members: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub routing: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from_port: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to_port: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub locked: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layer: Option<i32>,
    #[serde(default)]
    pub clean: bool,
    #[serde(default = "one")]
    pub seed: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub points: Option<Vec<Point>>,
}
fn ink() -> String {
    "ink".into()
}
fn one() -> u32 {
    1
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub(crate) struct Element {
    pub id: String,
    pub revision: String,
    #[serde(flatten)]
    pub drawing: Drawing,
    pub author: String,
    pub created_by: String,
    pub updated_at: u64,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub(crate) struct Scene {
    pub id: String,
    pub name: String,
    pub revision: u64,
    pub metadata_revision: String,
    #[serde(default)]
    pub locked: bool,
    pub ticket: Option<String>,
    pub elements: Vec<Element>,
    pub updated_at: u64,
}
impl Scene {
    pub(crate) fn require_unlocked(&self) -> Result<(), ApiError> {
        if self.locked {
            Err(error(
                StatusCode::LOCKED,
                "Whiteboard is locked; unlock it before editing",
            ))
        } else {
            Ok(())
        }
    }
}
pub(crate) fn load(c: &Connection, id: &str) -> Result<Scene, ApiError> {
    let data: Option<String> = c
        .query_row(
            "SELECT data FROM whiteboards WHERE id=?1 AND deleted=0",
            [id],
            |r| r.get(0),
        )
        .optional()
        .map_err(db)?;
    serde_json::from_str(&data.ok_or_else(|| error(StatusCode::NOT_FOUND, "Whiteboard not found"))?)
        .map_err(db)
}
fn write(c: &Connection, s: &Scene) -> Result<(), ApiError> {
    c.execute(
        "UPDATE whiteboards SET data=?2 WHERE id=?1",
        params![s.id, serde_json::to_string(s).map_err(db)?],
    )
    .map_err(db)?;
    Ok(())
}
fn actor(s: &str) -> bool {
    !s.trim().is_empty() && s.len() <= 80 && !s.chars().any(char::is_control)
}
fn bindable(kind: &str) -> bool {
    matches!(
        kind,
        "rectangle"
            | "ellipse"
            | "diamond"
            | "sticky"
            | "cylinder"
            | "cloud"
            | "document"
            | "person"
    )
}
fn port(v: &str) -> bool {
    matches!(v, "top" | "bottom" | "left" | "right")
}
pub(crate) fn valid(d: &Drawing) -> bool {
    [d.x, d.y, d.w, d.h]
        .iter()
        .all(|n| n.is_finite() && n.abs() <= 100_000.)
        && [
            "image",
            "frame",
            "group",
            "rectangle",
            "ellipse",
            "diamond",
            "sticky",
            "text",
            "arrow",
            "freehand",
            "cylinder",
            "cloud",
            "document",
            "person",
        ]
        .contains(&d.kind.as_str())
        && [
            "ink", "accent", "blue", "magenta", "yellow", "red", "orange", "green", "teal",
            "purple", "gray",
        ]
        .contains(&d.color.as_str())
        && d.fill.as_ref().is_none_or(|fill| {
            (bindable(&d.kind) || matches!(d.kind.as_str(), "arrow" | "frame" | "group"))
                && matches!(fill.as_str(), "none" | "soft")
        })
        && d.routing
            .as_deref()
            .is_none_or(|v| d.kind == "arrow" && matches!(v, "straight" | "elbow"))
        && d.from_port
            .as_deref()
            .is_none_or(|v| d.kind == "arrow" && d.from.is_some() && port(v))
        && d.to_port
            .as_deref()
            .is_none_or(|v| d.kind == "arrow" && d.to.is_some() && port(v))
        && d.line_style
            .as_deref()
            .is_none_or(|v| matches!(v, "solid" | "dashed" | "dotted"))
        && d.line_weight
            .as_deref()
            .is_none_or(|v| matches!(v, "thin" | "normal" | "bold"))
        && d.corner_radius
            .is_none_or(|v| d.kind == "rectangle" && (0. ..=1000.).contains(&v))
        && d.arrowheads
            .as_deref()
            .is_none_or(|v| d.kind == "arrow" && matches!(v, "none" | "start" | "end" | "both"))
        && (d.parallel.is_none() || d.kind == "arrow")
        && d.text_size
            .as_deref()
            .is_none_or(|v| matches!(v, "small" | "body" | "heading"))
        && if matches!(d.kind.as_str(), "frame" | "group") {
            !d.text.trim().is_empty()
                && d.members.as_ref().is_some_and(|ids| {
                    ids.len() <= 299
                        && ids.iter().all(|id| uuid(id))
                        && ids.iter().collect::<HashSet<_>>().len() == ids.len()
                })
        } else {
            d.members.is_none()
        }
        && (if d.kind == "image" {
            d.image
                .as_ref()
                .is_some_and(crate::whiteboard_images::valid)
                && d.text.is_empty()
        } else {
            d.image.is_none()
        })
        && d.text.len() <= 4800
        && !d.text.contains('\0')
        && d.seed <= 100_000
        && d.from.as_ref().is_none_or(|s| uuid(s))
        && d.to.as_ref().is_none_or(|s| uuid(s))
        && (d.kind == "arrow" || (d.from.is_none() && d.to.is_none()))
        && (matches!(d.kind.as_str(), "arrow" | "freehand") || (d.w >= 1. && d.h >= 1.))
        && d.points.as_ref().is_none_or(|ps| {
            d.kind == "freehand"
                && ps.len() <= 1500
                && ps.iter().all(|p| {
                    p.x.is_finite()
                        && p.y.is_finite()
                        && p.x.abs() <= 100_000.
                        && p.y.abs() <= 100_000.
                })
        })
}
fn container_structure_changed(old: Option<&Drawing>, new: Option<&Drawing>) -> bool {
    match (old, new) {
        (Some(old), Some(new)) if old.members.is_some() && new.members.is_some() => {
            old.kind != new.kind
                || old.members != new.members
                || [old.x, old.y, old.w, old.h] != [new.x, new.y, new.w, new.h]
        }
        (old, new) => {
            old.is_some_and(|d| d.members.is_some()) || new.is_some_and(|d| d.members.is_some())
        }
    }
}

fn dependencies(s: &Scene, ids: &HashSet<String>, upserts: &[Upsert]) -> HashSet<String> {
    let replacements: BTreeMap<_, _> = upserts.iter().map(|e| (&e.id, &e.element)).collect();
    let mut affected = ids.clone();
    for e in &s.elements {
        if ids.contains(&e.id)
            || e.drawing.from.as_ref().is_some_and(|id| ids.contains(id))
            || e.drawing.to.as_ref().is_some_and(|id| ids.contains(id))
        {
            affected.insert(e.id.clone());
            affected.extend(
                [&e.drawing.from, &e.drawing.to]
                    .into_iter()
                    .flatten()
                    .cloned(),
            );
        }
        if ids.contains(&e.id)
            && container_structure_changed(Some(&e.drawing), replacements.get(&e.id).copied())
        {
            affected.extend(e.drawing.members.iter().flatten().cloned());
        }
    }
    for up in upserts {
        let old = s
            .elements
            .iter()
            .find(|e| e.id == up.id)
            .map(|e| &e.drawing);
        if container_structure_changed(old, Some(&up.element)) {
            affected.extend(up.element.members.iter().flatten().cloned());
        }
        affected.extend(
            [&up.element.from, &up.element.to]
                .into_iter()
                .flatten()
                .cloned(),
        );
    }
    affected
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Upsert {
    id: String,
    expected_revision: Option<String>,
    element: Drawing,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Removal {
    id: String,
    revision: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Operations {
    #[serde(skip)]
    request_digest: Option<String>,
    operation_id: String,
    actor: String,
    #[serde(default)]
    upserts: Vec<Upsert>,
    #[serde(default)]
    deletes: Vec<Removal>,
    #[serde(default)]
    dependencies: BTreeMap<String, String>,
}
fn apply(c: &mut Connection, id: &str, b: Operations) -> Result<Scene, ApiError> {
    if !uuid(&b.operation_id)
        || !actor(&b.actor)
        || b.upserts.len() + b.deletes.len() > 300
        || b.dependencies.len() > 300
        || b.dependencies.keys().any(|id| !uuid(id))
        || b.upserts.is_empty() && b.deletes.is_empty()
    {
        return Err(bad("Invalid or empty drawing operation"));
    }
    let hash = b.request_digest.clone().unwrap_or(format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&b).map_err(db)?)
    ));
    let tx = c.transaction().map_err(db)?;
    let mut s = load(&tx, id)?;
    let existing: Option<(String, String)> = tx
        .query_row(
            "SELECT digest,result FROM whiteboard_operations WHERE board=?1 AND id=?2",
            params![id, b.operation_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(db)?;
    if let Some((digest, _result)) = existing {
        if digest != hash {
            return Err(conflict(
                "Operation UUID belongs to different drawing changes",
            ));
        }
        return Ok(s);
    }
    s.require_unlocked()?;
    let mut ids = HashSet::new();
    let mut expected = b.dependencies.clone();
    for up in &b.upserts {
        if !uuid(&up.id) || !ids.insert(up.id.clone()) || !valid(&up.element) {
            return Err(bad("Invalid drawing element or duplicate ID"));
        }
        if let Some(image) = &up.element.image {
            crate::whiteboard_images::require(&tx, id, image)?;
        }
        match s.elements.iter().find(|e| e.id == up.id) {
            Some(e) if Some(&e.revision) != up.expected_revision.as_ref() => {
                return Err(conflict(&format!(
                    "Element {} changed; keep your draft and read the scene",
                    up.id
                )));
            }
            None if up.expected_revision.is_some() => {
                let retained: Option<String> = tx
                    .query_row(
                        "SELECT revision FROM whiteboard_element_ids WHERE board=?1 AND id=?2",
                        params![id, up.id],
                        |r| r.get(0),
                    )
                    .optional()
                    .map_err(db)?;
                if retained.as_ref() != up.expected_revision.as_ref() {
                    return Err(conflict(&format!(
                        "Deleted or unknown element {}, or retained revision changed",
                        up.id
                    )));
                }
            }
            _ => (),
        };
        if let Some(revision) = &up.expected_revision
            && s.elements.iter().any(|e| e.id == up.id)
        {
            expected.insert(up.id.clone(), revision.clone());
        }
    }
    for removed in &b.deletes {
        if !uuid(&removed.id) || !ids.insert(removed.id.clone()) {
            return Err(bad("Invalid or repeated deletion ID"));
        }
        expected.insert(removed.id.clone(), removed.revision.clone());
    }
    let mut containers: BTreeMap<_, Vec<_>> = BTreeMap::new();
    for e in s.elements.iter().filter(|e| e.drawing.locked == Some(true)) {
        for id in e.drawing.members.iter().flatten() {
            containers.entry(id).or_default().push(e.id.as_str());
        }
    }
    let mut locked = std::collections::BTreeSet::new();
    for e in &s.elements {
        if !ids.contains(&e.id) {
            continue;
        }
        if let Some(owners) = containers.get(&e.id) {
            locked.extend(owners);
        }
        if e.drawing.locked == Some(true) {
            let unlock_only = b.upserts.iter().find(|up| up.id == e.id).is_some_and(|up| {
                let mut unlocked = e.drawing.clone();
                unlocked.locked = up.element.locked;
                up.element.locked != Some(true) && unlocked == up.element
            });
            if !unlock_only {
                locked.insert(e.id.as_str());
            }
        }
    }
    for e in s.elements.iter().filter(|e| e.drawing.kind == "arrow") {
        if e.drawing.locked != Some(true) && !containers.contains_key(&e.id) {
            continue;
        }
        for id in [&e.drawing.from, &e.drawing.to].into_iter().flatten() {
            if !ids.contains(id) {
                continue;
            }
            let previous = s.elements.iter().find(|item| &item.id == id);
            let next = b.upserts.iter().find(|item| &item.id == id);
            let geometry_changed = match (previous, next) {
                (Some(old), Some(new)) => {
                    let (old, new) = (&old.drawing, &new.element);
                    old.kind != new.kind
                        || [old.x, old.y, old.w, old.h] != [new.x, new.y, new.w, new.h]
                }
                _ => true,
            };
            if geometry_changed {
                if e.drawing.locked == Some(true) {
                    locked.insert(e.id.as_str());
                }
                if let Some(owners) = containers.get(&e.id) {
                    locked.extend(owners);
                }
            }
        }
    }
    if !locked.is_empty() {
        return Err(error(
            StatusCode::LOCKED,
            format!(
                "Unlock elements first: {}",
                locked.into_iter().collect::<Vec<_>>().join(", ")
            ),
        ));
    }
    let required = dependencies(&s, &ids, &b.upserts);
    let mut missing = s
        .elements
        .iter()
        .filter(|e| required.contains(&e.id) && !expected.contains_key(&e.id))
        .map(|e| e.id.as_str())
        .collect::<Vec<_>>();
    missing.sort_unstable();
    let mut stale = vec![];
    let mut absent = vec![];
    for (target, revision) in &expected {
        match s.elements.iter().find(|e| &e.id == target) {
            Some(e) if &e.revision != revision => stale.push(target.as_str()),
            None => absent.push(target.as_str()),
            _ => (),
        }
    }
    let details = [
        ("Missing revisions", missing),
        ("Stale revisions", stale),
        ("Deleted or unknown IDs", absent),
    ]
    .into_iter()
    .filter(|(_, ids)| !ids.is_empty())
    .map(|(label, ids)| format!("{label}: {}", ids.join(", ")))
    .collect::<Vec<_>>();
    if !details.is_empty() {
        return Err(conflict(&details.join("; ")));
    }
    let deleted: HashSet<_> = b.deletes.iter().map(|d| d.id.as_str()).collect();
    s.elements.retain(|e| !deleted.contains(e.id.as_str()));
    for up in b.upserts {
        let previous = s.elements.iter().position(|e| e.id == up.id);
        if previous.is_none() {
            let exists: bool = tx
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM whiteboard_element_ids WHERE board=?1 AND id=?2)",
                    params![id, up.id],
                    |r| r.get(0),
                )
                .map_err(db)?;
            if exists && up.expected_revision.is_none() {
                return Err(conflict(
                    "Element UUID was deleted; use a new UUID or explicitly restore its retained revision",
                ));
            }
            let count: i64 = tx
                .query_row("SELECT count(*) FROM whiteboard_element_ids", [], |r| {
                    r.get(0)
                })
                .map_err(db)?;
            if !exists && count >= 100000 {
                return Err(conflict("Retained element identity capacity reached"));
            }
        }
        let retained_creator: Option<String> = tx
            .query_row(
                "SELECT creator FROM whiteboard_element_ids WHERE board=?1 AND id=?2",
                params![id, up.id],
                |r| r.get(0),
            )
            .optional()
            .map_err(db)?;
        let e = Element {
            id: up.id,
            revision: rev(),
            drawing: up.element,
            created_by: previous.map_or_else(
                || retained_creator.unwrap_or_else(|| b.actor.clone()),
                |i| s.elements[i].created_by.clone(),
            ),
            author: b.actor.clone(),
            updated_at: now(),
        };
        tx.execute("INSERT INTO whiteboard_element_ids(board,id,revision,creator) VALUES(?1,?2,?3,?4) ON CONFLICT(board,id) DO UPDATE SET revision=excluded.revision",params![id,e.id,e.revision,e.created_by]).map_err(db)?;
        if let Some(i) = previous {
            s.elements[i] = e;
        } else {
            s.elements.push(e);
        }
    }
    if s.elements.len() > 300 {
        return Err(bad("Whiteboard limit is 300 elements"));
    }
    for e in &s.elements {
        for target in [&e.drawing.from, &e.drawing.to].into_iter().flatten() {
            if target == &e.id
                || !s
                    .elements
                    .iter()
                    .any(|other| other.id == *target && bindable(&other.drawing.kind))
            {
                return Err(conflict(&format!(
                    "Arrow {} needs existing shape {target}; detach it before deleting the shape",
                    e.id
                )));
            }
        }
    }
    for container in s.elements.iter().filter(|e| e.drawing.members.is_some()) {
        for member in container.drawing.members.iter().flatten() {
            if !s
                .elements
                .iter()
                .any(|e| &e.id == member && e.drawing.members.is_none())
            {
                return Err(conflict(&format!(
                    "Container {} needs existing non-container member {member}; update membership before deleting the member",
                    container.id
                )));
            }
        }
    }
    s.revision += 1;
    s.updated_at = now();
    let result = serde_json::to_string(&s).map_err(db)?;
    if result.len() > 1024 * 1024 {
        return Err(bad("Whiteboard exceeds 1 MiB scene limit"));
    }
    let count: i64 = tx
        .query_row("SELECT count(*) FROM whiteboard_operations", [], |r| {
            r.get(0)
        })
        .map_err(db)?;
    if count >= 100000 {
        return Err(conflict(
            "Whiteboard operation capacity reached; review retained state",
        ));
    }
    let total: i64 = tx
        .query_row(
            "SELECT coalesce(sum(length(data)),0) FROM whiteboards WHERE id<>?1",
            [id],
            |r| r.get(0),
        )
        .map_err(db)?;
    if total + result.len() as i64 > 16 * 1024 * 1024 {
        return Err(conflict("Whiteboard scene capacity reached"));
    }
    write(&tx, &s)?;
    tx.execute(
        "INSERT INTO whiteboard_operations VALUES(?1,?2,?3,?4)",
        params![
            id,
            b.operation_id,
            hash,
            serde_json::to_string(&json!({"operation_id":b.operation_id,"revision":s.revision}))
                .map_err(db)?
        ],
    )
    .map_err(db)?;
    save_history(&tx, &s, Some(&b.actor), false)?;
    crate::whiteboard_images::gc(&tx)?;
    tx.commit().map_err(db)?;
    Ok(s)
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Create {
    id: String,
    name: String,
    #[serde(default)]
    ticket: Option<String>,
}
fn valid_name(name: &str) -> bool {
    !name.trim().is_empty() && name.len() <= 120 && !name.chars().any(char::is_control)
}
fn valid_ticket(c: &Connection, ticket: &Option<String>) -> Result<(), ApiError> {
    if let Some(t) = ticket {
        if !uuid(t) {
            return Err(bad("Ticket must be a ticket UUID"));
        }
        let exists:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM tickets WHERE id=?1 AND NOT EXISTS (SELECT 1 FROM ticket_deletions WHERE id=?1))",[t],|r|r.get(0)).map_err(db)?;
        if !exists {
            return Err(conflict("Linked ticket is unavailable"));
        }
    }
    Ok(())
}
async fn create(
    State(s): State<Arc<AppState>>,
    Json(b): Json<Create>,
) -> Result<Json<Scene>, ApiError> {
    if !uuid(&b.id) || !valid_name(&b.name) {
        return Err(bad("Use a UUID and a nonblank name up to 120 bytes"));
    }
    s.board
        .whiteboard_write(move |c| {
            valid_ticket(c, &b.ticket)?;
            let count: i64 = c
                .query_row(
                    "SELECT count(*) FROM whiteboards WHERE deleted=0",
                    [],
                    |r| r.get(0),
                )
                .map_err(db)?;
            if count >= 100 {
                return Err(conflict("Whiteboard capacity reached"));
            }
            let exists: bool = c
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM whiteboards WHERE id=?1)",
                    [&b.id],
                    |r| r.get(0),
                )
                .map_err(db)?;
            if exists {
                return Err(conflict(
                    "Whiteboard UUID already exists; inspect it before proceeding",
                ));
            }
            let scene = Scene {
                id: b.id,
                name: b.name,
                revision: 1,
                metadata_revision: rev(),
                locked: false,
                ticket: b.ticket,
                elements: vec![],
                updated_at: now(),
            };
            c.execute(
                "INSERT INTO whiteboards(id,data) VALUES(?1,?2)",
                params![scene.id, serde_json::to_string(&scene).map_err(db)?],
            )
            .map_err(db)?;
            Ok(Json(scene))
        })
        .await
}
async fn list(State(s): State<Arc<AppState>>) -> Result<Json<Value>, ApiError> {
    s.board.whiteboard_write(|c|{let mut q=c.prepare("SELECT data FROM whiteboards WHERE deleted=0 ORDER BY rowid DESC LIMIT 100").map_err(db)?;let rows=q.query_map([],|r|r.get::<_,String>(0)).map_err(db)?;let mut out=vec![];for row in rows{let scene:Scene=serde_json::from_str(&row.map_err(db)?).map_err(db)?;out.push(json!({"id":scene.id,"name":scene.name,"revision":scene.revision,"metadata_revision":scene.metadata_revision,"locked":scene.locked,"ticket":scene.ticket,"updated_at":scene.updated_at,"elements":scene.elements.len()}));}Ok(Json(json!({"whiteboards":out})))}).await
}
async fn detail(
    State(s): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<Scene>, ApiError> {
    s.board
        .whiteboard_write(move |c| Ok(Json(load(c, &id)?)))
        .await
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Metadata {
    revision: String,
    name: Option<String>,
    #[serde(default)]
    ticket: Option<String>,
    locked: Option<bool>,
    actor: Option<String>,
}
fn save_history(
    tx: &Connection,
    s: &Scene,
    actor: Option<&str>,
    lock_change: bool,
) -> Result<(), ApiError> {
    let mut historical: Value = serde_json::to_value(s).map_err(db)?;
    historical["actor"] = json!(actor);
    if lock_change {
        historical["board_locked"] = json!(s.locked);
    }
    tx.execute(
        "INSERT INTO whiteboard_history VALUES(?1,?2,?3)",
        params![
            s.id,
            s.revision,
            serde_json::to_string(&historical).map_err(db)?
        ],
    )
    .map_err(db)?;
    tx.execute(
        "DELETE FROM whiteboard_history WHERE board=?1 AND revision < ?2",
        params![s.id, s.revision.saturating_sub(100)],
    )
    .map_err(db)?;
    loop {
        let bytes: i64 = tx
            .query_row(
                "SELECT coalesce(sum(length(data)),0) FROM whiteboard_history",
                [],
                |r| r.get(0),
            )
            .map_err(db)?;
        if bytes <= 32 * 1024 * 1024 {
            break;
        }
        tx.execute("DELETE FROM whiteboard_history WHERE rowid=(SELECT rowid FROM whiteboard_history ORDER BY rowid LIMIT 1)",[]).map_err(db)?;
    }
    Ok(())
}
async fn metadata(
    State(s): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(b): Json<Metadata>,
) -> Result<Json<Scene>, ApiError> {
    if b.locked.is_some() {
        if b.name.is_some() || b.ticket.is_some() || !b.actor.as_deref().is_some_and(actor) {
            return Err(bad(
                "Send a separate lock change with revision, locked and actor",
            ));
        }
    } else if !b.name.as_deref().is_some_and(valid_name)
        || b.actor.as_deref().is_some_and(|v| !actor(v))
    {
        return Err(bad("Invalid whiteboard name"));
    }
    s.board
        .whiteboard_write(move |c| {
            let tx = c.transaction().map_err(db)?;
            let mut scene = load(&tx, &id)?;
            if scene.metadata_revision != b.revision {
                return Err(conflict("Board details changed; refresh before editing"));
            }
            if let Some(locked) = b.locked {
                if scene.locked == locked {
                    return Ok(Json(scene));
                }
                scene.locked = locked;
            } else {
                scene.require_unlocked()?;
                valid_ticket(&tx, &b.ticket)?;
                scene.name = b.name.ok_or_else(|| bad("Invalid whiteboard name"))?;
                scene.ticket = b.ticket;
            }
            scene.metadata_revision = rev();
            scene.revision += 1;
            scene.updated_at = now();
            write(&tx, &scene)?;
            save_history(&tx, &scene, b.actor.as_deref(), b.locked.is_some())?;
            tx.commit().map_err(db)?;
            Ok(Json(scene))
        })
        .await
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DeleteBoard {
    revision: u64,
}
async fn delete_board(
    State(s): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(b): Json<DeleteBoard>,
) -> Result<StatusCode, ApiError> {
    s.board
        .whiteboard_write(move |c| {
            let tx = c.transaction().map_err(db)?;
            let scene = load(&tx, &id)?;
            scene.require_unlocked()?;
            if scene.revision != b.revision {
                return Err(conflict("Board changed; refresh before deleting"));
            }
            tx.execute("UPDATE whiteboards SET deleted=1 WHERE id=?1", [&id])
                .map_err(db)?;
            crate::whiteboard_images::gc(&tx)?;
            tx.commit().map_err(db)?;
            Ok(StatusCode::NO_CONTENT)
        })
        .await
}
async fn operations(
    State(s): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(b): Json<Operations>,
) -> Result<Json<Scene>, ApiError> {
    s.board
        .whiteboard_write(move |c| Ok(Json(apply(c, &id, b)?)))
        .await
}
async fn add_elements(
    State(s): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(b): Json<Operations>,
) -> Result<Json<Scene>, ApiError> {
    if !b.deletes.is_empty() || b.upserts.iter().any(|e| e.expected_revision.is_some()) {
        return Err(bad("Create accepts only new elements"));
    }
    s.board
        .whiteboard_write(move |c| Ok(Json(apply(c, &id, b)?)))
        .await
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Edit {
    operation_id: String,
    actor: String,
    revision: String,
    changes: serde_json::Map<String, Value>,
    #[serde(default)]
    dependencies: BTreeMap<String, String>,
}
async fn edit(
    State(s): State<Arc<AppState>>,
    Path((id, element)): Path<(String, String)>,
    Json(b): Json<Edit>,
) -> Result<Json<Scene>, ApiError> {
    let request_digest = format!("{:x}", Sha256::digest(serde_json::to_vec(&b).map_err(db)?));
    s.board
        .whiteboard_write(move |c| {
            let prior: Option<String> = c
                .query_row(
                    "SELECT digest FROM whiteboard_operations WHERE board=?1 AND id=?2",
                    params![id, b.operation_id],
                    |r| r.get(0),
                )
                .optional()
                .map_err(db)?;
            if let Some(prior) = prior {
                if prior != request_digest {
                    return Err(conflict(
                        "Operation UUID belongs to different drawing changes",
                    ));
                }
                return Ok(Json(load(c, &id)?));
            }
            let scene = load(c, &id)?;
            let old = scene
                .elements
                .iter()
                .find(|e| e.id == element)
                .ok_or_else(|| conflict(&format!("Deleted or unknown element {element}")))?;
            let mut value = serde_json::to_value(&old.drawing).map_err(db)?;
            for (k, v) in b.changes {
                if ![
                    "kind",
                    "x",
                    "y",
                    "w",
                    "h",
                    "text",
                    "color",
                    "clean",
                    "seed",
                    "from",
                    "to",
                    "points",
                    "image",
                    "fill",
                    "line_style",
                    "line_weight",
                    "corner_radius",
                    "arrowheads",
                    "parallel",
                    "text_size",
                    "bold",
                    "members",
                    "routing",
                    "from_port",
                    "to_port",
                    "locked",
                    "layer",
                ]
                .contains(&k.as_str())
                {
                    return Err(bad("Unknown drawing property"));
                }
                value[&k] = v;
            }
            let drawing =
                serde_json::from_value(value).map_err(|_| bad("Invalid drawing fields"))?;
            Ok(Json(apply(
                c,
                &id,
                Operations {
                    request_digest: Some(request_digest),
                    operation_id: b.operation_id,
                    actor: b.actor,
                    upserts: vec![Upsert {
                        id: element,
                        expected_revision: Some(b.revision),
                        element: drawing,
                    }],
                    deletes: vec![],
                    dependencies: b.dependencies,
                },
            )?))
        })
        .await
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DeleteElement {
    operation_id: String,
    actor: String,
    revision: String,
    #[serde(default)]
    dependencies: BTreeMap<String, String>,
}
async fn delete_element(
    State(s): State<Arc<AppState>>,
    Path((id, element)): Path<(String, String)>,
    Json(b): Json<DeleteElement>,
) -> Result<Json<Scene>, ApiError> {
    s.board
        .whiteboard_write(move |c| {
            Ok(Json(apply(
                c,
                &id,
                Operations {
                    request_digest: None,
                    operation_id: b.operation_id,
                    actor: b.actor,
                    upserts: vec![],
                    deletes: vec![Removal {
                        id: element,
                        revision: b.revision,
                    }],
                    dependencies: b.dependencies,
                },
            )?))
        })
        .await
}
async fn operation(
    State(s): State<Arc<AppState>>,
    Path((id, op)): Path<(String, String)>,
) -> Result<Json<Value>, ApiError> {
    s.board
        .whiteboard_write(move |c| {
            load(c, &id)?;
            let result: Option<String> = c
                .query_row(
                    "SELECT result FROM whiteboard_operations WHERE board=?1 AND id=?2",
                    params![id, op],
                    |r| r.get(0),
                )
                .optional()
                .map_err(db)?;
            Ok(Json(
                serde_json::from_str(&result.ok_or_else(|| {
                    error(
                        StatusCode::NOT_FOUND,
                        "Operation not committed; do not replay uncertain input automatically",
                    )
                })?)
                .map_err(db)?,
            ))
        })
        .await
}
pub(crate) fn description(s: &Scene) -> String {
    let mut text = format!("{} · revision {}\n", s.name, s.revision);
    for e in &s.elements {
        text.push_str(&format!("{} {} {:?} at ({:.0},{:.0}) size {:.0}×{:.0}; revision {}; created by {}; last edit {}",e.id,e.drawing.kind,e.drawing.text,e.drawing.x,e.drawing.y,e.drawing.w,e.drawing.h,e.revision,e.created_by,e.author));
        text.push_str(&format!(
            "; color {}; fill {}",
            e.drawing.color,
            e.drawing
                .fill
                .as_deref()
                .unwrap_or(if e.drawing.kind == "sticky" {
                    "default sticky"
                } else {
                    "none"
                })
        ));
        if let Some(image) = &e.drawing.image {
            text.push_str(&format!(
                "; image {}×{} pixels; blob {}",
                image.width, image.height, image.id
            ));
        }
        if e.drawing.kind == "arrow" {
            text.push_str(&format!(
                "; {} → {}",
                e.drawing.from.as_deref().unwrap_or("free"),
                e.drawing.to.as_deref().unwrap_or("free")
            ));
        }
        let d = &e.drawing;
        for (key, value) in [
            ("line style", &d.line_style),
            ("line weight", &d.line_weight),
            ("arrowheads", &d.arrowheads),
            ("text size", &d.text_size),
        ] {
            if let Some(value) = value {
                text.push_str(&format!("; {key} {value}"));
            }
        }
        if let Some(radius) = d.corner_radius {
            text.push_str(&format!("; corner radius {radius}"));
        }
        if d.parallel == Some(true) {
            text.push_str("; parallel arrow");
        }
        if d.bold == Some(true) {
            text.push_str("; bold text");
        }
        if let Some(members) = &d.members {
            text.push_str(&format!("; members [{}]", members.join(", ")));
        }
        if let Some(v) = &d.routing {
            text.push_str(&format!("; routing {v}"));
        }
        if let Some(v) = &d.from_port {
            text.push_str(&format!("; source port {v}"));
        }
        if let Some(v) = &d.to_port {
            text.push_str(&format!("; destination port {v}"));
        }
        if d.locked == Some(true) {
            text.push_str("; locked");
        }
        if let Some(v) = d.layer {
            text.push_str(&format!("; layer {v}"));
        }
        text.push('\n');
    }
    text
}
async fn readback(
    State(s): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    s.board
        .whiteboard_write(move |c| {
            let scene = load(c, &id)?;
            Ok(Json(
                json!({"id":scene.id,"revision":scene.revision,"description":description(&scene)}),
            ))
        })
        .await
}
async fn history(
    State(s): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    s.board.whiteboard_write(move|c|{load(c,&id)?;let mut q=c.prepare("SELECT revision,data FROM whiteboard_history WHERE board=?1 ORDER BY revision DESC LIMIT 100").map_err(db)?;let rows=q.query_map([id],|r|Ok((r.get::<_,u64>(0)?,r.get::<_,String>(1)?))).map_err(db)?;let mut out=vec![];for row in rows{let(revision,data)=row.map_err(db)?;let scene:Scene=serde_json::from_str(&data).map_err(db)?;out.push(json!({"revision":revision,"updated_at":scene.updated_at,"elements":scene.elements.len()}));}Ok(Json(json!({"history":out})))}).await
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Since {
    since: u64,
    through: Option<u64>,
}
fn revisions_diff(c: &Connection, id: &str, range: Since) -> Result<Value, ApiError> {
    let current = load(c, id)?;
    let end = range.through.unwrap_or(current.revision);
    if range.since == 0 || range.since > end || end > current.revision {
        return Err(bad("Invalid whiteboard revision range"));
    }
    if range.since == end {
        return Ok(
            json!({"since":range.since,"through":end,"current_revision":current.revision,"revisions":[]}),
        );
    }
    let mut statement=c.prepare("SELECT revision,data FROM whiteboard_history WHERE board=? AND revision BETWEEN ? AND ? ORDER BY revision").map_err(db)?;
    let rows = statement
        .query_map(params![id, range.since, end], |r| {
            Ok((r.get::<_, u64>(0)?, r.get::<_, String>(1)?))
        })
        .map_err(db)?;
    let mut previous = if range.since == 1 {
        Some(Vec::<Element>::new())
    } else {
        None
    };
    let mut expected = range.since + 1;
    let mut changes = 0;
    let mut revisions = Vec::new();
    for row in rows {
        let (revision, raw) = row.map_err(db)?;
        let payload: Value = serde_json::from_str(&raw).map_err(db)?;
        let elements: Vec<Element> =
            serde_json::from_value(payload["elements"].clone()).map_err(db)?;
        if revision == range.since {
            previous = Some(elements);
            continue;
        }
        if revision != expected || previous.is_none() {
            break;
        }
        let old = previous.take().unwrap();
        let by_id: BTreeMap<_, _> = old.iter().map(|e| (&e.id, e)).collect();
        let new_ids: HashSet<_> = elements.iter().map(|e| &e.id).collect();
        let mut diff = Vec::new();
        for element in &elements {
            let kind = match by_id.get(&element.id) {
                None => "added",
                Some(old) if old.revision != element.revision => "changed",
                _ => continue,
            };
            diff.push(json!({"id":element.id,"kind":kind,"author":element.author,"created_by":element.created_by,"element_revision":element.revision}));
        }
        for old in &old {
            if !new_ids.contains(&old.id) {
                diff.push(json!({"id":old.id,"kind":"deleted","author":old.author,"created_by":old.created_by,"element_revision":old.revision}));
            }
        }
        changes += diff.len();
        if changes > 4000 {
            return Err(error(
                StatusCode::PAYLOAD_TOO_LARGE,
                "Diff exceeds 4,000 edits; request a smaller through range",
            ));
        }
        let mut entry = json!({"revision":revision,"actor":payload["actor"],"changes":diff});
        if let Some(locked) = payload["board_locked"].as_bool() {
            entry["board_locked"] = json!(locked);
        }
        revisions.push(entry);
        previous = Some(elements);
        expected += 1;
    }
    if expected != end + 1 {
        return Err(error(
            StatusCode::GONE,
            "Part of this revision range is no longer retained; fetch the current scene",
        ));
    }
    Ok(
        json!({"since":range.since,"through":end,"current_revision":current.revision,"revisions":revisions}),
    )
}
async fn changes(
    State(s): State<Arc<AppState>>,
    Path(id): Path<String>,
    Query(range): Query<Since>,
) -> Result<Json<Value>, ApiError> {
    s.board
        .with(move |c| revisions_diff(c, &id, range).map(Json))
        .await
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct GraphNode {
    id: String,
    label: String,
    #[serde(default = "rectangle")]
    kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    fill: Option<String>,
}
fn rectangle() -> String {
    "rectangle".into()
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Edge {
    id: String,
    from: String,
    to: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    from_port: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    to_port: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    fill: Option<String>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct GraphRegion {
    id: String,
    label: String,
    kind: String,
    members: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    fill: Option<String>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Graph {
    operation_id: String,
    actor: String,
    nodes: Vec<GraphNode>,
    #[serde(default)]
    edges: Vec<Edge>,
    #[serde(default = "right")]
    direction: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    layout: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    regions: Vec<GraphRegion>,
}
fn right() -> String {
    "right".into()
}

fn graph_drawing(kind: String, text: String, x: f64, y: f64, w: f64, h: f64) -> Drawing {
    Drawing {
        kind,
        text,
        x,
        y,
        w,
        h,
        color: "magenta".into(),
        seed: 1,
        clean: false,
        image: None,
        fill: None,
        line_style: None,
        line_weight: None,
        corner_radius: None,
        arrowheads: None,
        parallel: None,
        text_size: None,
        bold: None,
        members: None,
        routing: None,
        from_port: None,
        to_port: None,
        layer: None,
        locked: None,
        from: None,
        to: None,
        points: None,
    }
}
fn graph_upsert(id: String, element: Drawing) -> Upsert {
    Upsert {
        id,
        expected_revision: None,
        element,
    }
}

fn graph_plan(b: Graph, origin: f64, request_digest: String) -> Result<Operations, ApiError> {
    let n = b.nodes.len();
    if !(1..=40).contains(&n)
        || b.edges.len() > 80
        || b.regions.len() > 20
        || !matches!(b.direction.as_str(), "right" | "down")
        || b.layout
            .as_deref()
            .is_some_and(|v| !matches!(v, "linear" | "layered"))
        || b.layout.as_deref() == Some("linear") && !b.regions.is_empty()
    {
        return Err(bad(
            "Use 1–40 nodes, at most 80 edges and 20 containers, and right/down layout",
        ));
    }
    let layered = b.layout.as_deref() == Some("layered") || !b.regions.is_empty();
    let by_id: BTreeMap<_, _> = b
        .nodes
        .iter()
        .enumerate()
        .map(|(i, node)| (node.id.as_str(), i))
        .collect();
    if by_id.len() != n || b.nodes.iter().any(|node| !bindable(&node.kind)) {
        return Err(bad("Graph nodes must have distinct IDs and be shapes"));
    }
    let mut edges = Vec::new();
    for e in &b.edges {
        let Some((&a, &z)) = by_id.get(e.from.as_str()).zip(by_id.get(e.to.as_str())) else {
            return Err(bad("Unknown graph endpoint"));
        };
        if a == z && layered {
            return Err(bad("Layered graphs do not support self-edges"));
        }
        edges.push((a, z));
    }
    let mut owners = vec![None; n];
    for (r, region) in b.regions.iter().enumerate() {
        if !matches!(region.kind.as_str(), "frame" | "group") || region.members.is_empty() {
            return Err(bad("Graph regions must be nonempty frames or groups"));
        }
        for id in &region.members {
            let Some(&i) = by_id.get(id.as_str()) else {
                return Err(bad("Unknown region member"));
            };
            if owners[i].replace(r).is_some() {
                return Err(bad("A graph node may belong to only one region"));
            }
        }
    }
    let mut ranks: Vec<_> = (0..n).collect();
    if layered {
        let mut reachable = vec![vec![false; n]; n];
        for &(a, z) in &edges {
            reachable[a][z] = true;
        }
        for k in 0..n {
            for i in 0..n {
                if reachable[i][k] {
                    for j in 0..n {
                        reachable[i][j] |= reachable[k][j];
                    }
                }
            }
        }
        // Collapse strongly connected components into the same rank, then
        // propagate longest-path ranks across the component DAG.
        let component: Vec<_> = (0..n)
            .map(|i| {
                (0..i)
                    .find(|&j| reachable[i][j] && reachable[j][i])
                    .unwrap_or(i)
            })
            .collect();
        let mut rank = vec![0; n];
        for _ in 0..n {
            for &(a, z) in &edges {
                let (a, z) = (component[a], component[z]);
                if a != z {
                    rank[z] = rank[z].max(rank[a] + 1);
                }
            }
        }
        ranks = component.iter().map(|i| rank[*i]).collect();
    }
    // Put each region in a separate cross-axis band, keeping its bounding
    // box clear of unrelated nodes even when edges cross between regions.
    let mut lane = vec![0; n];
    if layered {
        let mut offset = 0;
        for group in (0..b.regions.len()).map(Some).chain(std::iter::once(None)) {
            let mut counts = vec![0; n];
            for i in 0..n {
                if owners[i] == group {
                    lane[i] = offset + counts[ranks[i]];
                    counts[ranks[i]] += 1;
                }
            }
            offset += counts.into_iter().max().unwrap_or(0);
        }
    }
    let right = b.direction == "right";
    let positions: Vec<_> = (0..n)
        .map(|i| {
            if right {
                (80. + ranks[i] as f64 * 270., origin + lane[i] as f64 * 180.)
            } else {
                (80. + lane[i] as f64 * 280., origin + ranks[i] as f64 * 180.)
            }
        })
        .collect();
    let mut upserts = vec![];
    for (region_idx, region) in b.regions.into_iter().enumerate() {
        let (min_x, min_y, max_x, max_y) = (0..n).filter(|&i| owners[i] == Some(region_idx)).fold(
            (
                f64::INFINITY,
                f64::INFINITY,
                f64::NEG_INFINITY,
                f64::NEG_INFINITY,
            ),
            |(l, t, r, b), i| {
                let (x, y) = positions[i];
                (l.min(x), t.min(y), r.max(x + 200.), b.max(y + 100.))
            },
        );
        let mut d = graph_drawing(
            region.kind,
            region.label,
            min_x - 26.,
            min_y - 42.,
            max_x - min_x + 52.,
            max_y - min_y + 68.,
        );
        d.color = region.color.unwrap_or(d.color);
        d.fill = region.fill;
        d.members = Some(region.members);
        upserts.push(graph_upsert(region.id, d));
    }
    for (node, (x, y)) in b.nodes.into_iter().zip(positions.iter().copied()) {
        let mut d = graph_drawing(node.kind, node.label, x, y, 200., 100.);
        d.color = node.color.unwrap_or(d.color);
        d.fill = node.fill;
        upserts.push(graph_upsert(node.id, d));
    }
    for (e, (a, z)) in b.edges.into_iter().zip(edges) {
        let ((x, y), (tx, ty)) = (positions[a], positions[z]);
        let mut d = graph_drawing(
            "arrow".into(),
            e.label.unwrap_or_default(),
            x + 100.,
            y + 50.,
            tx - x,
            ty - y,
        );
        d.color = e.color.unwrap_or(d.color);
        d.fill = e.fill;
        d.from = Some(e.from);
        d.to = Some(e.to);
        d.from_port = e.from_port;
        d.to_port = e.to_port;
        d.routing = layered.then(|| "elbow".into());
        upserts.push(graph_upsert(e.id, d));
    }
    Ok(Operations {
        request_digest: Some(request_digest),
        operation_id: b.operation_id,
        actor: b.actor,
        upserts,
        deletes: vec![],
        dependencies: BTreeMap::new(),
    })
}

async fn graph(
    State(s): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(b): Json<Graph>,
) -> Result<Json<Scene>, ApiError> {
    let request_digest = format!("{:x}", Sha256::digest(serde_json::to_vec(&b).map_err(db)?));
    s.board
        .whiteboard_write(move |c| {
            let scene = load(c, &id)?;
            let origin = scene
                .elements
                .iter()
                .map(|e| e.drawing.y + e.drawing.h.abs())
                .fold(0., f64::max)
                + 100.;
            let operations = graph_plan(b, origin, request_digest)?;
            Ok(Json(apply(c, &id, operations)?))
        })
        .await
}
// Snapshot exports deliberately do not render images or send them anywhere.
async fn export_json(
    State(s): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<impl axum::response::IntoResponse, ApiError> {
    s.board.whiteboard_write(move|c|{let scene=load(c,&id)?;Ok(([(header::CONTENT_DISPOSITION,"attachment; filename=whiteboard.json"),(header::CACHE_CONTROL,"no-store")],Json(json!({"type":"cc-whiteboard","version":1,"scene":scene,"description":description(&scene)}))))}).await
}
pub(crate) fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/v1/whiteboards", get(list).post(create))
        .route(
            "/api/v1/whiteboards/{id}",
            get(detail).patch(metadata).delete(delete_board),
        )
        .route("/api/v1/whiteboards/{id}/operations", post(operations))
        .route(
            "/api/v1/whiteboards/{id}/operations/{operation}",
            get(operation),
        )
        .route("/api/v1/whiteboards/{id}/elements", post(add_elements))
        .route(
            "/api/v1/whiteboards/{id}/elements/{element}",
            axum::routing::patch(edit).delete(delete_element),
        )
        .route("/api/v1/whiteboards/{id}/graph", post(graph))
        .route("/api/v1/whiteboards/{id}/description", get(readback))
        .route("/api/v1/whiteboards/{id}/history", get(history))
        .route("/api/v1/whiteboards/{id}/changes", get(changes))
        .route("/api/v1/whiteboards/{id}/export", get(export_json))
        .layer(axum::extract::DefaultBodyLimit::max(2 * 1024 * 1024))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture(c: &Connection) -> Scene {
        init(c).unwrap();
        let scene = Scene {
            id: rev(),
            name: "Synthetic whiteboard".into(),
            revision: 1,
            metadata_revision: rev(),
            locked: false,
            ticket: None,
            elements: vec![],
            updated_at: now(),
        };
        c.execute(
            "INSERT INTO whiteboards(id,data) VALUES(?1,?2)",
            params![scene.id, serde_json::to_string(&scene).unwrap()],
        )
        .unwrap();
        scene
    }
    #[test]
    fn image_elements_use_board_blobs_and_ordinary_revision_guards() {
        let mut c = Connection::open_in_memory().unwrap();
        let scene = fixture(&c);
        let r = crate::whiteboard_images::ImageRef {
            id: "a".repeat(64),
            width: 32,
            height: 16,
        };
        let mut d = drawing("");
        d.kind = "image".into();
        d.image = Some(r.clone());
        let id = rev();
        let make = |expected_revision, element| {
            batch(vec![Upsert {
                id: id.clone(),
                expected_revision,
                element,
            }])
        };
        assert!(apply(&mut c, &scene.id, make(None, d.clone())).is_err());
        c.execute(
            "INSERT INTO whiteboard_images VALUES(?1,?2,32,16,0,x'00')",
            params![scene.id, r.id],
        )
        .unwrap();
        let added = apply(&mut c, &scene.id, make(None, d.clone())).unwrap();
        let old = added.elements[0].revision.clone();
        assert_eq!(added.elements[0].created_by, "Coordinator fixture");
        assert!(description(&added).contains("image 32×16 pixels"));
        d.x = 99.;
        d.w = 400.;
        d.h = 200.;
        let moved = apply(&mut c, &scene.id, make(Some(old.clone()), d.clone())).unwrap();
        assert_eq!(moved.elements[0].drawing.x, 99.);
        assert!(apply(&mut c, &scene.id, make(Some(old), d.clone())).is_err());
        d.image.as_mut().unwrap().width = 33;
        assert!(
            apply(
                &mut c,
                &scene.id,
                make(Some(moved.elements[0].revision.clone()), d)
            )
            .is_err()
        );
        let mut remove = batch(vec![]);
        remove.deletes = vec![Removal {
            id: id.clone(),
            revision: moved.elements[0].revision.clone(),
        }];
        let deleted = apply(&mut c, &scene.id, remove).unwrap();
        assert!(deleted.elements.is_empty());
        crate::whiteboard_images::gc(&c).unwrap();
        crate::whiteboard_images::require(&c, &scene.id, &r).unwrap();
    }
    #[test]
    fn graph_styles_are_atomic_and_idempotent() {
        let mut c = Connection::open_in_memory().unwrap();
        let scene = fixture(&c);
        let id = || uuid::Uuid::new_v4().to_string();
        let (a, b) = (id(), id());
        let mut body = json!({"actor":"fixture","operation_id":id(),"nodes":[{"id":a,"label":"A","color":"red","fill":"soft"},{"id":b,"label":"B"}],"edges":[{"id":id(),"from":a,"to":b,"color":"blue","fill":"soft"}],"regions":[{"id":id(),"label":"Group","kind":"frame","members":[a],"color":"green","fill":"none"}]});
        let plan = |body: &Value| {
            graph_plan(
                serde_json::from_value(body.clone()).unwrap(),
                100.,
                body.to_string(),
            )
            .unwrap()
        };
        let mut bad = body.clone();
        bad["edges"][0]["color"] = json!("#000");
        assert!(apply(&mut c, &scene.id, plan(&bad)).is_err());
        bad = body.clone();
        bad["regions"][0]["fill"] = json!("gradient");
        assert!(apply(&mut c, &scene.id, plan(&bad)).is_err());
        assert_eq!(load(&c, &scene.id).unwrap().revision, scene.revision);
        let result = apply(&mut c, &scene.id, plan(&body)).unwrap();
        assert_eq!(result.revision, scene.revision + 1);
        let styles: Vec<_> = result
            .elements
            .iter()
            .map(|e| (e.drawing.color.as_str(), e.drawing.fill.as_deref()))
            .collect();
        assert_eq!(
            styles,
            [
                ("green", Some("none")),
                ("red", Some("soft")),
                ("magenta", None),
                ("blue", Some("soft"))
            ]
        );
        assert_eq!(
            apply(&mut c, &scene.id, plan(&body)).unwrap().revision,
            result.revision
        );
        body["nodes"][0]["color"] = json!("blue");
        assert!(apply(&mut c, &scene.id, plan(&body)).is_err());
    }
    #[test]
    fn named_colors_and_optional_shape_fills_are_validated_and_described() {
        let mut d = drawing("Fixture");
        for color in [
            "ink", "accent", "blue", "magenta", "yellow", "red", "orange", "green", "teal",
            "purple", "gray",
        ] {
            d.color = color.into();
            for fill in [None, Some("soft".into()), Some("none".into())] {
                d.fill = fill;
                assert!(valid(&d));
            }
        }
        d.color = "#ff0000".into();
        assert!(!valid(&d));
        d.color = "red".into();
        for fill in ["red", "#ff0000", "url(https://example.org)", "solid"] {
            d.fill = Some(fill.into());
            assert!(!valid(&d));
        }
        d.fill = Some("soft".into());
        for kind in ["freehand", "text"] {
            d.kind = kind.into();
            assert!(!valid(&d));
        }
        d.kind = "sticky".into();
        d.fill = None;
        assert!(valid(&d));
        assert!(serde_json::to_value(&d).unwrap().get("fill").is_none());
        let mut c = Connection::open_in_memory().unwrap();
        let scene = fixture(&c);
        d.fill = Some("soft".into());
        let scene = apply(
            &mut c,
            &scene.id,
            batch(vec![Upsert {
                id: rev(),
                expected_revision: None,
                element: d,
            }]),
        )
        .unwrap();
        assert!(description(&scene).contains("color red; fill soft"));
    }
    fn drawing(text: &str) -> Drawing {
        Drawing {
            image: None,
            fill: None,
            line_style: None,
            line_weight: None,
            corner_radius: None,
            arrowheads: None,
            parallel: None,
            text_size: None,
            bold: None,
            members: None,
            routing: None,
            from_port: None,
            to_port: None,
            locked: None,
            layer: None,
            kind: "rectangle".into(),
            x: 0.,
            y: 0.,
            w: 200.,
            h: 100.,
            text: text.into(),
            color: "ink".into(),
            clean: false,
            seed: 7,
            from: None,
            to: None,
            points: None,
        }
    }
    fn batch(upserts: Vec<Upsert>) -> Operations {
        Operations {
            request_digest: None,
            operation_id: rev(),
            actor: "Coordinator fixture".into(),
            upserts,
            deletes: vec![],
            dependencies: BTreeMap::new(),
        }
    }
    fn add(text: &str) -> Upsert {
        Upsert {
            id: rev(),
            expected_revision: None,
            element: drawing(text),
        }
    }
    #[test]
    fn revision_diff_keeps_deleting_actor_and_previous_author_distinct() {
        let mut c = Connection::open_in_memory().unwrap();
        let s = fixture(&c);
        let mut op = batch(vec![add("Original")]);
        op.actor = "Human".into();
        let first = apply(&mut c, &s.id, op).unwrap();
        let e = &first.elements[0];
        let mut changed = e.drawing.clone();
        changed.bold = Some(true);
        let mut op = batch(vec![Upsert {
            id: e.id.clone(),
            expected_revision: Some(e.revision.clone()),
            element: changed,
        }]);
        op.actor = "Coordinator".into();
        let next = apply(&mut c, &s.id, op).unwrap();
        let mut op = batch(vec![]);
        op.actor = "Human".into();
        op.deletes.push(Removal {
            id: e.id.clone(),
            revision: next.elements[0].revision.clone(),
        });
        apply(&mut c, &s.id, op).unwrap();
        let result = revisions_diff(
            &c,
            &s.id,
            Since {
                since: 1,
                through: None,
            },
        )
        .unwrap();
        assert_eq!(result["revisions"][0]["changes"][0]["kind"], "added");
        assert_eq!(result["revisions"][1]["changes"][0]["kind"], "changed");
        assert_eq!(result["revisions"][2]["actor"], "Human");
        assert_eq!(
            result["revisions"][2]["changes"][0]["author"],
            "Coordinator"
        );
        assert_eq!(result["revisions"][2]["changes"][0]["kind"], "deleted");
        c.execute(
            "DELETE FROM whiteboard_history WHERE board=? AND revision=2",
            [&s.id],
        )
        .unwrap();
        assert_eq!(
            revisions_diff(
                &c,
                &s.id,
                Since {
                    since: 1,
                    through: None
                }
            )
            .unwrap_err()
            .0,
            StatusCode::GONE
        );
    }
    #[test]
    fn a_locked_frame_requires_a_separate_unlock_before_member_edits() {
        let mut c = Connection::open_in_memory().unwrap();
        let board = fixture(&c);
        let member = add("Member");
        let mut frame = add("Frame");
        frame.element.kind = "frame".into();
        frame.element.members = Some(vec![member.id.clone()]);
        frame.element.locked = Some(true);
        let saved = apply(&mut c, &board.id, batch(vec![member, frame])).unwrap();
        let edit = |e: &Element| Upsert {
            id: e.id.clone(),
            expected_revision: Some(e.revision.clone()),
            element: e.drawing.clone(),
        };
        let mut unlocked = edit(&saved.elements[1]);
        unlocked.element.locked = Some(false);
        let mut moved = edit(&saved.elements[0]);
        moved.element.x += 20.;
        let combined = batch(vec![unlocked.clone(), moved.clone()]);
        let err = apply(&mut c, &board.id, combined).unwrap_err();
        assert_eq!(err.0, StatusCode::LOCKED);
        assert!(err.1.contains(&saved.elements[1].id));
        assert_eq!(load(&c, &board.id).unwrap().revision, saved.revision);
        apply(&mut c, &board.id, batch(vec![unlocked])).unwrap();
        let edited = apply(&mut c, &board.id, batch(vec![moved])).unwrap();
        assert_eq!(
            edited.elements[0].drawing.x,
            saved.elements[0].drawing.x + 20.
        );
    }
    #[test]
    fn canvas_container_membership_is_revision_guarded() {
        let mut c = Connection::open_in_memory().unwrap();
        let s = fixture(&c);
        let first = apply(&mut c, &s.id, batch(vec![add("Member")])).unwrap();
        let member = &first.elements[0];
        let mut container = add("Container");
        container.element.kind = "frame".into();
        container.element.members = Some(vec![member.id.clone()]);
        let mut op = batch(vec![container.clone()]);
        assert!(apply(&mut c, &s.id, op).is_err());
        op = batch(vec![container]);
        op.dependencies
            .insert(member.id.clone(), member.revision.clone());
        let saved = apply(&mut c, &s.id, op).unwrap();
        assert_eq!(saved.elements.len(), 2);
        let mut op = batch(vec![]);
        op.deletes.push(Removal {
            id: member.id.clone(),
            revision: member.revision.clone(),
        });
        op.dependencies.insert(
            saved.elements[1].id.clone(),
            saved.elements[1].revision.clone(),
        );
        assert!(apply(&mut c, &s.id, op).is_err());
        assert_eq!(load(&c, &s.id).unwrap().revision, saved.revision);
    }
    #[test]
    fn independent_element_edits_merge_and_stale_writes_preserve_current() {
        let mut c = Connection::open_in_memory().unwrap();
        let s = fixture(&c);
        let a = add("A");
        let b = add("B");
        let first = apply(&mut c, &s.id, batch(vec![a, b])).unwrap();
        let a = &first.elements[0];
        let b = &first.elements[1];
        let mut changed = a.drawing.clone();
        changed.text = "Human A".into();
        let next = apply(
            &mut c,
            &s.id,
            batch(vec![Upsert {
                id: a.id.clone(),
                expected_revision: Some(a.revision.clone()),
                element: changed.clone(),
            }]),
        )
        .unwrap();
        let mut second = b.drawing.clone();
        second.text = "Agent B".into();
        let merged = apply(
            &mut c,
            &s.id,
            batch(vec![Upsert {
                id: b.id.clone(),
                expected_revision: Some(b.revision.clone()),
                element: second,
            }]),
        )
        .unwrap();
        assert_eq!(merged.elements[0].drawing.text, "Human A");
        assert_eq!(merged.elements[1].drawing.text, "Agent B");
        assert_eq!(merged.elements[0].created_by, "Coordinator fixture");
        assert_eq!(
            apply(
                &mut c,
                &s.id,
                batch(vec![Upsert {
                    id: a.id.clone(),
                    expected_revision: Some(a.revision.clone()),
                    element: changed
                }])
            )
            .unwrap_err()
            .0,
            StatusCode::CONFLICT
        );
        assert_eq!(load(&c, &s.id).unwrap().revision, next.revision + 1);
    }
    #[test]
    fn operation_uuid_is_idempotent_and_cannot_change_payload() {
        let mut c = Connection::open_in_memory().unwrap();
        let s = fixture(&c);
        let operation = batch(vec![add("A")]);
        let saved = apply(&mut c, &s.id, operation.clone()).unwrap();
        assert_eq!(
            apply(&mut c, &s.id, operation.clone()).unwrap().revision,
            saved.revision
        );
        let mut changed = operation.clone();
        changed.actor = "Other actor".into();
        assert_eq!(
            apply(&mut c, &s.id, changed).unwrap_err().0,
            StatusCode::CONFLICT
        );
        let after = apply(&mut c, &s.id, batch(vec![add("B")])).unwrap();
        assert_eq!(
            apply(&mut c, &s.id, operation).unwrap().revision,
            after.revision
        );
        assert_eq!(load(&c, &s.id).unwrap().elements.len(), 2);
    }
    #[test]
    fn bindings_require_checked_dependencies_and_deletions_are_atomic() {
        let mut c = Connection::open_in_memory().unwrap();
        let s = fixture(&c);
        let a = add("A");
        let b = add("B");
        let mut arrow = add("");
        arrow.element.kind = "arrow".into();
        arrow.element.from = Some(a.id.clone());
        arrow.element.to = Some(b.id.clone());
        let scene = apply(&mut c, &s.id, batch(vec![a, b, arrow])).unwrap();
        let a = &scene.elements[0];
        let mut changed = a.drawing.clone();
        changed.x = 90.;
        let op = batch(vec![Upsert {
            id: a.id.clone(),
            expected_revision: Some(a.revision.clone()),
            element: changed,
        }]);
        assert_eq!(
            apply(&mut c, &s.id, op.clone()).unwrap_err().0,
            StatusCode::CONFLICT
        );
        let mut checked = op;
        checked.dependencies = scene
            .elements
            .iter()
            .map(|e| (e.id.clone(), e.revision.clone()))
            .collect();
        let moved = apply(&mut c, &s.id, checked).unwrap();
        assert_eq!(moved.elements[0].drawing.x, 90.);
        let mut delete = batch(vec![]);
        delete.deletes = vec![Removal {
            id: a.id.clone(),
            revision: moved.elements[0].revision.clone(),
        }];
        delete.dependencies = moved
            .elements
            .iter()
            .map(|e| (e.id.clone(), e.revision.clone()))
            .collect();
        assert_eq!(
            apply(&mut c, &s.id, delete.clone()).unwrap_err().0,
            StatusCode::CONFLICT
        );
        assert_eq!(load(&c, &s.id).unwrap().elements.len(), 3);
        let edge = &moved.elements[2];
        let mut unbound = edge.drawing.clone();
        unbound.from = None;
        delete.upserts.push(Upsert {
            id: edge.id.clone(),
            expected_revision: Some(edge.revision.clone()),
            element: unbound,
        });
        assert_eq!(apply(&mut c, &s.id, delete).unwrap().elements.len(), 2);
    }
    #[test]
    fn invalid_geometry_and_partial_batches_never_write() {
        let mut c = Connection::open_in_memory().unwrap();
        let s = fixture(&c);
        for mutate in 0..4 {
            let mut bad = add("bad");
            match mutate {
                0 => bad.element.w = -1.,
                1 => bad.element.x = f64::INFINITY,
                2 => bad.element.from = Some(rev()),
                _ => bad.element.text = "x".repeat(4801),
            }
            let op = batch(vec![add("valid"), bad]);
            assert!(apply(&mut c, &s.id, op).is_err());
            assert!(load(&c, &s.id).unwrap().elements.is_empty());
        }
    }
    #[test]
    fn scene_and_compact_operation_receipts_survive_reopening() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("whiteboard.sqlite3");
        let mut c = Connection::open(&path).unwrap();
        let s = fixture(&c);
        let op = batch(vec![add("Durable")]);
        let saved = apply(&mut c, &s.id, op.clone()).unwrap();
        drop(c);
        let mut reopened = Connection::open(path).unwrap();
        init(&reopened).unwrap();
        assert_eq!(
            load(&reopened, &s.id).unwrap().elements[0].drawing.text,
            "Durable"
        );
        assert_eq!(
            apply(&mut reopened, &s.id, op).unwrap().revision,
            saved.revision
        );
        let receipt: String = reopened
            .query_row("SELECT result FROM whiteboard_operations", [], |r| r.get(0))
            .unwrap();
        assert!(receipt.len() < 200);
        assert!(!receipt.contains("Durable"));
    }
    #[test]
    fn deletion_retains_identity_and_checked_undo_restores_creator() {
        let mut c = Connection::open_in_memory().unwrap();
        let s = fixture(&c);
        let first = apply(&mut c, &s.id, batch(vec![add("A")])).unwrap();
        let element = &first.elements[0];
        let mut remove = batch(vec![]);
        remove.deletes.push(Removal {
            id: element.id.clone(),
            revision: element.revision.clone(),
        });
        apply(&mut c, &s.id, remove).unwrap();
        let mut recreate = batch(vec![Upsert {
            id: element.id.clone(),
            expected_revision: None,
            element: element.drawing.clone(),
        }]);
        assert_eq!(
            apply(&mut c, &s.id, recreate.clone()).unwrap_err().0,
            StatusCode::CONFLICT
        );
        recreate.upserts[0].expected_revision = Some(element.revision.clone());
        recreate.actor = "Human undo".into();
        let restored = apply(&mut c, &s.id, recreate).unwrap();
        assert_eq!(restored.elements[0].created_by, "Coordinator fixture");
        assert_eq!(restored.elements[0].author, "Human undo");
        assert_ne!(restored.elements[0].revision, element.revision);
    }
}
