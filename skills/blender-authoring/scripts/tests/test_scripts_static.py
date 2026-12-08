"""Static checks of the bpy scripts, runnable without Blender."""

import ast
import os
import unittest

SCRIPTS = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BPY_SCRIPTS = ["inspect_scene.py", "build_scene.py", "render_preview.py", "export_glb.py",
               "verify_operations.py"]
# Only build_scene.py may save a .blend; no script may delete files or run shell commands.
SAVE_ALLOWED = {"build_scene.py"}
FORBIDDEN_CALLS = {"remove", "unlink", "rmtree", "system", "popen", "Popen", "run", "call",
                   "check_output", "exec", "eval"}


def calls(tree):
    for node in ast.walk(tree):
        if isinstance(node, ast.Call):
            func = node.func
            if isinstance(func, ast.Attribute):
                yield func.attr, ast.unparse(func)
            elif isinstance(func, ast.Name):
                yield func.id, func.id


class StaticScriptTest(unittest.TestCase):
    def test_scripts_compile(self):
        for name in BPY_SCRIPTS:
            with open(os.path.join(SCRIPTS, name), encoding="utf-8") as handle:
                compile(handle.read(), name, "exec")

    def test_only_build_scene_saves_and_nothing_deletes_or_shells_out(self):
        for name in BPY_SCRIPTS:
            with open(os.path.join(SCRIPTS, name), encoding="utf-8") as handle:
                tree = ast.parse(handle.read())
            for attr, text in calls(tree):
                if "save_as_mainfile" in text or "save_mainfile" in text:
                    self.assertIn(name, SAVE_ALLOWED, "%s saves a .blend" % name)
                # run(main) from the common module is the entry point, not a subprocess.
                if attr in FORBIDDEN_CALLS and text != "run":
                    # bpy.data.<collection>.remove() is in-memory datablock removal, not a file.
                    self.assertTrue(text.startswith("bpy.data."), "%s calls %s" % (name, text))
            self.assertIn("run(main)", open(os.path.join(SCRIPTS, name), encoding="utf-8").read())

    def test_every_script_checks_the_blender_version(self):
        for name in BPY_SCRIPTS:
            with open(os.path.join(SCRIPTS, name), encoding="utf-8") as handle:
                self.assertIn("check_version(bpy.app.version)", handle.read(), name)


if __name__ == "__main__":
    unittest.main()
