"""Build a scene from a JSON spec (3d.scene.edit) and save it as a new .blend.

Usage:
  blender --background --factory-startup --python-exit-code 1 \
    --python build_scene.py -- --spec scene.json --output out.blend [--overwrite]

Starts from an empty factory scene, so the result depends only on the spec and
the Blender version. An existing --output is never replaced without
--overwrite, and with it a timestamped backup is written first.
"""

import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bmesh  # noqa: E402
import bpy  # noqa: E402
from mathutils import Euler, Vector  # noqa: E402

from scene_spec import validate_spec  # noqa: E402
from vetor_blender_common import (  # noqa: E402
    EXIT_USAGE,
    ScriptError,
    check_version,
    parse_options,
    prepare_output,
    require_input,
    run,
    script_args,
)


def _mesh(obj_spec):
    primitive = obj_spec["primitive"]
    bm = bmesh.new()
    try:
        if primitive == "cube":
            bmesh.ops.create_cube(bm, size=obj_spec.get("size", 1.0))
        elif primitive == "plane":
            half = obj_spec.get("size", 1.0) / 2
            bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=half)
        elif primitive == "uv_sphere":
            bmesh.ops.create_uvsphere(
                bm,
                u_segments=obj_spec.get("segments", 32),
                v_segments=obj_spec.get("rings", 16),
                radius=obj_spec.get("radius", 0.5),
            )
        else:  # cylinder, cone
            radius = obj_spec.get("radius", 0.5)
            top = obj_spec.get("radius_top", 0.0 if primitive == "cone" else radius)
            bmesh.ops.create_cone(
                bm,
                cap_ends=True,
                cap_tris=False,
                segments=obj_spec.get("segments", 32),
                radius1=radius,
                radius2=top,
                depth=obj_spec.get("depth", 1.0),
            )
        mesh = bpy.data.meshes.new(obj_spec["name"])
        bm.to_mesh(mesh)
        return mesh
    finally:
        bm.free()


def _material(spec):
    material = bpy.data.materials.new(spec["name"])
    if hasattr(material, "use_nodes") and not material.use_nodes:
        material.use_nodes = True
    tree = material.node_tree
    bsdf = next((n for n in tree.nodes if n.type == "BSDF_PRINCIPLED"), None) if tree else None
    color = spec.get("base_color", [0.8, 0.8, 0.8])
    if bsdf is not None:
        bsdf.inputs["Base Color"].default_value = (*color, 1.0)
        bsdf.inputs["Roughness"].default_value = spec.get("roughness", 0.5)
        bsdf.inputs["Metallic"].default_value = spec.get("metallic", 0.0)
    material.diffuse_color = (*color, 1.0)
    return material


def _collection(scene, name, cache):
    if name is None:
        return scene.collection
    if name not in cache:
        collection = bpy.data.collections.new(name)
        scene.collection.children.link(collection)
        cache[name] = collection
    return cache[name]


def _rotation(degrees):
    return Euler([math.radians(v) for v in degrees], "XYZ")


def main():
    options = parse_options(script_args(), flags=("--overwrite",),
                            options=("--spec", "--output"))
    version = check_version(bpy.app.version)
    spec_path = require_input(options["spec"], ".json")
    if not options["output"] or not options["output"].lower().endswith(".blend"):
        raise ScriptError("--output deve terminar em .blend", EXIT_USAGE)
    with open(spec_path, encoding="utf-8") as handle:
        try:
            spec = json.load(handle)
        except json.JSONDecodeError as error:
            raise ScriptError("spec não é JSON válido: %s" % error, EXIT_USAGE)
    errors = validate_spec(spec)
    if errors:
        raise ScriptError("spec inválido: " + "; ".join(errors), EXIT_USAGE)
    backup = prepare_output(options["output"], overwrite=options["overwrite"])

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0

    materials = {m["name"]: _material(m) for m in spec.get("materials", [])}
    collections = {}
    for obj_spec in spec["objects"]:
        obj = bpy.data.objects.new(obj_spec["name"], _mesh(obj_spec))
        obj.location = obj_spec.get("location", [0, 0, 0])
        obj.rotation_euler = _rotation(obj_spec.get("rotation_deg", [0, 0, 0]))
        obj.scale = obj_spec.get("scale", [1, 1, 1])
        if "material" in obj_spec:
            obj.data.materials.append(materials[obj_spec["material"]])
        _collection(scene, obj_spec.get("collection"), collections).objects.link(obj)

    for light_spec in spec.get("lights", []):
        data = bpy.data.lights.new(light_spec["name"], type=light_spec["type"])
        data.energy = light_spec.get("energy", 1000.0 if light_spec["type"] != "SUN" else 3.0)
        if "color" in light_spec:
            data.color = light_spec["color"]
        obj = bpy.data.objects.new(light_spec["name"], data)
        obj.location = light_spec.get("location", [0, 0, 5])
        obj.rotation_euler = _rotation(light_spec.get("rotation_deg", [0, 0, 0]))
        scene.collection.objects.link(obj)

    camera_spec = spec.get("camera")
    if camera_spec:
        data = bpy.data.cameras.new(camera_spec["name"])
        data.lens = camera_spec.get("lens", 50.0)
        camera = bpy.data.objects.new(camera_spec["name"], data)
        camera.location = camera_spec["location"]
        target = Vector(camera_spec.get("look_at", [0, 0, 0]))
        camera.rotation_euler = (target - camera.location).to_track_quat("-Z", "Y").to_euler()
        scene.collection.objects.link(camera)
        scene.camera = camera

    output = os.path.abspath(options["output"])
    bpy.ops.wm.save_as_mainfile(filepath=output, check_existing=False)
    return {
        "operation": "3d.scene.edit",
        "blender_version": ".".join(map(str, version)),
        "output": options["output"],
        "backup": os.path.basename(backup) if backup else None,
        "objects": len(spec["objects"]),
        "materials": len(materials),
        "lights": len(spec.get("lights", [])),
        "camera": camera_spec["name"] if camera_spec else None,
    }


run(main)
