# Gordon swarms

Command and the motion preview share one swarm renderer. Each agent keeps one button. The base count increases at each fifth of reported context, capped at five. Working adds two. Input requests pulse around a gold center. Disconnections freeze the orbit and local motion. No extra polling or backend changes.

Passed npm --prefix web run build -- --outDir dist-next and CC_WEB_DIR=dist-next npm --prefix web test -- tests/command.spec.ts tests/gordon.spec.ts tests/keyboard-shortcuts.spec.ts (10 passed). Inspected 4K, 393px phone and Thinking captures in Chromium. Fixture checks covered context thresholds, the seven-member maximum, missing usage, reduced motion, the waiting pulse, frozen disconnected controls, removal and keyboard targeting. Physical phone performance remains unmeasured.
