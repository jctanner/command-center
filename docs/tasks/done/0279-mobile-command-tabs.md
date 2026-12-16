# 0279 Mobile Command tabs

2026-12-16 · CC-dev · Build approved short orbit and bottom tabs. Local review before deployment.

Implement the R2-01 and R2-04 direction. Bottom tabs and 66 px portrait field use the recommended defaults. Decisions and Chat share a short band. Landscape hides it to protect reading space. Gordon opens the full orbit. Navigation lives under the workspace button and Command options. The tab badge reflects decisions and guarded approval requests. Opening Command with no decisions starts in Chat. After answering the last decision stay on the empty inbox. No automatic tab switches on arrivals.

The review is full screen, with previews and explicit Record. More contains decline and deferral. A focus regression exposed the composer shifting between pointer down and click when the keyboard closed. Keep focus until the button receives its click without adding an alternate submit path.

Validation on isolated builds, using npm --prefix web run build with a private output directory, Playwright command.spec.ts, and focused agents, files and workflow specs. Full Command suite passed 26 checks, including scaled desktop widths, mobile review and preview, pending badges, preserved drafts and simulated visible viewport changes. Five related tests passed covering real guarded approval fixtures, stored images and workflow fades. Additional composer checks use a mocked ACP endpoint. No real phone or OS keyboard was exercised.

Private screenshots in .local/0279 on the development host. Same fixture data and Playwright browser on both builds. Transcript height increased from 130 to 544 px at 390 × 844, 130 to 632 px at 430 × 932 and 66 to 198 px at 844 × 390. At 1920 × 1080 desktop transcript edges and height matched. No production changes.

After the focus fix, mouse clicks and emulated touch taps each passed at all three sizes. Both checks observed exactly one submission per tap or click to the isolated fixture.
