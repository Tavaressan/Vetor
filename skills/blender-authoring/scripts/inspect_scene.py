"""Inspect a scene (3d.scene.inspect). Read-only: never saves.

Usage:
  blender --background --factory-startup --python-exit-code 1 \
    --python inspect_scene.py -- [--blend scene.blend]

Without --blend, inspects the scene Blender started with.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy  # noqa: E402

from vetor_blender_common import check_version, parse_options, require_input, run, script_args  # noqa: E402,E501


def _round(values, digits=4):
    return [round(float(v), digits) for v in values]


def _triangles(obj, depsgraph):
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh()
    try:
        mesh.calc_loop_triangles()
        return len(mesh.loop_triangles)
    finally:
        evaluated.to_mesh_clear()


def _principled(material):
    tree = getattr(material, "node_tree", None)
    if tree is None:
        return None
    for node in tree.nodes:
        if node.type == "BSDF_PRINCIPLED":
            def value(name):
                socket = node.inputs.get(name)
                if socket is None or socket.is_linked:
                    return None
                raw = socket.default_value
                return _round(raw) if hasattr(raw, "__len__") else round(float(raw), 4)
            return {
                "base_color": value("Base Color"),
                "roughness": value("Roughness"),
                "metallic": value("Metallic"),
            }
    return None


def main():
    options = parse_options(script_args(), options=("--blend",))
    version = check_version(bpy.app.version)
    if options["blend"]:
        path = require_input(options["blend"], ".blend")
        bpy.ops.wm.open_mainfile(filepath=path, load_ui=False)

    scene = bpy.context.scene
    depsgraph = bpy.context.evaluated_depsgraph_get()
    objects = []
    total_triangles = 0
    for obj in sorted(scene.objects, key=lambda o: o.name):
        entry = {
            "name": obj.name,
            "type": obj.type,
            "collections": sorted(c.name for c in obj.users_collection),
            "location": _round(obj.location),
            "dimensions": _round(obj.dimensions),
            "parent": obj.parent.name if obj.parent else None,
            "materials": [slot.material.name for slot in obj.material_slots if slot.material],
            "modifiers": [m.type for m in getattr(obj, "modifiers", [])],
        }
        if obj.type == "MESH":
            entry["triangles"] = _triangles(obj, depsgraph)
            total_triangles += entry["triangles"]
        objects.append(entry)

    images = []
    for image in sorted(bpy.data.images, key=lambda i: i.name):
        if image.source != "FILE":
            continue
        filepath = image.filepath
        absolute = bpy.path.abspath(filepath) if filepath else ""
        images.append({
            "name": image.name,
            "filepath": filepath,
            "packed": image.packed_file is not None,
            "missing": bool(filepath) and image.packed_file is None
            and not os.path.isfile(absolute),
            "size": list(image.size),
        })

    return {
        "operation": "3d.scene.inspect",
        "blender_version": ".".join(map(str, version)),
        "file": os.path.basename(bpy.data.filepath) or None,
        "scene": {
            "name": scene.name,
            "frame_range": [scene.frame_start, scene.frame_end],
            "unit_system": scene.unit_settings.system,
            "unit_scale": round(scene.unit_settings.scale_length, 6),
            "render_engine": scene.render.engine,
            "camera": scene.camera.name if scene.camera else None,
        },
        "objects": objects,
        "collections": sorted(c.name for c in bpy.data.collections),
        "materials": [
            dict({"name": m.name, "users": m.users}, **({"principled": _principled(m)}
                                                         if _principled(m) else {}))
            for m in sorted(bpy.data.materials, key=lambda m: m.name)
        ],
        "images": images,
        "totals": {
            "objects": len(objects),
            "meshes": sum(1 for o in objects if o["type"] == "MESH"),
            "triangles": total_triangles,
            "materials": len(bpy.data.materials),
            "actions": len(bpy.data.actions),
        },
    }


run(main)
