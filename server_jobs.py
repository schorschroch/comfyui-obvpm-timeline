"""Local P9 jobs. ComfyUI owns the worker and the on-disk checkpoints."""
import asyncio
import json
import logging
import os
from pathlib import Path
import re
import shutil
import subprocess
import time

from aiohttp import web
import folder_paths
from server import PromptServer

LOG = logging.getLogger("obvpm.p9")
ROOT = Path(folder_paths.get_system_user_directory("obvpm_director"))
WORKER = Path(__file__).with_name("worker.mjs")
ACTIVE = {}
ROUTE = "/obvpm/director"


def store(path, data):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    tmp.replace(path)


def read(path):
    if not path.is_file():
        raise web.HTTPNotFound(text="Serverlauf nicht gefunden.")
    return json.loads(path.read_text(encoding="utf-8"))


def home(request):
    if request.remote not in ("127.0.0.1", "::1"):
        raise web.HTTPForbidden(text="P9 ist nur lokal verfügbar.")
    user = PromptServer.instance.user_manager.get_request_user_id(request)
    return ROOT / user.encode("utf-8").hex()


def directory(request, job):
    if not isinstance(job, str) or not re.fullmatch("[0-9a-f]{8}", job):
        raise web.HTTPBadRequest(text="Ungültige Lauf-ID.")
    return home(request) / job


def status(path):
    state = read(path / "state.json")
    if state["busy"] and path not in ACTIVE:
        state.update(busy=False, error=True, message="Server neu gestartet · Resume zum Prüfen und Fortsetzen.")
    return state


def checkpoint(path, state):
    state["updated"] = int(time.time() * 1000)
    store(path / "state.json", state)


async def supervise(path, state, process):
    try:
        while line := await process.stdout.readline():
            update = json.loads(line)
            if update["run"]["id"] != path.name:
                raise ValueError("Unerwartete Lauf-ID.")
            state.update(update)
            checkpoint(path, state)
        code = await process.wait()
        if code or not state.get("finished"):
            raise RuntimeError(f"P9-Worker beendet (Code {code}).")
    except Exception as exc:
        LOG.exception("P9 %s", path.name)
        state.update(error=True, message=str(exc))
    finally:
        if process.returncode is None:
            process.kill()
            await process.wait()
        ACTIVE.pop(path, None)
        state["busy"] = False
        checkpoint(path, state)
        LOG.info("P9 %s: %s", path.name, state["message"])


async def launch(path, state, decision=None):
    if path in ACTIVE:
        raise web.HTTPConflict(text="Dieser Lauf ist bereits aktiv.")
    if any(p.parent == path.parent for p in ACTIVE):
        raise web.HTTPConflict(text="Ein anderer P9-Lauf ist aktiv. Über Serverläufe verbinden.")
    if state["run"].get("review") and decision is None:
        raise web.HTTPConflict(text="Zuerst Take auswählen oder erneut rendern.")
    node = shutil.which("node")
    if not node:
        raise web.HTTPServiceUnavailable(text="Node.js 24 fehlt im PATH von ComfyUI.")
    job = read(path / "job.json")
    job.update(run=state["run"], decision=decision, port=PromptServer.instance.port)
    ACTIVE[path] = None
    process = None
    try:
        process = await asyncio.create_subprocess_exec(
            node, str(WORKER), cwd=WORKER.parent,
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
            limit=32 * 1024 * 1024,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        process.stdin.write((json.dumps(job, ensure_ascii=False) + "\n").encode())
        await process.stdin.drain()
        state.update(busy=True, finished=False, error=False, message="Serverlauf gestartet")
        checkpoint(path, state)
        task = asyncio.create_task(supervise(path, state, process))
        ACTIVE[path] = (process, task)
        LOG.info("P9 %s: worker PID %s", path.name, process.pid)
    except BaseException:
        ACTIVE.pop(path, None)
        if process and process.returncode is None:
            process.kill()
        raise


def register(server):
    @server.routes.get(ROUTE + "/jobs")
    async def jobs(request):
        result = []
        for file in home(request).glob("????????/state.json"):
            state = status(file.parent)
            run = state["run"]
            result.append(dict(id=run["id"], busy=state["busy"], updated=state["updated"],
                               message=state["message"], done=len(run["done"]), total=len(run["steps"])))
        return web.json_response(sorted(result, key=lambda x: x["updated"], reverse=True))

    @server.routes.get(ROUTE + "/jobs/{job}")
    async def get_job(request):
        path = directory(request, request.match_info["job"])
        state = status(path)
        if request.query.get("plan") == "1":
            saved = read(path / "job.json")
            state.update(plan=saved["plan"], variants=saved["variants"])
        return web.json_response(state)

    @server.routes.post(ROUTE + "/jobs")
    async def create(request):
        if request.content_type != "application/json":
            raise web.HTTPUnsupportedMediaType()
        body = await request.json()
        run = body["run"]
        path = directory(request, run["id"])
        if run.get("pending") or not run["steps"] or body["plan"]["version"] not in (9, 10, 11):
            raise web.HTTPBadRequest(text="Expected a new P9, P10 or P11 run.")
        if path.exists():
            raise web.HTTPConflict(text="Lauf existiert bereits. Über Serverläufe verbinden.")
        job = {key: body[key] for key in ("plan", "variants", "graph", "upscale")}
        path.mkdir(parents=True)
        store(path / "job.json", job)
        state = dict(busy=False, error=False, message="Vorbereitet · Start mit Resume", run=run)
        checkpoint(path, state)
        if not body.get("prepare"):
            await launch(path, state)
        return web.json_response(state)

    @server.routes.post(ROUTE + "/jobs/{job}")
    async def control(request):
        if request.content_type != "application/json":
            raise web.HTTPUnsupportedMediaType()
        path = directory(request, request.match_info["job"])
        body = await request.json()
        state = status(path)
        action = body.get("action")
        if action == "resume":
            if body.get("updated") != state["updated"]:
                raise web.HTTPConflict(text="Stand geändert. Serverlauf erneut verbinden.")
            await launch(path, state, body.get("decision"))
        elif action in ("pause", "stop"):
            active = ACTIVE.get(path)
            if active:
                active[0].stdin.write((action + "\n").encode())
                await active[0].stdin.drain()
        else:
            raise web.HTTPBadRequest(text="Unbekannte Aktion.")
        return web.json_response(state)
