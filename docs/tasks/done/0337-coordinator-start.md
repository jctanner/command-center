# 0337 Resume the coordinator from local Claude history

CC-dev, Dec 29. Launch in coordinator/ using the most recent coordinator conversation. Verify selection against real metadata and a fake CLI without starting a second coordinator.

Implemented executable START.sh and documented the dry run, native invocation and wake ownership in coordinator/README.md. Dec 29 verification: bash -n passed, dry runs from both locations selected the same December 22 conversation. Two tests passed with python3 -m unittest discover -s coordinator/tests -p test_start.py, covering exact CLI arguments and cwd, partial records, wrong directories, sidechains, mismatched IDs, ambiguous and missing history. No live launch.

Operator subsequently launched START.sh. Verified the resumed session against the Claude process registry and the live CC queue. Wake policy left unchanged.
