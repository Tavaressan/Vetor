import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

from scene_spec import validate_spec  # noqa: E402

EXAMPLE = os.path.join(os.path.dirname(os.path.dirname(HERE)), "examples", "lantern.json")


def minimal(**overrides):
    spec = {
        "version": 1,
        "objects": [{"name": "box", "primitive": "cube", "size": 1}],
    }
    spec.update(overrides)
    return spec


class SceneSpecTest(unittest.TestCase):
    def test_bundled_example_is_valid(self):
        with open(EXAMPLE, encoding="utf-8") as handle:
            self.assertEqual(validate_spec(json.load(handle)), [])

    def test_minimal_spec_is_valid(self):
        self.assertEqual(validate_spec(minimal()), [])

    def test_rejects_wrong_version_and_unknown_keys(self):
        errors = validate_spec(minimal(version=2, script="import os"))
        self.assertTrue(any("version" in e for e in errors))
        self.assertTrue(any("spec.script" in e for e in errors))

    def test_rejects_unknown_primitive_and_bad_dimensions(self):
        errors = validate_spec(minimal(objects=[
            {"name": "a", "primitive": "torus"},
            {"name": "b", "primitive": "cube", "size": -1},
            {"name": "c", "primitive": "uv_sphere", "segments": 2},
            {"name": "d", "primitive": "cylinder", "radius": 0.1, "location": [0, 0]},
        ]))
        self.assertEqual(len(errors), 4, errors)

    def test_cone_may_close_at_the_top(self):
        spec = minimal(objects=[{"name": "tip", "primitive": "cone", "radius_top": 0}])
        self.assertEqual(validate_spec(spec), [])

    def test_names_must_be_stable_and_unique(self):
        errors = validate_spec(minimal(objects=[
            {"name": "Cube.001", "primitive": "cube"},
            {"name": "box", "primitive": "cube"},
            {"name": "box", "primitive": "cube"},
        ]))
        self.assertEqual(len(errors), 2, errors)

    def test_material_references_must_exist_and_values_in_range(self):
        errors = validate_spec(minimal(
            materials=[{"name": "m", "base_color": [1.5, 0, 0], "roughness": 2}],
            objects=[{"name": "box", "primitive": "cube", "material": "other"}],
        ))
        self.assertEqual(len(errors), 3, errors)

    def test_lights_and_camera(self):
        errors = validate_spec(minimal(
            lights=[{"name": "sun", "type": "LASER"}],
            camera={"name": "box", "location": [1, 1, 1], "lens": 0},
        ))
        self.assertEqual(len(errors), 3, errors)

    def test_empty_objects_and_non_object_spec(self):
        self.assertTrue(validate_spec(minimal(objects=[])))
        self.assertEqual(validate_spec([]), ["the spec must be a JSON object"])


if __name__ == "__main__":
    unittest.main()
