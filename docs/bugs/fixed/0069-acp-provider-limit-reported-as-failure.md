# Bug 0069 · ACP turns report provider limits as broker failures

The prompt callback treats every JSON-RPC error as a broker failure regardless of the provider's same-turn usage-limit notice.
