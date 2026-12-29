"""Geiru 1.1.56 bridge for single, masked Timeline extensions."""

import json
import logging
import os
import re
import sys

from comfy_api.latest import io

from . import frames, mctx, nodes_load, wiretypes
from .avpack import pack_av, unpack_av

_LOG = logging.getLogger("obvpm.h3")


def _adapter():
    # Resolve after ComfyUI has registered both packs, independent of load order.
    import nodes
    cls = nodes.NODE_CLASS_MAPPINGS.get("GeiruMotionContextAdapter")
    module = sys.modules.get(cls.__module__) if cls else None
    if not all(callable(getattr(module, key, None))
               for key in ("_locked_start", "_settings", "_protect")):
        raise RuntimeError("Timeline Extend needs Geiru Context Suite 1.1.56 "
                           "with Motion Context Adapter. Install it or select Original.")
    return module


def settings(raw):
    data = json.loads(raw or "{}")
    preset = data.get("preset", "Original")
    if preset == "Original":
        return None
    if preset not in ("Geiru Default", "Custom"):
        raise ValueError("Unknown Geiru preset")
    custom = data if preset == "Custom" else {}
    noise = float(custom.get("noise", 1))
    attention = float(custom.get("attention", 10))
    fade = custom.get("fade", "linear")
    chunks = int(custom.get("chunks", 0))
    if not (0 <= noise <= 1 and 1 <= attention <= 100000 and
            0 <= chunks <= 64 and fade in ("linear", "ease", "ethanfel")):
        raise ValueError("Invalid Geiru noise, fade, attention or head chunks")
    blocks = str(custom.get("blocks", "")).strip()
    if blocks and (not re.fullmatch(r"[0-9]+(?:[ ,;-]+[0-9]+)*", blocks)
                   or any(int(i) > 49 for i in re.findall(r"[0-9]+", blocks))):
        raise ValueError("Geiru blocks must be numbers or ranges within 0-49.")
    return dict(reference=data.get("reference", ""), noise=noise, blocks=blocks,
                attention=attention, fade=fade, chunks=chunks)


def candidates(entries, source, reference):
    clips = list(dict.fromkeys(e["clip"] for e in entries if e["clip"]))
    if reference:
        if reference not in clips:
            raise ValueError("Geiru reference left the timeline. Choose Auto or another clip.")
        return [reference]
    # Never use a later scene as the automatic reference.
    if source not in clips:
        return [source]
    return clips[:clips.index(source) + 1]


def fingerprint(clips):
    stamps = []
    for clip in clips:
        path = nodes_load.resolve_clip_path(clip)
        for file in (path, mctx.sidecar_path(path)):
            try:
                st = os.stat(file)
                stamps.append((st.st_size, st.st_mtime_ns))
            except FileNotFoundError:
                stamps.append(None)
    return str(stamps)


def attach(spec, clips, config):
    parent = spec["source"]
    target = parent["video_latent"]
    for clip in clips:
        bundle = (parent if clip == parent["clip"]
                  else nodes_load.verified_bundle_or_none(clip))
        if bundle is None:
            continue
        video = bundle["video_latent"]
        if video.ndim == 4:
            video = video.unsqueeze(0)
        if video.shape[1] != target.shape[-4] or video.shape[-2:] != target.shape[-2:]:
            continue
        # A continuation starts with hidden context. Pick its first single-frame
        # token inside the delivered part, never the previous take's tail.
        head = int(bundle["meta"].get("pinned_head_frames", 0))
        group = frames.FRAMES_PER_GROUP
        index = ((head + group - 1) // group) * frames.LATENTS_PER_GROUP
        end = head + int(bundle["meta"].get("delivered_frames", frames.pixel_frames(video.shape[2])))
        if head < 0 or index >= video.shape[2] or frames.frame_at_latent(index) >= end:
            continue
        spec["geiru"] = dict(config, reference=clip,
                             key=video[:1, :, index:index + 1].clone())
        return
    raise ValueError("Geiru requires a matching .mctx reference at the same resolution. "
                     "Choose Auto or another clip.")


class H3TimelineGeiruProtection(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="H3TimelineGeiruProtection", category="obvpm/h3",
            display_name="H3 Timeline Geiru Protection (obvpm)",
            inputs=[io.Model.Input("model"), io.Latent.Input("latent"),
                    io.Custom(wiretypes.PINS).Input("pins")],
            outputs=[io.Model.Output(), io.Latent.Output()])

    @classmethod
    def execute(cls, model, latent, pins):
        config = pins[0].get("geiru") if len(pins) == 1 else None
        if not config:
            return io.NodeOutput(model, latent)
        if latent.get("geiru_protection") or latent.get("clown_keyframe_slots"):
            raise ValueError("Geiru protection already applied to this latent")
        adapter = _adapter()
        prepared, held = adapter._locked_start(latent)
        if held < 1 or held != pins[0]["steps"] or pins[0]["place"] != "before":
            raise ValueError("Geiru needs the original masked Extend from Apply Pins.")
        # Present a two-shot chain to Geiru: selected source, then this take.
        options = adapter._settings(True, "Motion Context", 1, config["attention"],
                                    "custom blocks" if config["blocks"] else "lighting blocks",
                                    config["blocks"] or adapter.LIGHTING_BLOCKS,
                                    config["chunks"], config["noise"], config["fade"], "off")
        _LOG.info("Geiru Extend: %s, %d held steps", config["reference"], held)
        out, patched = adapter._protect(prepared, model, options, 0, held,
                                        {"samples": config["key"]}, 2)
        return io.NodeOutput(patched, out)


class H3TimelineGeiruRestore(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="H3TimelineGeiruRestore", category="obvpm/h3",
            display_name="H3 Timeline Geiru Restore (obvpm)",
            inputs=[io.Latent.Input("latent"), io.Custom(wiretypes.PINS).Input("pins")],
            outputs=[io.Latent.Output()])

    @classmethod
    def execute(cls, latent, pins):
        # SamplerCustomAdvanced's denoised_output comes from its x0 callback,
        # outside Geiru's OUTER_SAMPLE restoration.
        if len(pins) != 1 or not pins[0].get("geiru"):
            return io.NodeOutput(latent)
        video, audio = unpack_av(latent)
        restored = video.clone()
        restored[:, :, :pins[0]["steps"]] = pins[0]["video"].to(video)
        out = {k: v for k, v in latent.items()
               if k not in ("geiru_protection", "geiru_held_latents",
                            "clown_keyframe_slots", "clown_keyframe_originals")}
        out.update(pack_av(restored, audio))
        return io.NodeOutput(out)
