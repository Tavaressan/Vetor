import io
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from vetor_blender_common import (  # noqa: E402
    EXIT_INCOMPATIBLE,
    EXIT_USAGE,
    ScriptError,
    check_version,
    emit,
    parse_options,
    parse_result,
    prepare_output,
    require_input,
    script_args,
)


class ScriptArgsTest(unittest.TestCase):
    def test_only_arguments_after_double_dash(self):
        argv = ["blender", "--background", "--python", "x.py", "--", "--blend", "a.blend"]
        self.assertEqual(script_args(argv), ["--blend", "a.blend"])
        self.assertEqual(script_args(["blender", "--background"]), [])

    def test_parse_options_flags_and_values(self):
        parsed = parse_options(["--overwrite", "--output", "a.glb"],
                               flags=("--overwrite",), options=("--output", "--blend"))
        self.assertEqual(parsed, {"overwrite": True, "output": "a.glb", "blend": None})

    def test_unknown_and_missing_values_are_usage_errors(self):
        with self.assertRaises(ScriptError) as ctx:
            parse_options(["--bogus"], options=("--output",))
        self.assertEqual(ctx.exception.exit_code, EXIT_USAGE)
        with self.assertRaises(ScriptError):
            parse_options(["--output"], options=("--output",))
        with self.assertRaises(ScriptError):
            parse_options(["--output", "--overwrite"], flags=("--overwrite",),
                          options=("--output",))


class VersionTest(unittest.TestCase):
    def test_minimum_is_enforced_not_assumed(self):
        self.assertEqual(check_version((4, 2, 0)), (4, 2, 0))
        self.assertEqual(check_version((5, 3, 1, "release")), (5, 3, 1))
        with self.assertRaises(ScriptError) as ctx:
            check_version((4, 1, 9))
        self.assertEqual(ctx.exception.exit_code, EXIT_INCOMPATIBLE)


class OutputPolicyTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.root = self.dir.name

    def tearDown(self):
        self.dir.cleanup()

    def test_new_file_needs_existing_parent(self):
        self.assertIsNone(prepare_output(os.path.join(self.root, "new.glb")))
        with self.assertRaises(ScriptError):
            prepare_output(os.path.join(self.root, "missing", "new.glb"))

    def test_existing_file_is_never_overwritten_without_flag(self):
        path = os.path.join(self.root, "asset.glb")
        with open(path, "w") as handle:
            handle.write("original")
        with self.assertRaises(ScriptError) as ctx:
            prepare_output(path)
        self.assertIn("--overwrite", str(ctx.exception))
        with open(path) as handle:
            self.assertEqual(handle.read(), "original")

    def test_overwrite_makes_a_backup_first(self):
        path = os.path.join(self.root, "asset.glb")
        with open(path, "w") as handle:
            handle.write("original")
        backup = prepare_output(path, overwrite=True, backup_suffix="20261208-120000")
        self.assertEqual(backup, path + ".20261208-120000.bak")
        with open(backup) as handle:
            self.assertEqual(handle.read(), "original")

    def test_directory_as_output_is_rejected(self):
        with self.assertRaises(ScriptError):
            prepare_output(self.root)

    def test_require_input_checks_existence_and_extension(self):
        path = os.path.join(self.root, "scene.blend")
        open(path, "w").close()
        self.assertEqual(require_input(path, ".blend"), os.path.abspath(path))
        with self.assertRaises(ScriptError):
            require_input(path, ".glb")
        with self.assertRaises(ScriptError):
            require_input(os.path.join(self.root, "nope.blend"))


class ResultLineTest(unittest.TestCase):
    def test_result_line_is_found_among_blender_noise(self):
        stream = io.StringIO()
        stream.write("Blender 5.3.1\nRead prefs: ...\n")
        emit({"ok": True, "operation": "3d.scene.inspect"}, stream)
        stream.write("Blender quit\n")
        self.assertEqual(parse_result(stream.getvalue()),
                         {"ok": True, "operation": "3d.scene.inspect"})
        self.assertIsNone(parse_result("Blender 5.3.1\n"))

    def test_result_is_single_line_json(self):
        stream = io.StringIO()
        emit({"text": "a\nb"}, stream)
        line = stream.getvalue()
        self.assertEqual(line.count("\n"), 1)
        self.assertEqual(json.loads(line.split(" ", 1)[1]), {"text": "a\nb"})


if __name__ == "__main__":
    unittest.main()
