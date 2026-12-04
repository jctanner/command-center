# Task 0206 · Schedule run overview

Claimed by CC-dev on 2026-12-03. Improve cadence, latest run, responsive history and exact-agent handoff. Keep verified task completion and result previews for a later slice.

The schedule list now returns one indexed latest receipt and a readable cadence per schedule. Responsive rows separate timing, latest receipt, and actions from machine/project details. Run history is a dialog with a full-height phone layout. The Open agent action checks the saved endpoint, launch and pane plus the current process identity, then uses the existing guarded Agents handoff. Pause is an exact-revision action that leaves the endpoint and existing agents alone.

Verified frontend typecheck/build, Rust formatting and strict Clippy, all 116 Rust library tests, and five Playwright schedule tests with a disposable backend and isolated tmux socket. The browser regression covers mobile history, latest receipt, pause, refusal of a mismatched pane and successful agent handoff without terminal attach. No commit or deploy. Verified task outcomes and result excerpts are a separate follow-up.
