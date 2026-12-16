# 0072 Download links resolve to guessed project paths

CC-203. A report listed two filenames before their home-relative directory. The previous list and table rules missed this format. Both videos, a version suffix and two unqualified script mentions yielded 404 in the browser menu. The project-relative notes returned 200. The earlier report still linked both videos correctly.

[Task 0264](../../tasks/done/0264-inline-artifacts.md) binds adjacent code spans to a trailing directory and suppresses ungrounded script names and version suffixes. Verified live with both reports.
