"""Fixed rhlaptop loopback operation. Never return service text or retry a POST."""
import http.client
import json
import time
from uuid import UUID

POLL_SECONDS = 90
RESUME = None
STATUS = "/api/collector/status?lifecycle=1"
RUN = "/api/collector/run?lifecycle=1"
LIMIT = 128 * 1024


def request(path):
    if path not in ("/healthz", STATUS, RUN):
        if path != STATUS + "&run_id=" + str(UUID(path[-36:])):
            raise ValueError()
    conn = http.client.HTTPConnection("localhost", 8000, timeout=4)
    try:
        conn.request("POST" if path == RUN else "GET", path)
        response = conn.getresponse()
        if path == RUN:
            if 400 <= response.status < 500 and response.status != 409:
                return {"state": "rejected"}
            if response.status not in (202, 409, 503):
                raise ValueError()
        elif response.status != 200:
            raise ValueError()
        body = response.read(LIMIT + 1)
        if len(body) > LIMIT:
            raise ValueError()
        data = json.loads(body)
        if path == RUN and response.status == 409:
            if data != {"state": "skipped", "reason": "busy"}:
                raise ValueError()
        elif path == RUN and response.status == 503:
            if data not in ({"state": "failed", "reason": "database_busy"},
                            {"state": "failed", "reason": "dispatch"}):
                raise ValueError()
        elif path == RUN and data.get("state") != "started":
            raise ValueError()
        return data
    finally:
        conn.close()


def report(outcome, reason, run=None):
    return dict(outcome=outcome, reason=reason, started=bool(run), run_id=run,
                exception=outcome in ("failed", "unknown"))


def collect(call=request, sleep=time.sleep, now=time.monotonic):
    deadline = now() + POLL_SECONDS
    stage = "health"
    try:
        if call("/healthz").get("status") != "ok":
            return report("failed", "health")
        stage = "status"
        before = call(STATUS)
        # Never infer idle from the legacy pipeline list.
        if not isinstance(before, dict) or type(before.get("running")) is not bool:
            return report("unknown", "activity_unavailable")
        if before["running"]:
            return report("skipped", "busy")
        if (type(before.get("lifecycle_version")) is not int
                or before["lifecycle_version"] != 1
                or before.get("state") not in ("idle", "finished", "failed")
                or "run_id" not in before):
            return report("unknown", "unsupported_lifecycle")
        if before["state"] == "idle" and before["run_id"] is not None:
            return report("unknown", "unsupported_lifecycle")
        if before["state"] != "idle" and not isinstance(before["run_id"], str):
            return report("unknown", "unsupported_lifecycle")
        stage = "trigger_uncertain"
        reply = call(RUN)
        if reply.get("state") == "skipped":
            return report("skipped", "busy")
        if reply.get("state") == "rejected":
            return report("failed", "trigger_rejected")
        if reply.get("state") == "failed" and reply.get("reason") in ("database_busy", "dispatch"):
            return report("failed", reply["reason"])
        run = reply.get("run_id")
        if reply.get("state") != "started" or not isinstance(run, str) or not run:
            return report("unknown", stage)
        if str(UUID(run)) != run:
            return report("unknown", stage)
        return poll(run, deadline, call, sleep, now)
    except (OSError, http.client.HTTPException, ValueError, AttributeError, RecursionError):
        return report("failed" if stage in ("health", "status") else "unknown", stage)


def poll(run, deadline, call=request, sleep=time.sleep, now=time.monotonic):
    # Continuation steps only read the accepted UUID, even across timer cycles.
    try:
        for _ in range(17):
            if now() + 9 >= deadline:
                break
            sleep(5)
            status = call(STATUS + "&run_id=" + run)
            if status.get("run_id") != run:
                return report("unknown", "run_changed", run)
            state = status.get("state")
            if status.get("running") is not (state == "running"):
                return report("unknown", "status_unverified", run)
            if state == "finished":
                return report("finished", "complete", run)
            if state == "failed":
                return report("failed", "collection", run)
            if state != "running":
                return report("unknown", "status_unverified", run)
        return report("unknown", "deadline", run)
    except (OSError, http.client.HTTPException, ValueError, AttributeError, RecursionError):
        return report("unknown", "poll_uncertain", run)


if __name__ == "__main__":
    print(json.dumps(collect() if RESUME is None else poll(RESUME, time.monotonic() + POLL_SECONDS)))
