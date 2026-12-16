# 0249 Vertical capacity meters

CC-dev, 2026-12-15. Stack desktop meters in the left gutter. Preserve the centered input and single phone reading.

The column grows upward beside the centered chat on wide screens. Verified the frontend build and both Playwright capacity strip tests with CAP_SHOT=stacked, including the 800px composer at (560,1010) on 1920×1080 and one meter on 393×852. Fixture screenshots in test-results/capacity-stacked-{1920,393}.png. ./RESTART.sh confirmed all four access paths healthy and unchanged tmux processes. Reload open clients.
