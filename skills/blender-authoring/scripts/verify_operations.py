"""Bounded verification probe for the Blender tool profile (ADR-003 §5.4, tier "verify").

Usage:
  blender --background --factory-startup --python-exit-code 1 \
    --python verify_operations.py

Writes no file and saves nothing. Checks, in the in-memory factory scene:
- 3d.scene.inspect: bpy imports and the scene can be enumerated;
- 3d.scene.edit: a mesh can be created, linked and removed;
- 3d.asset.export.glb: the glTF exporter operator is registered (nothing exported).
3d.render.preview is not verified here (cost and GPU dependence vary by machine).
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy  # noqa: E402

from vetor_blender_common import check_version, run  # noqa: E402

PROBE_ID = "probe:blender-verify@1"


def _check(fn):
    try:
        detail = fn()
        return {"state": "supported", "detail": detail}
    except Exception as error:  # noqa: BLE001 - the failure is the evidence
        return {"state": "unsupported", "detail": "%s: %s" % (type(error).__name__, error)}


def _inspect():
    scene = bpy.context.scene
    return "%d objects in scene %s" % (len(list(scene.objects)), scene.name)


def _edit():
    mesh = bpy.data.meshes.new("vetor-verify")
    mesh.from_pydata([(0, 0, 0), (1, 0, 0), (0, 1, 0)], [], [(0, 1, 2)])
    obj = bpy.data.objects.new("vetor-verify", mesh)
    bpy.context.scene.collection.objects.link(obj)
    linked = obj.name in bpy.context.scene.objects
    bpy.data.objects.remove(obj)
    bpy.data.meshes.remove(mesh)
    if not linked:
        raise RuntimeError("the created object did not enter the scene")
    return "mesh created and removed in memory"


def _export():
    if not hasattr(bpy.types, "EXPORT_SCENE_OT_gltf"):
        raise RuntimeError("export_scene.gltf operator not registered")
    return "export_scene.gltf operator registered"


def main():
    version = check_version(bpy.app.version)
    return {
        "probe": PROBE_ID,
        "blender_version": ".".join(map(str, version)),
        "operations": {
            "3d.scene.inspect": _check(_inspect),
            "3d.scene.edit": _check(_edit),
            "3d.asset.export.glb": _check(_export),
        },
    }


run(main)
