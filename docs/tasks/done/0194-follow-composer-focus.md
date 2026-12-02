# Task 0194 · Follow composer focus when cycling

Claimed 2026-12-01. Preserve the user's focus context across explicit agent cycling. Mouse selection and card-origin cycling remain unchanged.

Cycling from a composer now focuses the destination composer for both native and ACP chat. Cycling from a card keeps card focus, and clicking a card does not autofocus chat. Production web build and both focused Playwright cases passed, including repeated native cycling with separate drafts. Not deployed.
