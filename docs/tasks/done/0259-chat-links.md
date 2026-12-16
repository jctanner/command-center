# 0259 CC-203 chat links

CC-dev. Reproduce on the verified agent, fix resolution, test and deploy without changing remote files.

Reproduced two 404 responses from the rendered Claude list. The resolver discarded the explicit output directory when the introduction also contained a mode annotation and a project clause. Accept those qualifiers, preserve nested and ambiguous targets, and document behavior. No remote file or permission changes.

Frontend build, git diff --check and 33 chat-file-links Playwright cases passed including actual fixture downloads on desktop and mobile. Staged and deployed Chromium checks used the verified conversation and HEAD requests. Both rendered links returned 200 and lengths matching the private directory entries. The first live check timed out waiting for the menu during scroll. Rechecked after scrolling settled. ./RESTART.sh verified all four access paths and unchanged tmux processes. Included previously tested task 0258.
