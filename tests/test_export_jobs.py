import asyncio
import sys
import unittest
import uuid
from pathlib import Path
from threading import Event

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from export_jobs import ExportJobs


class TestExportJobs(unittest.IsolatedAsyncioTestCase):
    async def test_reconnect_during_and_after_export(self):
        jobs = ExportJobs()
        key = str(uuid.uuid4())
        release = Event()
        calls = []

        def encode():
            calls.append(1)
            release.wait(5)
            return "movie.mp4", False

        self.assertTrue(jobs.start(key, encode)["pending"])
        await asyncio.sleep(0)
        self.assertTrue(jobs.start(key, encode)["pending"])
        release.set()
        await jobs.jobs[key]["task"]
        self.assertEqual(jobs.status(key)["path"], "movie.mp4")
        self.assertEqual(jobs.start(key, encode)["path"], "movie.mp4")
        self.assertEqual(calls, [1])
        jobs.jobs[key]["expires"] = 0
        with self.assertRaises(KeyError):
            jobs.status(key)


if __name__ == "__main__":
    unittest.main()
