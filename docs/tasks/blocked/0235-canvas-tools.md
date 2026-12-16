# 0235 CC-55 Canvas tools and import
Claimed by CC-dev 2026-12-15. Updated the live ticket checklist against shipped work.

Web build and 39 Whiteboard Playwright tests passed. Added selection layout, last-editor dots and safe local imports of Excalidraw primitives and Mermaid flowcharts. See docs/reference/whiteboard-api.md for limitations.

Only the Claude and pi remote attachment checks and their evidence are blocked. After explicit human permission, launch disposable test sessions, send a synthetic PNG with pixel-only detail through guarded attachments, verify each result, record evidence in coordinator messaging and clean up. No disposable agents launched.
2026-12-15 Reopened for both approved synthetic image checks.

2026-12-15 live evidence. Created a single raster-only disposable board with an unlabeled red circle, blue triangle and green square. The 2,299-byte PNG export had a fallback with dimensions but no visual description. The pi native receipt reached verified and seen. The model reported no image support and correctly gave 600×220 from the fallback. Updated the checklist and documentation. Claude on a remote host stopped before association at folder trust for the home directory. No trust action, attachment or second launch. Both isolated sessions were closed through exact instance and single-pane guarded previews, verified absent in inventory. Removed only the disposable board at revision 2. Managed remote artifact cleanup follows normal expiry.

Remaining dependency: human selection of a trusted narrow project on a remote host for a replacement Claude test. Repeat with a new synthetic raster fixture and record the outcome before checking the Claude and documentation items.
