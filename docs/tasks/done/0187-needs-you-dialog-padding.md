# Task 0187 · Needs You dialog padding

Claimed 2026-12-01. Match comparable dialogs with explicit four-sided desktop and mobile padding. Verify it in the browser.

The global dialog rule resets all padding to zero. Needs You now adds 22 px on desktop and 16 px on compact clients with border-box sizing. Production web build and Needs You Playwright test passed. The test checked all four computed edges and viewport gutters at 1440 and 393 px. Not deployed.
