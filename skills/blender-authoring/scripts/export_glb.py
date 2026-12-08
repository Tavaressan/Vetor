"""Export a .blend to GLB (3d.asset.export.glb). Never saves the .blend.

Usage:
  blender --background --factory-startup --python-exit-code 1 \
    --python export_glb.py -- --blend scene.blend --output asset.glb \
    [--selection-collection NAME] [--no-apply-modifiers] [--overwrite]

Uses the bundled glTF exporter with Y up (the glTF convention).
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy  # noqa: E402

from vetor_blender_common import (  # noqa: E402
    EXIT_INCOMPATIBLE,
    EXIT_USAGE,
    ScriptError,
    check_version,
    parse_options,
    prepare_output,
    require_input,
    run,
    script_args,
)


def main():
    options = parse_options(
        script_args(),
        flags=("--overwrite", "--no-apply-modifiers"),
        options=("--blend", "--output", "--selection-collection"),
    )
    version = check_version(bpy.app.version)
    blend = require_input(options["blend"], ".blend")
    if not options["output"] or not options["output"].lower().endswith(".glb"):
        raise ScriptError("--output deve terminar em .glb", EXIT_USAGE)
    if not hasattr(bpy.types, "EXPORT_SCENE_OT_gltf"):
        raise ScriptError("o exportador glTF não está habilitado neste Blender", EXIT_INCOMPATIBLE)
    backup = prepare_output(options["output"], overwrite=options["overwrite"])

    bpy.ops.wm.open_mainfile(filepath=blend, load_ui=False)
    use_selection = False
    collection_name = options["selection_collection"]
    if collection_name:
        collection = bpy.data.collections.get(collection_name)
        if collection is None:
            raise ScriptError("coleção não encontrada: %s" % collection_name, EXIT_USAGE)
        for obj in bpy.context.scene.objects:
            obj.select_set(False)
        for obj in collection.all_objects:
            obj.select_set(True)
        use_selection = True

    result = bpy.ops.export_scene.gltf(
        filepath=os.path.abspath(options["output"]),
        export_format="GLB",
        use_selection=use_selection,
        export_yup=True,
        export_apply=not options["no_apply_modifiers"],
    )
    if "FINISHED" not in result:
        raise ScriptError("o exportador glTF não terminou: %s" % sorted(result))
    return {
        "operation": "3d.asset.export.glb",
        "blender_version": ".".join(map(str, version)),
        "output": options["output"],
        "backup": os.path.basename(backup) if backup else None,
        "bytes": os.path.getsize(os.path.abspath(options["output"])),
        "selection_collection": collection_name,
        "apply_modifiers": not options["no_apply_modifiers"],
    }


run(main)
