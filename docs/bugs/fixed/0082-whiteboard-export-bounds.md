# 0082 Large drawing bounds blocked export

CC-256, [task 0335](../../tasks/done/0335-whiteboard-export.md). Browser export checked the unscaled drawing against the raster budget with no fit. The backend threw a JS exception for pixel overflow and lost its cause twice, at the drawing and process boundaries. Text bounds and margins took the reported 221-element board from an estimated 6804 × 4330 to 7714 × 4378. Scale 0.5 requested 8,442,973 pixels. Both SVG and PNG use this check.

Shared rounded size calculations now power automatic browser fitting and actionable server scale suggestions. Only structured diagnostics cross the worker boundary. The synthetic fixture in web/tests/whiteboard-export.spec.ts matches the element counts and label overhang. The Linux worker also launches through the running process image so rebuilding a binary does not break a still-running server.
