# Task 0193 · Agent cycling from chat

Claimed 2026-12-01. Let the explicit cycling chord work inside native and ACP composers without sending or losing drafts. Keep other edit controls and IME protected.

The cycling chord is the only global shortcut permitted in native or ACP chat textareas. A successful switch preserves the draft and focuses the selected card, or the conversation history if the card list is hidden. At an edge the editor keeps focus and its normal selection behavior. Other editors retain their keys. The production web build and both keyboard Playwright cases passed, including cycling from a populated composer and recovering its draft. Not deployed.
