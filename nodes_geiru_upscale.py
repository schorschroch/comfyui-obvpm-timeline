"""Geiru redraw of the Timeline's spatially upscaled AV latent."""
import json
import logging
import re
import sys

import folder_paths
import torch
from comfy_api.latest import io

from . import frames, mctx, nodes_geiru as geo, nodes_joint as joint, nodes_load
from .avpack import pack_av, unpack_av

_LOG = logging.getLogger("obvpm.h3")
PLAIN = "OBVPM Joint"
JOINT = "Joint + Geiru"
CLIPS = "Geiru Clip Upscale"


def _mode(raw):
    mode = json.loads(raw).get("upscale", PLAIN)
    if mode not in (PLAIN, JOINT, CLIPS):
        raise ValueError("Invalid Timeline upscale mode.")
    return mode


def _plans(raw, table, video):
    """Match saved references by content even after a take has moved."""
    policy = json.loads(raw).get("protection", "From clips")
    if policy not in ("From clips", "Override", "Off"):
        raise ValueError("Unknown protection override.")
    headers = [mctx.read_header(mctx.sidecar_path(nodes_load.resolve_clip_path(path)))
               for path in table["clips"]]
    plans = []
    for header in headers:
        note = json.loads(header.get("obvpm_geiru") or "{}") if policy == "From clips" else {}
        cfg = geo.settings(json.dumps(note["settings"]) if note.get("settings") else raw)
        if policy == "Off" or not cfg or note.get("mode") == "Unprotected join":
            plans.append(None)
            continue
        ref = note.get("reference") or cfg["reference"]
        identity = note.get("reference_id")
        index = 0
        if ref or identity:
            index = next((i for i, h in enumerate(headers)
                          if (h.get("self_id") == identity if identity else table["clips"][i] == ref)), None)
            if index is None:
                if policy == "Override":
                    raise ValueError("Reference outside this segment. Choose Auto or From clips.")
                _LOG.warning("Geiru reference unavailable in this segment. Using its first take.")
                index = 0
        start, size = table["spans"][index]
        head = int(headers[index].get("pinned_head_frames", 0))
        end = head + int(headers[index].get("delivered_frames", frames.pixel_frames(size)))
        first = max(0, start + ((head + 16) // 17) * 5)
        last = min(video.shape[2] - 1, start + size - 1, start + ((end - 1) // 17) * 5)
        last -= last % 5
        if first > last:
            raise ValueError("The chosen reference has no visible single-frame latent in this cut.")
        plans.append((geo.protection_args(cfg), video[:, :, first:first+1].clone(),
                      video[:, :, last:last+1].clone()))
    return plans


def _joint_model(model, plans):
    # A joint has no disposable held head. Geiru's temporary rear token
    # supplies the reference without replacing a visible timeline sample.
    if not any(plans):
        return model
    kf = geo._adapter()._suite("clown_keyframe")
    patched = model.clone()
    prev = patched.model_options.get("model_function_wrapper")
    guards = []
    for plan in plans:
        if plan is None:
            guards.append(None)
            continue
        cfg, key, tail = plan
        cap = cfg["back_capstone"]
        guards.append(kf._tack_wrapper(tail if cap else key,
                                       cfg["capstone_step" if cap else "keystone_step"],
                                       prev, "Timeline Joint"))

    def guard(apply_model, args):
        owner = args["c"].get("transformer_options", {}).get("obvpm_geiru_owner", 0)
        wrapped = guards[owner or 0] or prev
        if wrapped:
            return wrapped(apply_model, args)
        return apply_model(args["input"], args["timestep"], **args["c"])

    patched.set_model_unet_function_wrapper(guard)
    patched.model_options["obvpm_geiru_joint"] = True
    return patched


def _clip_ranges(table, total):
    """Ordered runs, extended left to include the overlap with the previous run."""
    owners = table["owners"]
    if len(owners) != total or any(i < 0 for i in owners):
        raise ValueError("Geiru Clip Upscale needs a complete timeline segment.")
    starts = [i for i in range(total) if not i or owners[i] != owners[i - 1]]
    for i, end in zip(starts, starts[1:] + [total]):
        owner = owners[i]
        start = max(0, int(table["spans"][owner][0]))
        if start > i or start % 5 or end <= start:
            raise ValueError("Clip boundary off the H3 latent grid. Use Joint + Geiru.")
        yield owner, start, i, end


def _clips(redraw, model, video, audio, table, plans, tiling, budget):
    if table.get("wrap_tie"):
        raise ValueError("Choose Joint + Geiru to preserve a loop's shared seam.")
    output = video.clone()
    for i, (owner, start, cut, end) in enumerate(_clip_ranges(table, video.shape[2])):
        ta, tb = joint.audio_span(start, end)
        if end == video.shape[2]:
            tb = audio.shape[-1]
        held = output[:, :, start:cut].clone() if cut > start else None
        original = cfg = back = None
        if plans[owner] and held is not None:
            cfg, key, tail = plans[owner]
            original = held[:, :, :1].clone()
            held[:, :, :1] = key
            if cfg["back_capstone"]:
                back = tail
        result = redraw(model, table["conds"][owner], video[:, :, start:end],
                        audio[..., ta:tb], i + 1, cut - start, held, original, cfg, back,
                        tiling, budget)
        output[:, :, cut:end] = result[:, :, cut-start:]
    return output


class H3TimelineGeiruUpscale(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="H3TimelineGeiruUpscale", category="obvpm/h3",
            display_name="H3 Timeline Geiru Upscale (obvpm)",
            inputs=[io.Custom("OBVPM_GEIRU").Input("geiru"),
                    io.Latent.Input("original", lazy=True),
                    io.Latent.Input("upscaled", lazy=True),
                    io.Model.Input("joint_model", lazy=True),
                    io.Model.Input("clip_model", lazy=True),
                    io.Conditioning.Input("conditioning", lazy=True),
                    io.Custom("OBVPM_BUNDLE").Input("engine", lazy=True),
                    io.Int.Input("seed", force_input=True, lazy=True),
                    io.Float.Input("amount", force_input=True, lazy=True),
                    io.Combo.Input("upscale_lora", options=["None"] + folder_paths.get_filename_list("loras")),
                    io.Float.Input("strength", default=1.0, min=-10, max=10, step=0.05),
                    io.String.Input("use_on_steps", default="all"),
                    io.Boolean.Input("clip_tiling", default=True),
                    io.Int.Input("token_budget", default=60000, min=4096, max=1000000)],
            outputs=[io.Latent.Output()])

    @classmethod
    def check_lazy_status(cls, geiru, **kwargs):
        mode = _mode(geiru)
        need = ["original"] if mode == PLAIN else [
            "upscaled", "joint_model" if mode == JOINT else "clip_model",
            "conditioning", "engine", "seed", "amount"]
        return [k for k in need if kwargs.get(k) is None]

    @classmethod
    def execute(cls, geiru, original=None, upscaled=None, joint_model=None, clip_model=None,
                conditioning=None, engine=None, seed=None, amount=None, upscale_lora="None",
                strength=1., use_on_steps="all", clip_tiling=True, token_budget=60000):
        mode = _mode(geiru)
        if mode == PLAIN:
            return io.NodeOutput(original)
        if not amount:
            return io.NodeOutput(upscaled)
        suite = sys.modules[geo.suite_node("GeiruUpscale").__module__]
        steps = int(engine["steps"])
        count = max(1, min(steps, round(float(amount) * steps)))
        table = conditioning[0][1][joint.COND_KEY]
        video, audio = unpack_av(upscaled)
        video, audio = video.cpu().float(), audio.cpu().float()
        plans = _plans(geiru, table, video)
        loras = []
        if upscale_lora != "None":
            if upscale_lora not in folder_paths.get_filename_list("loras"):
                raise ValueError("Select an installed upscale LoRA.")
            if len(use_on_steps) > 512 or re.search(r"[0-9]{4,}", use_on_steps):
                raise ValueError("Use step numbers within the upscale schedule.")
            selected = suite.parse_steps(use_on_steps)
            if selected and (max(selected) > steps or max(selected) <= steps - count):
                raise ValueError(f"Upscale redraws steps {steps-count+1} to {steps}. Choose a matching LoRA range.")
            loras.append(dict(name=upscale_lora, text=use_on_steps, steps=selected, strength=strength))

        def redraw(model, cond, v, a, index, overlap, held, orig, prot, back, tiles, budget):
            return suite.redraw(model, cond, v, a, engine["sampler"], engine["scheduler"],
                                steps, count, int(seed), index, overlap, loras, tiles, budget,
                                held, orig, prot, back)

        if mode == JOINT:
            model = _joint_model(joint_model, plans)
            result = redraw(model, conditioning, video, audio, 1, 0,
                            None, None, None, None, False, token_budget)
        else:
            result = _clips(redraw, clip_model, video, audio, table, plans, clip_tiling, token_budget)
        if not torch.isfinite(result).all():
            raise ValueError("Geiru upscale returned invalid samples.")
        out = pack_av(result, audio)
        note = json.loads(geo.recipe(geiru, mode))
        note["redraw"] = dict(steps=steps, redraw=count, lora=upscale_lora,
                              strength=strength, use_on_steps=use_on_steps)
        out["obvpm_geiru"] = json.dumps(note)
        return io.NodeOutput(out)
