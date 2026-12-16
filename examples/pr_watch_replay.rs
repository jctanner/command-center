//! Offline diagnostic. Read normalized reports in slot order, print receipts.
use std::{fs::File, io::Read};
fn read(path: std::ffi::OsString) -> anyhow::Result<Vec<u8>> {
    let mut buf = vec![];
    File::open(path)?.take(262145).read_to_end(&mut buf)?;
    anyhow::ensure!(buf.len() <= 262144, "Input exceeds 256 KiB");
    Ok(buf)
}
fn main() -> anyhow::Result<()> {
    let mut args = std::env::args_os().skip(1);
    let profile = read(
        args.next()
            .ok_or_else(|| anyhow::anyhow!("Expected profile.json and report files"))?,
    )?;
    let reports = args
        .take(49)
        .map(read)
        .collect::<anyhow::Result<Vec<_>>>()?;
    let receipts =
        command_center::replay_pr_watch(&profile, &reports).map_err(anyhow::Error::msg)?;
    println!("{}", serde_json::to_string_pretty(&receipts)?);
    Ok(())
}
