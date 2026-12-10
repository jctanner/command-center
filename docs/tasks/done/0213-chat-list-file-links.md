# Task 0213 · Chat list file links

Claimed Dec 10. CC-186 listed existing demo files beneath a project-relative output directory. Resolve bare filenames in an immediately introduced list without changing explicit paths or unrelated links.

Implemented list-scoped resolution for bare filenames under one explicitly introduced directory. Existing explicit paths and unrelated links keep their normal resolution. Isolated frontend build and all 29 chat-file-link Playwright checks passed, including real fixture downloads at desktop and phone widths. Not deployed.
