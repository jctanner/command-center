# 0083 Schedule and Memory draft loss

In the Chromium review at 390 and 1440 px, type a new title then press Escape. Both editors silently discard the value. Their action rows scroll out of sight. Track with task 0339.

The shared form editor compares current controls with their opening values and offers a discard confirmation on Escape, X or Cancel. It keeps the action bar outside the scrolling body. Verified in [dialog-system.spec.ts](../../../web/tests/dialog-system.spec.ts) at five viewport sizes, including cancelling discard and returning to the still-edited control.
