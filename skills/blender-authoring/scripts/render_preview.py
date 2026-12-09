"""Render a review image from the scene camera (3d.render.preview).

Usage:
  blender --background --factory-startup --python-exit-code 1 \
    --python render_preview.py -- --blend scene.blend --output review.png \
    [--resolution 512] [--samples 16] [--engine cycles|eevee|workbench] [--overwrite]

Defaults to Cycles on CPU, which works without a GPU. Never saves the .blend.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy  # noqa: E402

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


def _int(value, name, low, high):
    try:
        number = int(value)
    except (TypeError, ValueError):
        raise ScriptError("%s must be an integer" % name, EXIT_USAGE)
    if not low <= number <= high:
        raise ScriptError("%s must be between %d and %d" % (name, low, high), EXIT_USAGE)
    return number


def _eevee_engine():
    # 4.2-4.x call it BLENDER_EEVEE_NEXT; other versions BLENDER_EEVEE. Read, never assume.
    items = bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items.keys()
    for name in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
        if name in items:
            return name
    raise ScriptError("this Blender version does not expose EEVEE", EXIT_USAGE)


def main():
    options = parse_options(
        script_args(),
        flags=("--overwrite",),
        options=("--blend", "--output", "--resolution", "--samples", "--engine"),
    )
    version = check_version(bpy.app.version)
    blend = require_input(options["blend"], ".blend")
    if not options["output"] or not options["output"].lower().endswith(".png"):
        raise ScriptError("--output must end in .png", EXIT_USAGE)
    resolution = _int(options["resolution"] or 512, "--resolution", 16, 4096)
    samples = _int(options["samples"] or 16, "--samples", 1, 4096)
    engine = (options["engine"] or "cycles").lower()
    if engine not in ("cycles", "eevee", "workbench"):
        raise ScriptError("--engine must be cycles, eevee or workbench", EXIT_USAGE)
    backup = prepare_output(options["output"], overwrite=options["overwrite"])

    bpy.ops.wm.open_mainfile(filepath=blend, load_ui=False)
    scene = bpy.context.scene
    if scene.camera is None:
        raise ScriptError("the scene has no active camera", EXIT_USAGE)

    render = scene.render
    if engine == "cycles":
        render.engine = "CYCLES"
        scene.cycles.device = "CPU"
        scene.cycles.samples = samples
    elif engine == "eevee":
        render.engine = _eevee_engine()
    else:
        render.engine = "BLENDER_WORKBENCH"
    render.resolution_x = resolution
    render.resolution_y = resolution
    render.resolution_percentage = 100
    render.image_settings.file_format = "PNG"
    render.filepath = os.path.abspath(options["output"])
    bpy.ops.render.render(write_still=True)

    return {
        "operation": "3d.render.preview",
        "blender_version": ".".join(map(str, version)),
        "output": options["output"],
        "backup": os.path.basename(backup) if backup else None,
        "engine": render.engine,
        "resolution": [resolution, resolution],
        "samples": samples if engine == "cycles" else None,
        "camera": scene.camera.name,
    }


run(main)
