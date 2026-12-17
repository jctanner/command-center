# 0294 Coordinator wake reliability

Separate decision delivery and track stalled delegated work. No suppression changes.

CC-dev, Dec 17. Separate outstanding worker and decision batches and their exact UUID acknowledgements. Five-second quiet period, 15-second maximum batching, visible delay warning. Detect three minutes of confirmed Ready with outstanding delivery or unfinished-turn evidence. Timers reset on coverage gaps. No worker input. Inbox source deduplicates the same assignment and progress. Native pi fixtures reproduce four empty assistant errors after tool output. Both reported live sessions had that sequence at five-minute intervals. The cause of the aborts is unknown.

Passed cargo fmt, cargo test --offline --lib (174 including socket fixtures outside sandbox), Clippy all targets with warnings denied, Python history fixtures (40), web build and three Playwright checks. Fixed a viewport transition race in the older toolbar test. Deploy together with observe-only routing.
