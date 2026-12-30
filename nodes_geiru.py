"""Geiru 1.1.56 bridge for Timeline generation with masked pins."""

import json
import logging
import os
import re
import sys

from comfy_api.latest import io

from . import frames, mctx, nodes_load, wiretypes
from .avpack import pack_av, unpack_av

_LOG = logging.getLogger("obvpm.h3")


def suite_node(name):
    import nodes
    cls = nodes.NODE_CLASS_MAPPINGS.get(name)
    if cls is None:
        raise RuntimeError(f"Install or update Geiru Context Suite and restart ComfyUI: missing {name}.")
    return cls


def _adapter():
    # Resolve after ComfyUI has registered both packs, independent of load order.
    import nodes
    cls = nodes.NODE_CLASS_MAPPINGS.get("GeiruMotionContextAdapter")
    module = sys.modules.get(cls.__module__) if cls else None
    if not all(callable(getattr(module, key, None))
               for key in ("_locked_start", "_settings", "_protect")):
        raise RuntimeError("Timeline protection needs Geiru Context Suite 1.1.56 "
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
    scope = data.get("scope", "Extend only")
    capstone = custom.get("capstone", "Off")
    front, back = (custom.get(name, 0) for name in ("front", "back"))
    if (scope not in ("Extend only", "All masked joins") or capstone not in ("Off", "On")
            or any(type(i) is not int or not 0 <= i <= 50 for i in (front, back))):
        raise ValueError("Invalid Geiru scope, Capstone or Late Lock step (0-50).")
    return dict(scope=scope, capstone=capstone == "On", front=front, back=back,
                reference=data.get("reference", ""), noise=noise, blocks=blocks,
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


def selection(raw, state, entries):
    config = settings(raw)
    if not config or (state["role"] != "extend" and config["scope"] == "Extend only"):
        return None
    if state["mode"] == "guide" or (state["role"] == "bridge" and state["mode2"] == "guide"):
        return None
    source = state["source"]
    if state["role"] == "prepend" and not config["reference"]:
        clips = [source]
    else:
        clips = candidates(entries, source, config["reference"])
    return clips, config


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
        if config.get("capstone"):
            last = min((end - 1) // group, (video.shape[2] - 1) // frames.LATENTS_PER_GROUP)
            tail = last * frames.LATENTS_PER_GROUP
            if tail <= index:
                continue
            config = dict(config, tail=video[:1, :, tail:tail + 1].clone())
        spec["geiru"] = dict(config, reference=clip, reference_id=bundle.get("self_id", ""),
                             key=video[:1, :, index:index + 1].clone())
        return
    raise ValueError("Geiru requires a matching .mctx reference at the same resolution. "
                     "Choose Auto or another clip.")


def protection_args(cfg):
    """Common settings of Geiru Hybrid Windows and Geiru Upscale."""
    return dict(keystone_swap=True, keystone_step=cfg["front"],
                keystone_attention=cfg["attention"] > 1, balance=cfg["attention"],
                block_mode="custom blocks" if cfg["blocks"] else "lighting blocks",
                blocks=cfg["blocks"] or "31-33, 36-44, 47", head_chunks=cfg["chunks"],
                take_from="context slice", back_capstone=cfg["capstone"], capstone_step=cfg["back"],
                context_noise=cfg["noise"] > 0, context_noise_strength=cfg["noise"],
                context_noise_fade=cfg["fade"])


def recipe(raw, mode, pin=None):
    data = json.loads(raw)
    # Director actions are one-shot operations, never replay them on restore.
    data.pop("action", None)
    data.pop("nonce", None)
    record = dict(schema=1, mode=mode, settings=data)
    if pin:
        record["reference"] = pin["reference"]
        record["reference_id"] = pin.get("reference_id", "")
    cls = sys.modules.get("nodes")
    adapter = getattr(cls, "NODE_CLASS_MAPPINGS", {}).get("GeiruMotionContextAdapter")
    if adapter and getattr(sys.modules.get(adapter.__module__), "__file__", None):
        from pathlib import Path
        path = Path(sys.modules[adapter.__module__].__file__).with_name("pyproject.toml")
        try:
            import tomllib
            record["suite"] = tomllib.loads(path.read_text("utf8"))["project"]["version"]
        except (ImportError, OSError, KeyError, ValueError):
            record["suite"] = "unknown"
    return json.dumps(record, separators=(",", ":"), allow_nan=False)


def long_model(model, latent, raw):
    data = json.loads(raw)
    mode = data["windows"]
    if mode not in ("Hybrid Windows", "Window Director"):
        raise ValueError("Unknown Geiru window mode.")
    length, overlap, switch = (data.get(k, d) for k, d in
                               (("window", 124), ("overlap", 39), ("switch", 6)))
    if (any(type(i) is not int for i in (length, overlap, switch))
            or not 39 <= length <= 3600 or not 5 <= overlap <= length - 17
            or not 1 <= switch <= 200 or length % 17 != 5 or overlap % 17 != 5):
        raise ValueError("Use 17n+5 frames per window and overlap, at least 17 frames apart.")
    video, _ = unpack_av(latent)
    if frames.pixel_frames(video.shape[2]) <= length:
        raise ValueError("Increase Timeline duration beyond one Geiru window or choose Standard.")
    cfg = settings(raw)
    options = protection_args(cfg) if cfg else {}
    if cfg and cfg["reference"]:
        spec = {"source": {"video_latent": video, "clip": None}}
        attach(spec, [cfg["reference"]], dict(cfg, capstone=False))
        options["detail_latent"] = {"samples": spec["geiru"]["key"]}
    model, = suite_node("H3ClownHybridWindows")().patch(
        model, context_length=length, context_overlap=overlap, switch_step=switch,
        finished_handoff=True, **options)
    if mode == "Window Director":
        run, action = data.get("run", ""), data.get("action")
        if not action:
            raise ValueError("Use the Timeline Director buttons to render or blend a window.")
        target = data.get("target", 1)
        if (not isinstance(run, str) or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}", run)
                or action not in ("approve", "reroll", "replace", "rewind", "blend")
                or type(target) is not int or not 1 <= target <= 9999):
            raise ValueError("Choose a valid Director action and a unique run name (letters, digits, _ or -).")
        model, = suite_node("GeiruWindowDirector")().patch(
            model, run_name=run, action=action, rewind_to_window=target,
            new_seed_on_reroll=True, preview="this window")
    return model


def _protect_join(adapter, model, latent, pins, config):
    """Apply Geiru separately to each held region, leaving OBVPM soft seams intact."""
    video, _ = unpack_av(latent)
    prepared, locked = adapter._locked_start(latent)
    mask, _ = unpack_av({"samples": prepared["noise_mask"]})
    before = next((p for p in pins if p["place"] == "before"), None)
    after = next((p for p in pins if p["place"] == "after"), None)
    n = before["steps"] if before else 0
    if locked != n or n + (after["steps"] if after else 0) >= video.shape[2]:
        raise ValueError("Geiru requires non-overlapping masked pins from Apply Pins.")
    held = list(range(n))
    kf = adapter._suite("clown_keyframe")
    out = dict(prepared, geiru_protection=True)
    if before:
        out, model = kf.H3ClownKeyframe().graft(
            out, True, keyframe={"samples": config["key"]}, placement="keystone front",
            model=model, front_late_lock=config["front"])

    # Prepend has no hidden front slot. Give the model an extra reference at
    # the back instead. Geiru removes that token before returning to the sampler.
    back = config.get("tail") if before else config.get("tail", config["key"])
    if back is not None:
        out["clown_keyframe_back"] = back
        model = kf._set_tack(model, back, config["back"], "Timeline Geiru")

    def ramp(indices):
        if len(indices) < 2:
            return {}
        return adapter._ramp(indices, config["noise"], config["fade"])

    loose = ramp(held[1:])
    if after:
        # Reverse the fade at the destination. A soft hold is already
        # resampled by OBVPM and must not be loosened or restored again.
        start = video.shape[2] - after["steps"]
        hard = mask[:, :, start:].amax(dim=(0, 1, 3, 4)).eq(0).tolist()
        right = [start + i for i, fixed in enumerate(hard) if fixed]
        held.extend(right)
        loose.update(ramp(right[::-1]))
    out["geiru_held_latents"] = held
    if loose and config["fade"] == "ethanfel":
        model = adapter._suite("clown_context_noise")._matched_noise(model, loose)
    attention = adapter._suite("keystone_attention").GeiruKeystoneAttention()
    model, = attention.patch(model, out, config["attention"],
                             "custom blocks" if config["blocks"] else "lighting blocks",
                             config["blocks"] or adapter.LIGHTING_BLOCKS, True,
                             "context slice", config["chunks"])
    model = adapter._gate(model, loose, None)
    return io.NodeOutput(model, out)


class H3TimelineGeiruProtection(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="H3TimelineGeiruProtection", category="obvpm/h3",
            display_name="H3 Timeline Geiru Protection (obvpm)",
            inputs=[io.Model.Input("model"), io.Latent.Input("latent"),
                    io.Custom(wiretypes.PINS).Input("pins"),
                    io.Custom("OBVPM_GEIRU").Input("geiru", optional=True)],
            outputs=[io.Model.Output(), io.Latent.Output()])

    @classmethod
    def execute(cls, model, latent, pins, geiru=None):
        config = pins[0].get("geiru") if pins else None
        if geiru:
            windows = json.loads(geiru).get("windows", "Standard")
            if windows != "Standard":
                if pins:
                    raise ValueError("Hybrid Windows and Window Director require Generate. Clear the Timeline pins.")
                model = long_model(model, latent, geiru)
            mode = windows if not pins else ("Protected join" if config else "Unprotected join")
            note = recipe(geiru, mode, config)
            if len(pins) == 2 and json.loads(geiru).get("cut_check") == "On":
                from .continuity import bridge_check, notify
                report = bridge_check(pins)
                notify(report)
                note = json.dumps(dict(json.loads(note), bridge_check=report))
            latent = dict(latent, obvpm_geiru=note)
        if not config:
            return io.NodeOutput(model, latent)
        if latent.get("geiru_protection") or latent.get("clown_keyframe_slots"):
            raise ValueError("Geiru protection already applied to this latent")
        adapter = _adapter()
        if len(pins) > 1 or pins[0]["place"] == "after" or config["capstone"] or config["front"]:
            return _protect_join(adapter, model, latent, pins, config)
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
            inputs=[io.Latent.Input("latent"), io.Custom(wiretypes.PINS).Input("pins"),
                    io.Latent.Input("sampled", optional=True)],
            outputs=[io.Latent.Output()])

    @classmethod
    def execute(cls, latent, pins, sampled=None):
        # Director may return a shorter window than the x0 preview callback.
        if sampled is not None and not pins and sampled.get("obvpm_geiru"):
            mode = json.loads(sampled["obvpm_geiru"])["mode"]
            if mode in ("Hybrid Windows", "Window Director"):
                return io.NodeOutput(sampled)
        # SamplerCustomAdvanced's denoised_output comes from its x0 callback,
        # outside Geiru's OUTER_SAMPLE restoration.
        if not pins or not pins[0].get("geiru"):
            return io.NodeOutput(latent)
        video, audio = unpack_av(latent)
        restored = video.clone()
        for pin in pins:
            if pin["place"] == "before":
                restored[:, :, :pin["steps"]] = pin["video"].to(video)
            else:
                import torch
                vm, _ = unpack_av({"samples": latent["noise_mask"]})
                region = slice(-pin["steps"], None)
                restored[:, :, region] = torch.where(
                    vm[:, :, region].to(video.device) == 0,
                    pin["video"].to(video), video[:, :, region])
        out = {k: v for k, v in latent.items()
               if k not in ("geiru_protection", "geiru_held_latents",
                            "clown_keyframe_slots", "clown_keyframe_originals",
                            "clown_keyframe_back")}
        out.update(pack_av(restored, audio))
        return io.NodeOutput(out)
