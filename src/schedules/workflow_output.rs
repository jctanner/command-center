//! Human-only replay output. The only serializable form contains complete,
//! scrubbed lines. A stream split must never expose half a credential.
use serde::Serialize;
use uuid::Uuid;

const CAP: usize = 32 * 1024;
const LINE: usize = 4096;
const COUNT: usize = 400;

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Stream {
    Stdout,
    Stderr,
}

#[derive(Serialize)]
struct Line {
    stream: Stream,
    text: String,
}

#[derive(Serialize)]
pub struct WorkflowOutput {
    id: Uuid,
    lines: Vec<Line>,
    sealed: bool,
    truncated: bool,
    #[serde(skip)]
    bytes: usize,
    #[serde(skip)]
    fragments: [Vec<u8>; 2],
    #[serde(skip)]
    private_key: [bool; 2],
}

impl WorkflowOutput {
    pub fn new(id: Uuid) -> Self {
        Self {
            id,
            lines: vec![],
            sealed: false,
            truncated: false,
            bytes: 0,
            fragments: Default::default(),
            private_key: [false; 2],
        }
    }
    pub fn push(&mut self, stream: Stream, data: &[u8]) {
        let i = stream as usize;
        for &b in data {
            if self.sealed || self.truncated {
                return;
            }
            if b == b'\n' {
                self.line(stream);
            } else if self.fragments[i].len() >= LINE {
                self.truncated = true;
                self.fragments[i].clear();
            } else {
                self.fragments[i].push(b);
            }
        }
    }
    pub fn finish(&mut self) {
        for stream in [Stream::Stdout, Stream::Stderr] {
            if !self.fragments[stream as usize].is_empty() && !self.truncated {
                self.line(stream);
            }
        }
        self.sealed = true;
    }
    fn line(&mut self, stream: Stream) {
        let i = stream as usize;
        let raw = std::mem::take(&mut self.fragments[i]);
        let mut text: String = String::from_utf8_lossy(&raw)
            .chars()
            .filter(|c| {
                !c.is_control() && !matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
            })
            .collect();
        let lower = text.to_ascii_lowercase();
        let key = lower.contains("private key");
        let opaque = lower
            .split(|c: char| !c.is_ascii_alphanumeric() && !"_+/-".contains(c))
            .any(|word| word.len() >= 36);
        if self.private_key[i]
            || key
            || opaque
            || lower.contains("://") && lower.contains('@')
            || [
                "authorization",
                "bearer ",
                "secret",
                "password",
                "passwd",
                "token",
                "api_key",
                "api-key",
                "apikey",
                "api key",
                "cookie",
                "github_pat_",
                "ghp_",
                "gho_",
                "ghu_",
                "ghs_",
                "ghr_",
                "glpat-",
                "sk-",
                "akia",
                "xoxb-",
                "xoxp-",
                "eyj",
            ]
            .iter()
            .any(|k| lower.contains(k))
        {
            text = "[redacted]".into();
        }
        if key {
            self.private_key[i] = !lower.contains("-----end");
        }
        self.bytes += text.len() + 1;
        if self.bytes > CAP || self.lines.len() >= COUNT || text.len() > LINE {
            self.truncated = true;
        } else {
            self.lines.push(Line { stream, text });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scrub_before_snapshot_across_fragments_and_channels() {
        let mut output = WorkflowOutput::new(Uuid::new_v4());
        output.push(Stream::Stdout, b"read\nAuthoriz");
        output.push(Stream::Stderr, b"warning\n");
        assert!(!serde_json::to_string(&output).unwrap().contains("Authoriz"));
        output.push(Stream::Stdout,b"ation: Bearer canary\n-----BEGIN PRIVATE KEY-----\nshort\n-----END PRIVATE KEY-----\n");
        output.push(Stream::Stderr, b"api_key=canary");
        output.finish();
        output.push(Stream::Stderr, b"after\n");
        let json = serde_json::to_string(&output).unwrap();
        assert!(json.contains("warning") && json.contains("read"));
        assert_eq!(json.matches("[redacted]").count(), 5);
        for bad in ["short", "canary", "after"] {
            assert!(!json.contains(bad))
        }
    }
    #[test]
    fn bounds_are_shared_and_long_lines_never_leak_prefixes() {
        for data in [
            vec![b'x'; LINE + 1],
            b"xy\n".repeat(401),
            b"abc "
                .repeat(256)
                .into_iter()
                .chain(*b"\n")
                .collect::<Vec<_>>()
                .repeat(34),
        ] {
            let mut output = WorkflowOutput::new(Uuid::new_v4());
            output.push(Stream::Stderr, &data);
            output.push(Stream::Stdout, b"late\n");
            output.finish();
            assert!(output.truncated);
            assert!(output.lines.len() <= COUNT);
            assert!(output.lines.iter().map(|l| l.text.len() + 1).sum::<usize>() <= CAP);
            assert!(
                !output
                    .lines
                    .iter()
                    .any(|l| l.text.contains("late") || l.text.starts_with("xxx"))
            );
        }
    }
}
