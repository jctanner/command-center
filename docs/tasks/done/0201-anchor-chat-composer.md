# Task 0201 · Anchor chat while composing

Claimed 2026-12-02. Preserve the history position as the multiline composer resizes, without overriding an intentional scroll-up.

Native and ACP composer resizing preserve the previous bottom or scroll offset. Refreshes while composing follow the bottom only when actually at it, and unchanged drafts are no longer rewritten by the native poll. Build and both focused mobile Playwright fixtures passed. Not deployed.
