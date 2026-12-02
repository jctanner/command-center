# Task 0202 · Reveal outgoing chat messages

Claimed 2026-12-02. Scroll the originating conversation to its explicitly submitted message immediately on first render, without waiting for a reply.

The native outbox identifies the local send by its durable UUID and reveals the pending bubble at first insertion. ACP reveals only the matching user bubble when the broker publishes it, scoped to the originating chat view. Background refresh does not adopt this explicit-scroll intent.

Web build and five focused Playwright cases passed. The native regression held the network response and verified the pending bubble was visible from the top of a long history. ACP launch/chat and both mobile composer anchor fixtures also passed. Not deployed.
