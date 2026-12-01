# Task 0183 · Sandbox file links in agent chat

Claimed 2026-11-30 by CC-dev. Repair CC-128-style sandbox absolute links while preserving machine binding and existing URL rejection.

CC-128's MP4 exists on its originating machine. The shared chat Markdown parser now rewrites valid sandbox absolute Markdown targets before normal sanitization; the existing file actions then apply machine/revision guards. No custom scheme is exposed to browser navigation. Both native and ACP fixtures cover encoded spaces and reject network, relative, malformed and control-character targets.

The production web build and all 20 chat file-link Playwright tests passed against the completed build. Not deployed.
