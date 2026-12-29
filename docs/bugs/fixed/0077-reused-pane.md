# 0077 Reused pane IDs block a guarded release

A prior-boot local checking receipt matched a newly allocated tmux pane number during task 0325. Require pre-boot creation and absence of the original process before treating the ID as reused. Preserve receipt metadata.
