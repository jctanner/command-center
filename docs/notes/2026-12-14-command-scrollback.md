# Command scrollback

The long ACP conversation fixture measured 130px at both 1440×900 and 3840×2160 before the change. After the CSS adjustment, measured 760px at 3840×2160, 400px at 2560×1440 and 130px at 1440×900 and 393×852. Canvas and composer remained visible. Full History unaffected.

Passed npm --prefix web run build -- --outDir dist-next and npm --prefix web test -- tests/command.spec.ts (3 tests). Local only.
