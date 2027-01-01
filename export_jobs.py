"""Short-lived results for asynchronous Timeline exports, owned by the event loop."""
import asyncio
import time
import uuid


class ExportJobs:
    def __init__(self):
        self.jobs = {}

    def prune(self):
        now = time.monotonic()
        for key, job in list(self.jobs.items()):
            if job.get("expires", float("inf")) <= now:
                del self.jobs[key]

    def start(self, key, work):
        self.prune()
        if str(uuid.UUID(key)) != key:
            raise ValueError("Invalid export ID")
        if key not in self.jobs:
            job = {"result": {"pending": True}}
            self.jobs[key] = job
            job["task"] = asyncio.create_task(self._run(job, work))
        return self.jobs[key]["result"]

    async def _run(self, job, work):
        try:
            path, cached = await asyncio.to_thread(work)
            job["result"] = {"path": path, "cached": cached}
        except Exception as exc:
            import logging
            logging.getLogger("obvpm.h3").exception("Timeline export failed")
            job["result"] = {"error": str(exc) or type(exc).__name__}
        finally:
            job["expires"] = time.monotonic() + 86400
            job.pop("task", None)

    def status(self, key):
        self.prune()
        return self.jobs[key]["result"]
