//! Offline sidecar recorder. Accept framed, synthetic Markov stdout/stderr
//! chunks on stdin. Atomically replace one private output file per receipt.
use command_center::workflow_output::{Stream, WorkflowOutput};
use serde::Deserialize;
use std::{
    io::{self, BufRead, Read},
    path::PathBuf,
};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Chunk {
    stream: String,
    text: String,
}

fn main() -> anyhow::Result<()> {
    let mut args = std::env::args_os().skip(1);
    let dir = PathBuf::from(
        args.next()
            .ok_or_else(|| anyhow::anyhow!("Expected private fixture folder"))?,
    );
    let id: Uuid = args
        .next()
        .and_then(|v| v.to_str()?.parse().ok())
        .ok_or_else(|| anyhow::anyhow!("Expected run UUID"))?;
    let path = dir.join(format!("{id}.output.json"));
    let mut out = WorkflowOutput::new(id);
    let save = |out: &WorkflowOutput| -> anyhow::Result<()> {
        let file = tempfile::NamedTempFile::new_in(&dir)?;
        serde_json::to_writer(&file, out)?;
        file.persist(&path)?;
        Ok(())
    };
    let mut input = io::stdin().lock();
    save(&out)?;
    loop {
        let mut frame = Vec::new();
        if input.by_ref().take(65537).read_until(b'\n', &mut frame)? == 0 {
            break;
        }
        anyhow::ensure!(frame.len() <= 65536, "Oversized fixture frame");
        let chunk: Chunk =
            serde_json::from_slice(&frame).map_err(|_| anyhow::anyhow!("Bad fixture chunk"))?;
        let stream = match chunk.stream.as_str() {
            "stdout" => Stream::Stdout,
            "stderr" => Stream::Stderr,
            _ => anyhow::bail!("Unknown output stream"),
        };
        out.push(stream, chunk.text.as_bytes());
        save(&out)?;
    }
    out.finish();
    save(&out)
}
