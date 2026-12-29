"""Timeline -> Apply Pins -> Geiru -> x0 restoration on small CPU tensors."""
import copy
import json
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import patch

import torch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT.parents[1]))
pack = types.ModuleType("timeline_geiru_test")
pack.__path__ = [str(ROOT)]
sys.modules[pack.__name__] = pack
from timeline_geiru_test import nodes_assemble as na, nodes_geiru as geo, nodes_pins, nodes_masked
from timeline_geiru_test.avpack import pack_av, unpack_av


class Attention:
    qkv_proj = True

    def forward(self):
        raise AssertionError("no inference")


class Model:
    def __init__(self):
        self.model_options = {}
        self.object_patches = {}
        self.wrappers = {}

    def clone(self):
        return copy.deepcopy(self)

    def add_wrapper_with_key(self, kind, key, fn):
        self.wrappers[key] = fn

    def get_model_object(self, name):
        return types.SimpleNamespace(blocks=[types.SimpleNamespace(attn=Attention()) for _ in range(50)])

    def add_object_patch(self, name, fn):
        self.object_patches[name] = fn


def bundle(clip):
    v = torch.full((1, 24, 27, 2, 2), 3. if clip == "a.mp4" else 7.)
    return na.mctx.make_mctx(clip, v, torch.zeros(1, 32, 2, 150),
                            {"delivered_frames": 90}, clip=clip)


class GeiruTests(unittest.TestCase):
    def pins(self, raw, role="extend"):
        with patch.object(na.compat, "require"), patch.object(
                na.nodes_load, "verified_bundle_or_none", side_effect=bundle):
            specs, *_ = na.H3Timeline().emit(
                sequence="a.mp4\n~ 12\nb.mp4",
                pin_state=json.dumps(dict(role=role, source="b.mp4", window="39")),
                geiru_settings=raw)
            return nodes_pins._prepare_pins(specs, True)

    def test_original_and_prepend(self):
        for pins in ([], self.pins(""), self.pins('{"preset":"Geiru Default"}', "prepend")):
            model, latent = Model(), {}
            self.assertEqual(geo.H3TimelineGeiruProtection.execute(model, latent, pins).result,
                             (model, latent))
            self.assertIs(geo.H3TimelineGeiruRestore.execute(latent, pins).result[0], latent)

    def test_reference(self):
        self.assertEqual(self.pins('{"preset":"Geiru Default"}')[0]["geiru"]["reference"], "a.mp4")
        pin = self.pins('{"preset":"Custom","reference":"b.mp4"}')[0]
        self.assertEqual(pin["geiru"]["key"].mean(), 7)
        self.assertNotIn("geiru", pin["spec"])
        with self.assertRaises(ValueError):
            self.pins('{"preset":"Custom","reference":"gone.mp4"}')
        with self.assertRaises(ValueError):
            geo.settings('{"preset":"Custom","noise":2}')

    def test_missing_suite(self):
        with patch.dict(sys.modules, nodes=types.SimpleNamespace(NODE_CLASS_MAPPINGS={})):
            with self.assertRaisesRegex(RuntimeError, "Geiru Context Suite"):
                geo.H3TimelineGeiruProtection.execute(Model(), {}, self.pins('{"preset":"Geiru Default"}'))

    def test_custom_blocks(self):
        custom = geo.settings('{"preset":"Custom","blocks":"1-3, 5"}')
        self.assertEqual(custom["blocks"], "1-3, 5")
        with self.assertRaises(ValueError):
            geo.settings('{"preset":"Custom","blocks":"1-51"}')

    def test_skip_hidden_head(self):
        parent = bundle("b.mp4")
        parent["meta"].update(pinned_head_frames=39, delivered_frames=51)
        parent["video_latent"][:, :, :15] = -1
        spec = {"source": parent}
        geo.attach(spec, ["b.mp4"], {})
        self.assertEqual(spec["geiru"]["key"].mean(), 7)

    def test_schema(self):
        for node in (geo.H3TimelineGeiruProtection, geo.H3TimelineGeiruRestore):
            self.assertEqual(node.GET_NODE_INFO_V1()["name"], node.__name__)
            self.assertEqual(node.INPUT_TYPES()["required"]["pins"][0], "OBVPM_H3_PINS")

    @unittest.skipUnless((ROOT.parent / "geiru_context_suite").is_dir(), "optional Geiru suite")
    def test_installed_suite(self):
        suite = types.ModuleType("timeline_test_suite")
        suite.__path__ = [str(ROOT.parent / "geiru_context_suite")]
        sys.modules[suite.__name__] = suite
        from timeline_test_suite import geiru_motion_context_adapter as adapter
        registry = types.SimpleNamespace(NODE_CLASS_MAPPINGS=adapter.NODE_CLASS_MAPPINGS)
        for fade in ("linear", "ease", "ethanfel"):
            pins = self.pins(json.dumps(dict(preset="Custom", fade=fade)))
            latent = nodes_masked.apply_masked_pins(
                pack_av(torch.zeros(1, 24, 27, 2, 2), torch.ones(1, 32, 2, 150)), pins)
            model = Model()
            with patch.dict(sys.modules, nodes=registry):
                patched, out = geo.H3TimelineGeiruProtection.execute(model, latent, pins).result
            self.assertFalse(model.object_patches)
            self.assertIn("diffusion_model.blocks.31.attn.forward", patched.object_patches)
            self.assertIn("geiru_mc_adapter_pass", patched.wrappers)
            self.assertEqual("denoise_mask_function" in patched.model_options, fade == "ethanfel")
            import comfy.utils
            video, audio = unpack_av(out)
            samples, shapes = comfy.utils.pack_latents([video, audio])
            mask, _ = comfy.utils.pack_latents(out["noise_mask"].unbind())
            def sample(*args, **kwargs):
                return args[4]
            actual = patched.wrappers["geiru_mc_adapter_pass"](
                sample, None, samples, None, None, mask, latent_shapes=shapes)
            vm, am = comfy.utils.unpack_latents(actual, shapes)
            self.assertEqual(vm[0, 0, 1, 0, 0], 1)
            self.assertEqual(vm[0, 0, 11, 0, 0], 0)
            self.assertTrue(torch.equal(am, out["noise_mask"].unbind()[1]))
            self.assertEqual(video[:, :, 0].mean(), 3)
            self.assertEqual(unpack_av(latent)[0][:, :, 0].mean(), 7)
            x0 = dict(out, **pack_av(torch.ones_like(video), audio))
            restored, = geo.H3TimelineGeiruRestore.execute(x0, pins).result
            v, a = unpack_av(restored)
            self.assertTrue(torch.equal(v[:, :, :12], pins[0]["video"]))
            self.assertEqual(v[:, :, 12:].mean(), 1)
            self.assertTrue(torch.equal(a, unpack_av(latent)[1]))

    def test_workflow(self):
        w = json.loads((ROOT / "workflows/h3_obvpm_timeline_geiru_v001.json").read_text("utf8"))
        nodes = {n["id"]: n for n in w["nodes"]}
        for link, src, slot, dst, port, kind, *_ in w["links"]:
            if {src, dst} & {1631, 1632}:
                self.assertIn(link, nodes[src]["outputs"][slot]["links"])
                self.assertEqual(link, nodes[dst]["inputs"][port]["link"])
