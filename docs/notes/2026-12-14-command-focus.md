# Command focus view · 0222

Parallax uses queue snapshots and highlights up to eight active or waiting agents. Selecting a star opens the corresponding process. The coordinator keeps the existing native or ACP composer, recent messages and full history. Newly observed decisions can open over idle chat. The API and coordinator guidance support optional request, comparison rows and recommendation index. Older briefs remain usable.

Local checks passed with cargo fmt --check, cargo build, cargo clippy --lib -- -D warnings, cargo test --lib (123), python3 tests/test_openapi.py (6), npm --prefix web run build -- --outDir dist-next and git diff --check. CC_WEB_DIR=dist-next npm --prefix web test -- tests/command.spec.ts tests/navigation.spec.ts tests/keyboard-shortcuts.spec.ts tests/needs-you.spec.ts tests/parallax.spec.ts passed 21 checks. Re-ran Command's three tests with star navigation coverage. Inspected desktop and phone Chromium fixtures. The ACP fixture holds its event stream open because EOF correctly disconnects the selected target.

No production changes or agent messages. Release frontend and backend together before using new brief fields. Check live coordinator activity and phone layout after release.
