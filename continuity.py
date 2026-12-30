"""Advisory H3 continuity checks. No changes to conditioning or saved frames."""
import json
import logging
import torch

_LOG = logging.getLogger("obvpm.h3")


def notify(report):
    _LOG.info("Timeline continuity: %s", report)
    try:
        from comfy_execution.utils import current_prompt_id
        from server import PromptServer
        server = PromptServer.instance
        if server.client_id:
            server.send_sync("obvpm.continuity", dict(report, prompt_id=current_prompt_id.get()),
                             server.client_id)
    except Exception:
        _LOG.debug("Continuity UI unavailable", exc_info=True)


def bridge_check(pins):
    # Compare like phases only. Every fifth H3 latent is a single frame.
    sides = {p["place"]: p.get("video") for p in pins}
    a, b = sides.get("before"), sides.get("after")
    if a is None or b is None or a.shape[3:] != b.shape[3:]:
        return {"stage": "bridge", "warning": True, "reason": "No comparable latent endpoints"}
    left = a[:, :, ::5][:, :, -1].float()
    right = b[:, :, 0].to(left)
    distance = (left - right).square().mean().sqrt().item()
    return dict(stage="bridge", distance=round(distance, 3), warning=distance >= 0.65)


def detect(images, fps):
    # Decoded RGB, after trimming. Bound extra GPU memory even on a long shot.
    frames = []
    for batch in images.split(8):
        small = torch.nn.functional.interpolate(
            batch[..., :3].permute(0, 3, 1, 2).float(), (64, 96), mode="area")
        frames.append(small.clamp(0, 1).cpu())
    if len(images) < 2:
        return dict(stage="cuts", cuts=[], frames=len(images), fps=fps, insufficient=True)
    scores = torch.cat(frames).diff(dim=0).abs().mean((1, 2, 3)) * 255
    median = scores.median().item()
    threshold = max(20., 4 * median)
    cuts = [dict(frame=i+1, seconds=round((i+1)/fps, 3), score=round(v, 2))
            for i, v in enumerate(scores.tolist()) if v >= threshold]
    return dict(stage="cuts", cuts=cuts, frames=len(images), fps=fps,
                median=round(median, 2), threshold=round(threshold, 2),
                peak=round(scores.max().item(), 2))


def review(images, pins, raw, fps):
    if not pins or not any(p.get("place") == "before" for p in pins):
        return None
    record = json.loads(raw)
    if record.get("settings", {}).get("cut_check") != "On":
        return None
    report = detect(images, fps)
    if "bridge_check" in record:
        report["bridge"] = record["bridge_check"]
    return report
