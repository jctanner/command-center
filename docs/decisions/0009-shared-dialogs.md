# 0009 Shared dialog controls

Accepted 2026-12-29 for task 0339.

CC's existing launch flow has useful conventions for action placement, focus and project validation. Other tools had independently styled forms, some with inaccessible footers or silent draft loss. A second UI runtime would add dependencies and require adapters for browser focus, existing DOM nodes and guarded actions.

Use native HTML dialogs, small TypeScript helpers and shared CSS tokens. Keep the lifecycle of each consequential operation in its feature module. Helpers must never authorize transport, retry, or resolve an uncertain result. Use specialized layouts for the ticket workspace and Command decision review where their information structure requires it. Review new patterns in the [gallery and browser tests](../reference/dialogs.md).

The cost is maintaining keyboard, layout and theme coverage ourselves. Revisit a component library if the reusable controls become complex enough that maintaining their accessibility becomes impractical.
