# 0245 Configurable worker batching
Claimed by CC-dev 2026-12-15. Configure 15–300 seconds independently of decisions.

Deployed. Seven wake tests, focused worker cap browser test and web build passed. First stop exceeded the helper timeout, verified exit and recovered using work SSH agent and staged assets. Four health paths passed. Live revision 6 verified 60/hour, 15s workers and 30s decisions.
