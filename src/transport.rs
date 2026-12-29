use crate::config::Host;
use anyhow::{Context, Result, bail, ensure};
use portable_pty::CommandBuilder;
use std::{io::Write, path::PathBuf, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Command,
};

#[derive(Clone)]
pub struct Transport {
    pub host: Host,
    pub control_path: PathBuf,
}
fn quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}
impl Transport {
    fn jump_config(&self) -> Result<PathBuf> {
        let path = self.control_path.with_extension("ssh-config");
        if path.exists() {
            return Ok(path);
        }
        let home =
            PathBuf::from(std::env::var_os("HOME").context("SSH home directory unavailable")?);
        let includes = if let Some(config) = &self.host.ssh_config {
            let config = if let Some(tail) = config.strip_prefix("~/") {
                home.join(tail)
            } else {
                PathBuf::from(config)
            };
            vec![if config.is_absolute() {
                config
            } else {
                std::env::current_dir()?.join(config)
            }]
        } else {
            vec![
                home.join(".ssh/config"),
                PathBuf::from("/etc/ssh/ssh_config"),
            ]
        };
        let mut text =
            "Host *\n  BatchMode yes\n  StrictHostKeyChecking yes\n  ConnectTimeout 8\n".to_owned();
        for include in includes {
            let value = include
                .to_str()
                .context("SSH configuration path is not UTF-8")?;
            ensure!(
                !value.chars().any(char::is_control),
                "Invalid SSH configuration path"
            );
            text.push_str(&format!(
                "  Include \"{}\"\n",
                value.replace('\\', "\\\\").replace('"', "\\\"")
            ));
        }
        let mut temporary = tempfile::NamedTempFile::new_in(
            path.parent().context("SSH runtime directory unavailable")?,
        )?;
        temporary.write_all(text.as_bytes())?;
        if let Err(error) = temporary.persist_noclobber(&path)
            && error.error.kind() != std::io::ErrorKind::AlreadyExists
        {
            return Err(error.error.into());
        }
        Ok(path)
    }
    fn command_invocation(
        &self,
        program: &str,
        args: Vec<String>,
        terminal: bool,
    ) -> Result<(String, Vec<String>)> {
        let Some(host) = &self.host.ssh else {
            return Ok((program.into(), args));
        };
        let mut ssh: Vec<String> = [
            "-o",
            "BatchMode=yes",
            "-o",
            "StrictHostKeyChecking=yes",
            "-o",
            "ConnectTimeout=8",
            "-o",
            "ServerAliveInterval=15",
            "-o",
            "ServerAliveCountMax=2",
            "-o",
            "ControlMaster=auto",
            "-o",
            "ControlPersist=60",
            "-o",
        ]
        .into_iter()
        .map(str::to_owned)
        .collect();
        ssh.push(format!("ControlPath={}", self.control_path.display()));
        if let Some(jump) = &self.host.ssh_jump {
            // -J's subprocess inherits -F, but not the destination's CLI -o
            // flags. Apply noninteractive, strict verification to both hops.
            ssh.extend([
                "-F".into(),
                self.jump_config()?.to_string_lossy().into_owned(),
                "-J".into(),
                jump.clone(),
            ]);
        } else if let Some(path) = &self.host.ssh_config {
            ssh.extend(["-F".into(), path.clone()]);
        }
        if terminal {
            ssh.push("-tt".into());
        }
        ssh.extend([
            "--".into(),
            host.clone(),
            format!(
                "{program} {}",
                args.iter().map(|s| quote(s)).collect::<Vec<_>>().join(" ")
            ),
        ]);
        Ok(("ssh".into(), ssh))
    }
    fn invocation(&self, args: &[&str], terminal: bool) -> Result<(String, Vec<String>)> {
        let mut tmux = vec!["-u".into()];
        if let Some(socket) = &self.host.socket {
            tmux.extend(["-S".into(), socket.clone()]);
        }
        tmux.extend(args.iter().map(|s| (*s).into()));
        self.command_invocation("tmux", tmux, terminal)
    }
    pub async fn run(&self, args: &[&str]) -> Result<String> {
        let (program, argv) = self.invocation(args, false)?;
        let output = tokio::time::timeout(
            Duration::from_secs(12),
            Command::new(&program)
                .args(argv)
                .env_remove("TMUX")
                .env_remove("TMUX_PANE")
                .stdin(Stdio::null())
                .kill_on_drop(true)
                .output(),
        )
        .await
        .context("host command timed out")?
        .with_context(|| format!("running {program}"))?;
        if !output.status.success() {
            bail!("{}", String::from_utf8_lossy(&output.stderr).trim());
        }
        String::from_utf8(output.stdout).context("host returned invalid UTF-8")
    }
    pub(crate) async fn directory_accessible(&self, path: &str) -> Result<bool> {
        // The fixed script consumes a positional argument, never interpolated
        // shell syntax, and works on tmux-only hosts without a Python helper.
        let (program, args) = self.command_invocation(
            "sh",
            vec![
                "-c".into(),
                "test -d \"$1\" && test -x \"$1\"".into(),
                "cc-directory".into(),
                path.into(),
            ],
            false,
        )?;
        let output = tokio::time::timeout(
            Duration::from_secs(12),
            Command::new(program)
                .args(args)
                .env_remove("TMUX")
                .env_remove("TMUX_PANE")
                .stdin(Stdio::null())
                .kill_on_drop(true)
                .output(),
        )
        .await
        .context("directory check timed out")??;
        Ok(output.status.success())
    }
    // No daemon is installed. The SSH helper takes bounded JSON on stdin;
    // filenames/content never become remote shell syntax or command arguments.
    pub(crate) fn transfer_process(&self) -> Result<tokio::process::Child> {
        let (program, mut args) = self.command_invocation(
            "python3",
            vec![
                "-I".into(),
                "-c".into(),
                include_str!("transfer_remote.py").into(),
            ],
            false,
        )?;
        if self.host.ssh.is_some() {
            args.insert(0, "-oForwardAgent=no".into());
            args.insert(0, "-T".into());
        }
        Ok(Command::new(program)
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()?)
    }
    pub(crate) async fn download_process(
        &self,
        request: serde_json::Value,
    ) -> Result<tokio::process::Child> {
        let (program, args) = self.command_invocation(
            "python3",
            vec!["-c".into(), include_str!("file_download_remote.py").into()],
            false,
        )?;
        let mut child = Command::new(program)
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .context("starting file download transport")?;
        let mut body = serde_json::to_vec(&request)?;
        ensure!(body.len() < 32768, "download request exceeds limit");
        body.push(b'\n');
        let mut input = child.stdin.take().context("download stdin unavailable")?;
        tokio::time::timeout(Duration::from_secs(15), input.write_all(&body))
            .await
            .context("download connection timed out")??;
        drop(input);
        Ok(child)
    }
    pub(crate) async fn file_request(
        &self,
        request: serde_json::Value,
    ) -> Result<serde_json::Value> {
        self.helper_request(include_str!("filesystem_remote.py"), request)
            .await
    }
    pub(crate) async fn pi_bridge_request(
        &self,
        request: serde_json::Value,
    ) -> Result<serde_json::Value> {
        self.helper_request(include_str!("pi_bridge_remote.py"), request)
            .await
    }
    pub(crate) async fn agent_request(
        &self,
        mut request: serde_json::Value,
    ) -> Result<serde_json::Value> {
        request["socket"] = serde_json::json!(self.host.socket);
        request.as_object_mut().unwrap().remove("_token_code");
        if request["_collect_token_metrics"] == true {
            request["_token_code"] = serde_json::json!(include_str!("token_metrics_remote.py"));
        }
        if request["action"] == "question_answer" {
            request["_question_code"] = serde_json::json!(include_str!("agent_questions.py"));
        }
        self.helper_request(
            concat!(
                include_str!("wake_preview.py"),
                "\n",
                include_str!("agent_remote.py")
            ),
            request,
        )
        .await
    }
    pub(crate) async fn attachment_request(
        &self,
        mut request: serde_json::Value,
    ) -> Result<serde_json::Value> {
        request["socket"] = serde_json::json!(self.host.socket);
        request["_agent_code"] = serde_json::json!(include_str!("agent_remote.py"));
        request["_attachment_code"] = serde_json::json!(include_str!("attachment_remote.py"));
        self.helper_request(include_str!("attachment_bootstrap.py"), request)
            .await
    }
    pub(crate) async fn slack_request(
        &self,
        project: &str,
        request: serde_json::Value,
    ) -> Result<serde_json::Value> {
        self.helper_request(include_str!("slack_bootstrap.py"), serde_json::json!({"project":project,"code":include_str!("slack_remote.py"),"request":request})).await
    }
    pub(crate) async fn email_request(
        &self,
        project: &str,
        request: serde_json::Value,
    ) -> Result<serde_json::Value> {
        self.helper_request(include_str!("email_bootstrap.py"), serde_json::json!({"project":project,"code":include_str!("email_remote.py"),"request":request})).await
    }
    pub(crate) async fn jira_request(
        &self,
        project: &str,
        request: serde_json::Value,
    ) -> Result<serde_json::Value> {
        self.helper_request(include_str!("jira_bootstrap.py"),serde_json::json!({"project":project,"code":include_str!("jira_remote.py"),"request":request})).await
    }
    pub(crate) async fn mode_request(
        &self,
        mut request: serde_json::Value,
    ) -> Result<serde_json::Value> {
        request["socket"] = serde_json::json!(self.host.socket);
        request["_agent_code"] = serde_json::json!(include_str!("agent_remote.py"));
        request["_acp_code"] = serde_json::json!(include_str!("acp_remote.py"));
        request["_container_code"] = serde_json::json!(include_str!("acp_container.py"));
        request["_install_code"] = serde_json::json!(include_str!("acp_install.py"));
        if matches!(request["action"].as_str(), Some("start" | "prepare")) {
            request["_broker_code"] = serde_json::json!(include_str!("acp_broker.py"));
        }
        self.helper_request(include_str!("agent_mode_remote.py"), request)
            .await
    }
    pub(crate) async fn acp_request(
        &self,
        mut request: serde_json::Value,
    ) -> Result<serde_json::Value> {
        request["socket"] = serde_json::json!(self.host.socket);
        request["_container_code"] = serde_json::json!(include_str!("acp_container.py"));
        if request["action"] == "launch" {
            request["_broker_code"] = serde_json::json!(include_str!("acp_broker.py"));
        }
        self.helper_request(
            concat!(
                include_str!("wake_preview.py"),
                "\n",
                include_str!("acp_remote.py")
            ),
            request,
        )
        .await
    }
    pub(crate) async fn acp_stream(
        &self,
        mut request: serde_json::Value,
    ) -> Result<tokio::process::Child> {
        request["socket"] = serde_json::json!(self.host.socket);
        let (program, args) = self.command_invocation(
            "python3",
            vec!["-c".into(), Self::HELPER_BOOTSTRAP.into()],
            false,
        )?;
        let mut child = Command::new(program)
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()?;
        let mut input = child.stdin.take().unwrap();
        let body = serde_json::to_vec(
            &serde_json::json!({"source":include_str!("acp_remote.py"),"request":request}),
        )?;
        input.write_all(&body).await?;
        drop(input);
        Ok(child)
    }
    // Trusted source and bounded request travel over stdin, not the remote
    // shell command (Linux limits a single argv string to about 128 KiB).
    // Restore payload stdin for existing helpers; never load source from clients.
    const HELPER_BOOTSTRAP: &'static str = "import io,json,sys\nraw=sys.stdin.buffer.read(16*1024*1024+1)\nif len(raw)>16*1024*1024: raise ValueError('helper envelope too large')\nwire=json.loads(raw)\nsys.stdin=io.TextIOWrapper(io.BytesIO(json.dumps(wire['request'],ensure_ascii=False).encode('utf-8')),encoding='utf-8')\nexec(compile(wire['source'],'<command-center-helper>','exec'),{'__name__':'__main__'})";
    pub(crate) async fn capacity_request(&self) -> anyhow::Result<serde_json::Value> {
        self.helper_request(include_str!("capacity_remote.py"), serde_json::json!({}))
            .await
    }
    pub(crate) async fn tmux_sockets(&self) -> Result<Vec<crate::machines::Socket>> {
        let result = self
            .helper_request(include_str!("tmux_sockets.py"), serde_json::json!({}))
            .await?;
        Ok(serde_json::from_value(result)?)
    }
    async fn helper_request(
        &self,
        script: &str,
        request: serde_json::Value,
    ) -> Result<serde_json::Value> {
        let (program, args) = self.command_invocation(
            "python3",
            vec!["-c".into(), Self::HELPER_BOOTSTRAP.into()],
            false,
        )?;
        tokio::time::timeout(Duration::from_secs(20), async {
            let mut child = Command::new(program)
                .args(args)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .kill_on_drop(true)
                .spawn()
                .context("starting host helper (requires Python 3)")?;
            let mut input = child.stdin.take().unwrap();
            let body = serde_json::to_vec(&serde_json::json!({"source":script,"request":request}))?;
            ensure!(
                body.len() <= 16 * 1024 * 1024,
                "host helper envelope exceeds limit"
            );
            let write = async move {
                input.write_all(&body).await?;
                drop(input);
                Ok::<_, std::io::Error>(())
            };
            let mut stdout = child.stdout.take().unwrap().take(8 * 1024 * 1024 + 1);
            let mut stderr = child.stderr.take().unwrap().take(8193);
            let mut output = Vec::new();
            let mut error = Vec::new();
            let (_, _, _, status) = tokio::try_join!(
                write,
                stdout.read_to_end(&mut output),
                stderr.read_to_end(&mut error),
                child.wait()
            )?;
            ensure!(
                output.len() <= 8 * 1024 * 1024,
                "host helper response exceeded limit"
            );
            if !status.success() {
                bail!(
                    "Host helper failed: {}",
                    String::from_utf8_lossy(&error).trim()
                );
            }
            serde_json::from_slice(&output).context("invalid host helper response")
        })
        .await
        .context("host helper operation timed out")?
    }
    pub fn terminal_command(&self, viewer: &str) -> Result<CommandBuilder> {
        let (program, args) = self.invocation(
            &[
                "attach-session",
                "-t",
                viewer,
                ";",
                "set-option",
                "-t",
                viewer,
                "destroy-unattached",
                "on",
            ],
            true,
        )?;
        let mut command = CommandBuilder::new(program);
        command.args(args);
        command.env("TERM", "xterm-256color");
        command.env_remove("TMUX");
        command.env_remove("TMUX_PANE");
        Ok(command)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn remote_arguments_are_always_quoted() {
        let t = Transport {
            host: Host {
                id: "x".into(),
                name: "x".into(),
                ssh: Some("devbox".into()),
                ssh_config: None,
                ssh_jump: None,
                projects: vec![],
                socket: Some("/tmp/user's socket;touch bad".into()),
            },
            control_path: "/tmp/control".into(),
        };
        let (program, args) = t
            .invocation(&["display-message", "-p", "#{session_id}"], false)
            .unwrap();
        assert_eq!(program, "ssh");
        assert_eq!(
            args.last().unwrap(),
            "tmux '-u' '-S' '/tmp/user'\\''s socket;touch bad' 'display-message' '-p' '#{session_id}'"
        );
        assert!(args.contains(&"StrictHostKeyChecking=yes".into()));
    }
    #[tokio::test]
    async fn large_trusted_source_and_literal_payload_use_stdin_not_argv() {
        let dir = tempfile::tempdir().unwrap();
        let t = Transport {
            host: Host {
                id: "fixture".into(),
                name: "Fixture".into(),
                ssh: None,
                socket: None,
                ssh_config: None,
                ssh_jump: None,
                projects: vec![],
            },
            control_path: dir.path().join("control"),
        };
        let source = format!(
            "# {}\nimport json,sys\nv=json.load(sys.stdin)\nprint(json.dumps({{'ok':v}}))",
            "large helper with quotes '\" ".repeat(12000)
        );
        let payload = serde_json::json!({"text":"literal ' \" $() `backticks` \n café", "number":123, "source":"untrusted payload stays data"});
        let result = t.helper_request(&source, payload.clone()).await.unwrap();
        assert_eq!(result["ok"], payload);
        let remote = Transport {
            host: Host {
                ssh: Some("fixture".into()),
                ..t.host.clone()
            },
            control_path: dir.path().join("remote"),
        };
        let (_, args) = remote
            .command_invocation(
                "python3",
                vec!["-c".into(), Transport::HELPER_BOOTSTRAP.into()],
                false,
            )
            .unwrap();
        assert!(args.last().unwrap().len() < 2048);
        assert!(!args.last().unwrap().contains("large helper with quotes"));
    }
}
