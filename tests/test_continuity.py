import json
import sys
import unittest
from pathlib import Path
import torch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import continuity as c


class ContinuityTests(unittest.TestCase):
    def test_masked_roles_and_timing(self):
        images = torch.zeros(72, 32, 32, 3)
        images[50:] = 0.6
        raw = json.dumps({"settings":{"cut_check":"On"}})
        left, right = {"place":"before"}, {"place":"after"}
        for pins in ([left], [left,right]):
            report = c.review(images,pins,raw,24)
            self.assertEqual(report["cuts"][0]["frame"],50)
            self.assertEqual(report["cuts"][0]["seconds"],2.083)
        self.assertIsNone(c.review(images,[right],raw,24))
        self.assertIsNone(c.review(images,[left],"{}",24))
        self.assertFalse(c.detect(images[:48],24)["cuts"])
        self.assertTrue(c.detect(images[:1],24)["insufficient"])

    def test_endpoints(self):
        a = torch.zeros(1,24,12,4,4)
        b = a.clone()
        pins = [dict(place="before",video=a),dict(place="after",video=b)]
        self.assertFalse(c.bridge_check(pins)["warning"])
        a[:,:,10] = 1
        self.assertTrue(c.bridge_check(pins)["warning"])
