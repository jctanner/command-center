# Task 0192 · Keyboard shortcuts and agent cycling

Claimed 2026-12-01. First CC-88 slice: searchable guide and Ctrl+Shift+Up/Down in the visible agent list. Preserve editors, terminal input, modal focus, and current drafts.

Added a searchable guide from Settings and the question-mark key, plus vertical list cycling without wrapping or focusing the composer. The displayed order is the source of truth. Existing bare-arrow card focus and Alt-arrow pin reordering remain distinct. Focused editors, tmux and open dialogs retain input.

The web build and both focused Playwright cases passed, including draft preservation, filtered-order boundaries, search, settings discovery and Escape focus restoration. The local KDE global shortcut configuration showed only Meta-prefixed overlaps, not the exact bindings. Headed KDE delivery has not been tested. Configurable bindings remain a later CC-88 slice. Not deployed.
