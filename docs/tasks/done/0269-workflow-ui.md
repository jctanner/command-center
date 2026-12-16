# 0269 Read-only workflow runs

CC-dev 2026-12-15. Implement shared run cards and six-link orbits from offline fixtures. Test fades, receipt isolation and viewport coverage. Live workflow dispatch stays disabled.

Completed offline. [Evidence](../../notes/2026-12-15-workflow-ui.md). Agents and Command share run identities, observed progress, absolute completion time, linger and fade. Only the open output viewer requests private replay data. The isolated collector scrubs before retention. Production has no workflow publisher or output endpoint. No deploy. Review live human-only access controls, retention cleanup and real step observation before enabling any provider work.
