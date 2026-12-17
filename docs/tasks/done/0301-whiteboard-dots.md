# 0301 Whiteboard editor dots

The deployed shared canvas placed an orange attribution marker on every element in both reported diagrams. The optional Show editor dots checkbox in Sketch settings now defaults off and persists per browser origin. It only triggers rendering. Object title and selected-author text remain available. No revision or export changes.

Production build passed with npm --prefix web run build -- --outDir dist-next. All 41 tests passed with npm --prefix web test -- tests/whiteboard, including persistence in both directions, title, selection and unchanged revision at 390 and 1920 px. Published only the changed hashed script and both Whiteboard entry pages by atomic replacement. No backend restart. All four health and Whiteboard paths verified. GET-only Playwright checks on the two live diagrams showed zero dots initially, 118 and 100 when enabled, and zero again when disabled. Both revisions unchanged.
