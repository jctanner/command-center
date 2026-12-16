# 0276 Coordinator interaction recovery

2026-12-16 · Investigate blocked chat and restart despite Ready state. Preserve conversation, drafts and delivery guarantees.

Ready coordinator, empty queue, 511 completed prompts and one old provider-limit response. Restart preview returned 409 on the old response. The 512-row receipt ceiling separately prevented any new action. [Bug 0073](../../bugs/fixed/0073-acp-receipt-capacity.md).

- Match broker restart checks for settled limit responses. Keep current limits, uncertain actions and pending follow-ups blocked.
- Archive settled metadata in the same private database at 448 active rows, retaining the latest 256 and every unresolved action. Check archived IDs before dispatch. Reject duplicate inserts transactionally even from older writers. Disk use grows with receipt metadata for the broker lifetime.
- For the affected live broker only, checked process, session, source version, idle state and receipt outcomes. Made a private SQLite backup, installed rotation under a writer transaction, verified integrity and exact equality of all 512 IDs, digests and results across both tables. No agent restart, test prompt, wake acknowledgement or retry. Other running brokers get the new broker code on explicit update.
- Browser retains the draft on a definite pre-delivery capacity rejection. Keep uncertain holds on other failures. Explicit clear is a non-submit button.
- Validation passed for Python unittest discovery with test_agent_mode.py (23), test_acp_broker.py (54) and test_acp_remote.py (12), cargo fmt --all --check, offline locked debug build and Clippy with warnings denied, and web typecheck and build. First browser run put the rejection banner before the empty composer measurement. Moved the rejection scenario after the baseline layout assertion.
- Final Playwright tests/acp.spec.ts passed 27/27 across desktop and phone. RESTART.sh deployed with all four access paths healthy, transfer route preserved, tmux processes unchanged. Live HTTPS GET-only Command probe showed Ready, Send enabled with an unsent draft and Restart enabled. Restart preview prepared the same session. No actual live send or broker restart attempted.
