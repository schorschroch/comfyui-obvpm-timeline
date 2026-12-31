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

    def set_model_unet_function_wrapper(self, wrapper):
        self.model_options["model_function_wrapper"] = wrapper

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
    def pins(self, raw, role="extend", **kwargs):
        with patch.object(na.compat, "require"), patch.object(
                na.nodes_load, "verified_bundle_or_none", side_effect=bundle):
            specs, *_ = na.H3Timeline().emit(
                sequence="a.mp4\n~ 12\nb.mp4",
                pin_state=json.dumps(dict(dict(role=role, source="b.mp4", window="39"), **kwargs)),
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

    def test_scope_and_guides(self):
        raw = json.dumps(dict(preset="Geiru Default", scope="All masked joins"))
        self.assertNotIn("geiru", self.pins(raw, "prepend", mode="guide")[0])
        self.assertNotIn("geiru", self.pins(raw, "bridge", source2="a.mp4", mode2="guide")[0])
        self.assertEqual(self.pins(raw, "prepend")[0]["geiru"]["reference"], "b.mp4")
        self.assertEqual(self.pins(raw, "bridge", source2="a.mp4")[0]["geiru"]["reference"], "a.mp4")
        for invalid in (-1, 51, 2.5):
            with self.assertRaises(ValueError):
                geo.settings(json.dumps(dict(preset="Custom", front=invalid)))

    @unittest.skipUnless((ROOT.parent / "geiru_context_suite").is_dir(), "optional Geiru suite")
    def test_stage_three(self):
        import comfy.utils
        suite = types.ModuleType("timeline_stage_three_suite")
        suite.__path__ = [str(ROOT.parent / "geiru_context_suite")]
        sys.modules[suite.__name__] = suite
        from timeline_stage_three_suite import geiru_motion_context_adapter as adapter
        for role, src, dest, cap in [("prepend", "b.mp4", None, False),
                                     ("bridge", "a.mp4", "b.mp4", False),
                                     ("bridge", "b.mp4", "a.mp4", True),
                                     ("extend", "b.mp4", None, True)]:
            with self.subTest(role=role, cap=cap):
                raw = json.dumps(dict(preset="Custom", scope="All masked joins",
                                      front=1, back=2, capstone="On" if cap else "Off",
                                      fade="ethanfel", reference="a.mp4"))
                pins = self.pins(raw, role, source=src, source2=dest)
                config = pins[0]["geiru"]
                if cap:
                    config["tail"].fill_(9)
                base = pack_av(torch.zeros(1, 24, 42, 2, 2), torch.ones(1, 32, 2, 235))
                latent = nodes_masked.apply_masked_pins(base, pins)
                orig, audio = unpack_av(latent)
                with patch.object(geo, "_adapter", return_value=adapter):
                    model, out = geo.H3TimelineGeiruProtection.execute(Model(), latent, pins).result
                v, a = unpack_av(out)
                self.assertTrue(torch.equal(a, audio))
                self.assertEqual(v[:, :, 0].mean(), 0 if role == "prepend" else 3)
                packed, shapes = comfy.utils.pack_latents([v, a])
                mask, _ = comfy.utils.pack_latents(out["noise_mask"].unbind())
                actual = model.wrappers["geiru_mc_adapter_pass"](
                    lambda *args, **kw: args[4], None, packed, None, None, mask, latent_shapes=shapes)
                vm, am = comfy.utils.unpack_latents(actual, shapes)
                self.assertTrue(torch.equal(am, out["noise_mask"].unbind()[1]))
                if role != "extend":
                    self.assertAlmostEqual(vm[0, 0, -12, 0, 0].item(), .4)
                    self.assertEqual(vm[0, 0, -1, 0, 0], 1)
                if role != "prepend":
                    self.assertEqual(vm[0, 0, 1, 0, 0], 1)
                    self.assertEqual(vm[0, 0, 11, 0, 0], 0)
                wrapper = model.model_options["model_function_wrapper"]
                sigmas = torch.tensor([1., .7, .3, 0.])
                for step in (0, 1, 2):
                    def run(x, t, **c):
                        vv, aa = comfy.utils.unpack_latents(x, c["latent_shapes"])
                        expected = orig if step == 0 else v
                        self.assertTrue(torch.equal(vv[:, :, 0], expected[:, :, 0]))
                        tack = step >= 2 and (role == "prepend" or cap)
                        self.assertEqual(vv.shape[2], 42 + int(tack))
                        if tack:
                            self.assertEqual(vv[:, :, -1].mean(), 9 if cap else 3)
                        self.assertTrue(torch.equal(aa, audio))
                        return x
                    result = wrapper(run, dict(input=packed, timestep=sigmas[step:step+1],
                                     c=dict(latent_shapes=shapes, denoise_mask=vm,
                                            transformer_options=dict(sample_sigmas=sigmas))))
                    self.assertEqual(result.shape, packed.shape)
                x0 = dict(out, **pack_av(torch.ones_like(v), a))
                restored, = geo.H3TimelineGeiruRestore.execute(x0, pins).result
                clean, sound = unpack_av(restored)
                self.assertTrue(torch.equal(sound, audio))
                self.assertEqual(clean[:, :, 18].mean(), 1)
                if role != "prepend":
                    self.assertTrue(torch.equal(clean[:, :, :12], orig[:, :, :12]))
                if role != "extend":
                    self.assertEqual(clean[:, :, -12].mean(), 1)
                    self.assertTrue(torch.equal(clean[:, :, -1], orig[:, :, -1]))

    def test_workflow(self):
        w = json.loads((ROOT / "workflows/H3_obvpm_P10_TimelineDirector.json").read_text("utf8"))
        nodes = {n["id"]: n for n in w["nodes"]}
        for link, src, slot, dst, port, kind, *_ in w["links"]:
            if {src, dst} & {1631, 1632}:
                self.assertIn(link, nodes[src]["outputs"][slot]["links"])
                self.assertEqual(link, nodes[dst]["inputs"][port]["link"])


class AdvancedTests(unittest.TestCase):
    def test_metadata_roundtrip(self):
        import tempfile
        from timeline_geiru_test import nodes_save as save
        raw = json.dumps(dict(preset="Custom", fade="ease", front=2, nonce="abc", action="rewind"))
        latent = pack_av(torch.zeros(1, 24, 2, 4, 4), torch.zeros(1, 32, 2, 8))
        _, latent = geo.H3TimelineGeiruProtection.execute(Model(), latent, [], raw).result
        with tempfile.TemporaryDirectory() as folder, patch.object(
                na.folder_paths, "get_output_directory", return_value=folder):
            save.H3SaveVideoWithMCtx().save(torch.zeros(5, 64, 64, 3), latent, "", "test", 19,
                                           save_conditioning=False)
            path, = Path(folder).glob("*.mctx.safetensors")
            note = json.loads(na.mctx.read_header(path)["obvpm_geiru"])
            self.assertEqual(note["settings"], dict(preset="Custom", fade="ease", front=2))

    def test_lazy(self):
        from timeline_geiru_test import nodes_geiru_upscale as up
        node = up.H3TimelineGeiruUpscale
        self.assertEqual(node.check_lazy_status("{}"), ["original"])
        self.assertIs(node.execute("{}", original=self).result[0], self)
        for mode, port in [(up.CLIPS, "clip_model"), (up.JOINT, "joint_model")]:
            need = node.check_lazy_status(json.dumps(dict(upscale=mode)))
            self.assertIn(port, need)
            self.assertNotIn("original", need)

    def test_raw_director_output(self):
        raw = {"obvpm_geiru": geo.recipe("{}", "Window Director")}
        self.assertIs(geo.H3TimelineGeiruRestore.execute({}, [], raw).result[0], raw)
        with self.assertRaises(ValueError):
            geo.H3TimelineGeiruProtection.execute(Model(), {}, [{}], '{"windows":"Hybrid Windows"}')

    @unittest.skipUnless((ROOT.parent / "geiru_context_suite").is_dir(), "optional Geiru suite")
    def test_windows(self):
        suite = types.ModuleType("timeline_windows_suite")
        suite.__path__ = [str(ROOT.parent / "geiru_context_suite")]
        sys.modules[suite.__name__] = suite
        from timeline_windows_suite import clown_hybrid_windows as hw, window_director as wd
        registry = {**hw.NODE_CLASS_MAPPINGS, **wd.NODE_CLASS_MAPPINGS}
        model = Model()
        model.model = types.SimpleNamespace(map_context_window_to_modalities=True,
                                            _window_payload=True, _denoise_mask_values=True)
        latent = pack_av(torch.zeros(1, 24, 77, 2, 2), torch.ones(1, 32, 2, 433))
        with patch.object(geo, "suite_node", side_effect=registry.get):
            for mode in ("Hybrid Windows", "Window Director"):
                raw = json.dumps(dict(preset="Geiru Default", windows=mode, action="approve",
                                      target=2, run="test1"))
                patched = geo.long_model(model, latent, raw)
                h = patched.model_options["context_handler"]
                self.assertEqual(h.switch_step, 6)
                self.assertEqual(h.context_noise, 1)
                self.assertTrue(h.finished_handoff)
                if mode == "Window Director":
                    self.assertEqual(patched.model_options["geiru_window_director"]["action"], "approve")
            self.assertFalse(model.model_options)
            with self.assertRaises(ValueError):
                geo.long_model(model, latent, '{"windows":"Window Director","run":"../bad","action":"approve"}')

    def test_clip_overlap(self):
        from timeline_geiru_test import nodes_geiru_upscale as up
        table = dict(owners=[0]*20+[1]*22, spans=[(0,22),(10,32)], conds=["first","second"])
        video, audio = torch.zeros(1,24,42,2,2), torch.ones(1,32,2,235)
        cfg = geo.protection_args(geo.settings('{"preset":"Geiru Default"}'))
        key = torch.full_like(video[:,:,:1], 6)
        def redraw(model, cond, v, a, i, overlap, held, orig, prot, back, tiles, budget):
            if i == 2:
                self.assertEqual(cond, "second")
                self.assertEqual(overlap, 10)
                self.assertEqual(orig.mean(), 1)
                self.assertEqual(held[:,:,0].mean(), 6)
                self.assertEqual(held[:,:,1:].mean(), 1)
            return v+i
        result = up._clips(redraw, None, video, audio, table, [None,(cfg,key,key)], True, 60000)
        self.assertEqual(result[:,:,:20].mean(), 1)
        self.assertEqual(result[:,:,20:].mean(), 2)

    @unittest.skipUnless((ROOT.parent / "geiru_context_suite").is_dir(), "optional Geiru suite")
    def test_geiru_redraw(self):
        from timeline_geiru_test import nodes_geiru_upscale as up
        suite = types.ModuleType("timeline_upscale_suite")
        suite.__path__ = [str(ROOT.parent / "geiru_context_suite")]
        sys.modules[suite.__name__] = suite
        from timeline_upscale_suite import geiru_upscale as gu, geiru_motion_context_adapter as adapter
        import comfy.samplers
        video, audio = torch.zeros(1,24,42,16,16), torch.ones(1,32,2,235)
        cfg = geo.protection_args(geo.settings('{"preset":"Geiru Default"}'))
        key = video[:,:,:1]+6
        cond = [[torch.zeros(1), {}]]
        table = dict(owners=[0]*20+[1]*22, spans=[(0,22),(10,32)], conds=[cond,cond])
        def sample(model, cond, v, audio, mask, noise, anoise, sampler, sigmas, seed):
            return v + 1
        with patch.object(geo, "suite_node", return_value=gu.GeiruUpscale), patch.object(
                geo, "_adapter", return_value=adapter), patch.object(gu, "_sample", side_effect=sample), patch.object(
                comfy.samplers, "calculate_sigmas", return_value=torch.linspace(1,0,11)), patch.object(
                gu.comfy.model_management, "unload_model_and_clones"), patch.object(
                up, "_plans", return_value=[(cfg,key,key)]*2):
            for mode in (up.JOINT, up.CLIPS):
                out, = up.H3TimelineGeiruUpscale.execute(
                    json.dumps(dict(upscale=mode)), upscaled=pack_av(video,audio),
                    joint_model=Model(), clip_model=Model(), seed=42, amount=0.3,
                    engine=dict(steps=10, sampler="euler", scheduler="simple"),
                    conditioning=[[torch.zeros(1), {up.joint.COND_KEY: table}]]).result
                v, a = unpack_av(out)
                self.assertEqual(v.shape, video.shape)
                self.assertTrue(torch.equal(a,audio))
                self.assertEqual(json.loads(out["obvpm_geiru"])["redraw"]["redraw"], 3)
