# Whiteboard frame dependency follow-up

[Task 0205](../tasks/done/0205-whiteboard-frame-dependencies.md) fixes [bug 0068](../bugs/fixed/0068-whiteboard-frame-overlocking.md). Ordinary member edits no longer lock the frame or siblings. Bindings and structural container edits retain guarded revisions. The coordinator helper now reports the server’s conflict detail without retrying writes. Local verification passed; awaiting an explicit commit and deploy request.
