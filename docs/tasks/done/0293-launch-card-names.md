# 0293 Launch card names

Trace standalone and ticket launch metadata and ensure delayed names resolve safely.

Preparation already normalized and bound card_name. The remote start validated it and discarded it. Only Board record/check initialized labels, and ordinary standalone launches skipped original-process observation.

Persist the requested label against the launch UUID, endpoint and provider before tmux IO. Start and launch-status return the requested name and initialization state. For delayed launches, normal status and conversation observations require original launch environment, exact tmux target and verified process, excluding restart/mode-switch descendants. Queue discovery, card lookup and conversation can settle it. The transaction binds once and respects existing manual metadata, including intentionally cleared names. Existing manually repaired cards have no pending record and stay unchanged.

Validation found two fixture issues. A trust UI test needed to expand Permissions. Login startup could put the installed pi ahead of sshd's fixture PATH. Early loopback tests resolved that installed pi in disposable tmux before isolation was corrected. No remaining fixture processes or matching native pi session headers were found, which cannot exclude provider contact. The private fixture sshd now forces its own PATH, HOME and pi directory, and API preparation tests verify the fake executable before Start. A file gate holds pi until Start returns to test queue-only discovery without relying on startup timing.

cargo fmt --check, cargo clippy --offline --all-targets -- -D warnings, cargo test --offline --lib (171), python3 -m unittest discover -s tests -p 'test_launch*.py' (16). Targeted Playwright checks passed for local and loopback SSH, delayed discovery, manual clearing, wrong instance protection and all four native standalone and ticket providers. Rust tests cover reopen, wrong endpoint/provider, and single assignment.

Final combined launch.spec.ts and folder-trust.spec.ts run passed 58/58 after expanding the permissions group, allowing queue discovery time for Goose, and gating pi startup with the fixture model argument. RESTART.sh --no-build used the release build with updated OpenAPI. All four paths healthy, live schema and DB migration verified. The hourly pilot retained its slot, fallback paused at revision 21, one transfer route and backend SSH agent preserved, tmux processes unchanged. No production test launch or edits to existing cards.
