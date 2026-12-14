# 0219 Command coordinator chat
CC-dev claimed 2026-12-14. Embed existing native/ACP chat, preserve Agents selection and process safety, discuss decisions from Command.

Command now mounts the shared chat with independent queue selection. Remember the first preview or explicit choice by endpoint, pane and process. Never silently retarget a replaced process. One active decision sits in a collapsible panel above the composer. Discuss inserts an editable reference and never replaces a draft. Recording an answer is independent. Updated coordinator skill and reference.

Verified npm --prefix web run build -- --outDir dist-next and CC_WEB_DIR=dist-next npm --prefix web test -- tests/command.spec.ts tests/navigation.spec.ts tests/keyboard-shortcuts.spec.ts tests/needs-you.spec.ts (19 passed). Checked desktop and phone screenshots. The fixture exercised native pi and ACP Claude previews, worker selection/draft restoration, explicit discussion send to the intercepted native endpoint, replacement rejection and phone composer position. No live messages, approvals or deployment.
