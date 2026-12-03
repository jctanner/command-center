# Bug 0068 · Frame members conflict with unrelated edits

Any edit to a member included its containing frame and all its existing members in the revision check. The two saved arrow intents differed by 24 supplied dependency IDs. The CLI hid the server error detail, making it difficult to distinguish missing revisions from stale ones.
