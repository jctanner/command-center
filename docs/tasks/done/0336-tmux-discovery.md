# 0336 Automatic tmux socket inventory
CC-dev Dec 29. Discover user-owned servers for unpinned hosts. Preserve socket targeting in terminal and agent operations. Verify collisions and explicit pins.

Completed in the checkout. Blank socket enables bounded background discovery and explicit paths remain pinned. Runtime socket endpoints share the parent transport control path, project pins and mutation lock. A server replacement rotates the connection revision. See [API behavior](../../api.md#automatic-tmux-discovery). Browser preferences apply to new tmux sessions. No persistent config edits required.

Validation on p15, Dec 29

- `cargo fmt --all --check`, `cargo test --offline --lib machines::tests` (6 passed), `cargo build --offline`, `cargo clippy --offline --all-targets`, OpenAPI JSON parse and `git diff --check` passed.
- In web, `npm run build -- --outDir ../target/web-336` passed with existing large-chunk warning. Playwright with CC_WEB_DIR=../target/web-336 passed automatic sockets (two %0 fake agents, input isolation, symlink, settings and removal), tabbed terminal input and empty machine creation. Live machine editing passed on rerun after narrowing the existing ambiguous machine/bridge status selector.
- Disposable loopback SSH server with private test keys and TMUX_TMPDIR confirmed named socket discovery and correct session inventory. Separate temporary backend confirmed this actual p15 work server's Codex pane as live through GET queue. No production restart or input to a live agent.

Limits: up to 32 named socket candidates per directory. Named discovery needs Python 3 and tmux -N. Explicit paths remain available for custom locations. Browser and SSH checks ran against disposable backends, not a deployment.

Operator subsequently ran REDEPLOY.sh and confirmed messaging through the CC frontend.
