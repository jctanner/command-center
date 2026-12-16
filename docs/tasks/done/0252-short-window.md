# 0252 Codex short window investigation

CC-dev 2026-12-15. Compare Infinitary and T3 Code sources with the locally authenticated usage report. Add a meter only for verified evidence.

Read-only evidence, 2026-12-15. Clean local source snapshots. Infinitary 706e9a6e19eae10a947e66c25dba4bc119a39f85 src/core/quota/providers/codex.ts lines 18, 44–71, 135–145, 159–182 and 187–201 read ChatGPT usage and classify populated windows by duration. Its src/core/codex/savedReset.ts lines 172–174 use the app-server for saved resets. T3 Code 70073fc4b02443f0576450f8847c41605ed3d2d0 apps/server/src/provider/CodexProvider.ts lines 716–724 and codexUsageLimits.ts lines 39–41, 59–85 and 126 use account/rateLimits/read, prefer the Codex pool and skip missing slots. Both have positional defaults for an existing slot without recognized duration. Neither converts weekly usage to a 5-hour value.

A direct HTTPS GET to chatgpt.com/backend-api/wham/usage with the local login returned HTTP 200, primary 604800 seconds, secondary null. No other numeric quota window observed. Local Codex app-server account/rateLimits/read returned primary 10080 minutes, secondary null for both default and Codex. No credentials or raw responses saved. No product change or deployment needed. Recheck if the plan or returned fields change.
