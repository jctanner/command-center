# Dialogs

Open the dialog gallery in Settings under Appearance, or visit `/ui.html`. The examples use local sample fields. Previewing a palette there leaves the saved theme alone.

## Choosing a layout

- **Compact** (460 px) for one question or a short text prompt. Name the action, such as “Pause schedule”. Focus Cancel for consequential choices.
- **Form** (800 px) for editing a record or a schedule. Put the first essential input first. Move occasional settings into a disclosure. Let the body scroll between the heading and the action bar.
- **Workspace** (1440 px) for large previews or structured editing. On phones use the available screen for the form and workspace. Keep the action bar above the safe area.

Use [the TypeScript helpers](../../web/src/ui/dialog.ts) and [theme tokens](../../web/src/ui/tokens.css). The primary action goes last. Use a verb for irreversible effects. Include concise consequences and identify the target. The header X dismisses the view.

## Integration

Use `editor` for the Memory and Schedule pattern. Supply the populated form, an external submit button and feedback node. Use the returned busy setter during submission. The initial field values determine whether Escape, Cancel or the X asks to discard. For custom state, use `dialogShell` or `panel` and keep the feature's existing draft and busy guards. Give the dialog an accessible name and return focus to its trigger.

For a tool that already has a submit handler, pass its form as the last argument to `panel`. The helper replaces the form contents with a fixed heading, a scrolling body and an action bar. Keep the form controls in the body and the submit button in the bar. Give all other buttons `type="button"`. The X clicks the supplied cancel button. Route Escape through the same dismissal guard on forms with drafts or pending writes.

Use a compact inset for short questions and keyboard help. Check long lists at both scroll limits and make sure a partial refresh failure identifies the unavailable source. Keep inline settings and specialized review screens in their own layouts.

Await `confirmAction`, `ask` or `notify`. Cancellation returns false or null. An empty accepted string is distinct from cancellation. Polling continues while the question is open. Capture the original target and revision, recheck them after the wait, and preserve server-side grants and receipts.

Run the [Playwright checks](../../web/tests/dialog-system.spec.ts) with a built CC frontend and backend. Check both touch orientations, focus restoration, scrolling, draft discard and the two gallery snapshots. Inspect any visual diff before replacing a baseline.
