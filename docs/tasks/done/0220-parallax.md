# 0220 Parallax motion study
Claimed 2026-12-14 by CC-dev. Standalone original eye and orbital activity prototype, simulated agents only. Verify desktop, mobile, reduced motion and state changes. Keep production Command unchanged.

Built a standalone Vite page with a transparent Canvas 2D renderer, procedural mesh ribbons, independent pupil and lids, five sample lights, six simulated states, pause, reduced motion and a 300px sidebar preview. No agent API or external assets.

npm --prefix web run build -- --outDir dist-next passed with existing CSS and bundle warnings. npm --prefix web test -- tests/parallax.spec.ts passed in Chromium. Checked desktop, sidebar and phone captures. Copied only parallax.html and its two new hashed JS files into web/dist. Verified HTTPS 200 and Thinking and Atlas reply on the served preview with Playwright at 393×852. No restart or Command integration. Physical phone performance untested.
