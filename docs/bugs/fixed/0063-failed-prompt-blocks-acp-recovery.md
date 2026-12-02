# Bug 0063 · Terminal failed prompt blocks ACP recovery

The coordinator had no queued prompts, but an explicit adapter error left a failed prompt receipt. Legacy preflight treated it as potentially still in flight. Exact Failed-state restart now distinguishes terminal failed prompts from unresolved delivery without clearing or resending anything.
