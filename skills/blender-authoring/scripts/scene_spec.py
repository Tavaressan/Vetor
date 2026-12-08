"""Validation of the scene spec consumed by build_scene.py. Pure Python, no bpy.

A spec is JSON, version 1:

{
  "version": 1,
  "materials": [{"name": "mat-stone", "base_color": [0.5, 0.5, 0.5], "roughness": 0.8,
                 "metallic": 0.0}],
  "objects": [{"name": "lantern-base", "primitive": "cube", "size": 0.6,
               "location": [0, 0, 0.15], "rotation_deg": [0, 0, 0], "scale": [1, 1, 0.5],
               "material": "mat-stone", "collection": "lantern"}],
  "lights": [{"name": "key", "type": "SUN", "energy": 3.0, "rotation_deg": [50, 0, 30]}],
  "camera": {"name": "review-cam", "location": [3, -3, 2], "look_at": [0, 0, 0.6], "lens": 50}
}

Units are meters, Blender's Z is up (the glTF exporter converts to Y up).
"""

import re

PRIMITIVES = {
    "cube": {"size"},
    "uv_sphere": {"radius", "segments", "rings"},
    "cylinder": {"radius", "depth", "segments"},
    "cone": {"radius", "radius_top", "depth", "segments"},
    "plane": {"size"},
}
LIGHT_TYPES = {"SUN", "POINT", "SPOT", "AREA"}
NAME_RE = re.compile(r"^[a-z0-9]+(?:[-_][a-z0-9]+)*$")
COMMON_OBJECT_KEYS = {"name", "primitive", "location", "rotation_deg", "scale", "material",
                      "collection"}
MAX_OBJECTS = 500
MAX_SEGMENTS = 256


def _is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _vector(errors, path, value, length=3):
    if (not isinstance(value, list) or len(value) != length
            or not all(_is_number(v) for v in value)):
        errors.append("%s deve ser uma lista de %d números" % (path, length))


def _positive(errors, path, value):
    if not _is_number(value) or value <= 0:
        errors.append("%s deve ser um número positivo" % path)


def _name(errors, path, value, seen):
    if not isinstance(value, str) or not NAME_RE.match(value):
        errors.append("%s deve ser kebab-case ou snake_case minúsculo (ex.: lantern-base)" % path)
    elif value in seen:
        errors.append("%s duplicado: %s" % (path, value))
    else:
        seen.add(value)


def _unknown_keys(errors, path, item, allowed):
    for key in sorted(set(item) - allowed):
        errors.append("%s.%s: campo desconhecido" % (path, key))


def validate_spec(spec):
    """Returns a list of error messages; empty means valid."""
    errors = []
    if not isinstance(spec, dict):
        return ["o spec deve ser um objeto JSON"]
    if spec.get("version") != 1:
        errors.append("version deve ser 1")
    _unknown_keys(errors, "spec", spec, {"version", "materials", "objects", "lights", "camera"})

    material_names = set()
    for i, material in enumerate(spec.get("materials", [])):
        path = "materials[%d]" % i
        if not isinstance(material, dict):
            errors.append("%s deve ser um objeto" % path)
            continue
        _unknown_keys(errors, path, material, {"name", "base_color", "roughness", "metallic"})
        _name(errors, path + ".name", material.get("name"), material_names)
        if "base_color" in material:
            _vector(errors, path + ".base_color", material["base_color"])
            if isinstance(material["base_color"], list) and not all(
                    _is_number(c) and 0 <= c <= 1 for c in material["base_color"]):
                errors.append("%s.base_color: componentes entre 0 e 1" % path)
        for key in ("roughness", "metallic"):
            if key in material and not (_is_number(material[key]) and 0 <= material[key] <= 1):
                errors.append("%s.%s deve estar entre 0 e 1" % (path, key))

    objects = spec.get("objects", [])
    if not isinstance(objects, list) or len(objects) == 0:
        errors.append("objects deve ser uma lista não vazia")
        objects = []
    if len(objects) > MAX_OBJECTS:
        errors.append("objects passa do limite de %d" % MAX_OBJECTS)
    names = set()
    for i, obj in enumerate(objects):
        path = "objects[%d]" % i
        if not isinstance(obj, dict):
            errors.append("%s deve ser um objeto" % path)
            continue
        primitive = obj.get("primitive")
        if primitive not in PRIMITIVES:
            errors.append("%s.primitive deve ser um de %s" % (path, ", ".join(sorted(PRIMITIVES))))
            continue
        _unknown_keys(errors, path, obj, COMMON_OBJECT_KEYS | PRIMITIVES[primitive])
        _name(errors, path + ".name", obj.get("name"), names)
        for key in ("size", "radius", "radius_top", "depth"):
            if key in obj:
                if key == "radius_top" and _is_number(obj[key]) and obj[key] == 0:
                    continue
                _positive(errors, "%s.%s" % (path, key), obj[key])
        for key in ("segments", "rings"):
            if key in obj and not (isinstance(obj[key], int) and not isinstance(obj[key], bool)
                                   and 3 <= obj[key] <= MAX_SEGMENTS):
                errors.append("%s.%s deve ser inteiro entre 3 e %d" % (path, key, MAX_SEGMENTS))
        for key in ("location", "rotation_deg", "scale"):
            if key in obj:
                _vector(errors, "%s.%s" % (path, key), obj[key])
        if "material" in obj and obj["material"] not in material_names:
            errors.append("%s.material não está em materials: %s" % (path, obj["material"]))
        if "collection" in obj:
            _name(errors, path + ".collection", obj["collection"], set())

    light_names = set()
    for i, light in enumerate(spec.get("lights", [])):
        path = "lights[%d]" % i
        if not isinstance(light, dict):
            errors.append("%s deve ser um objeto" % path)
            continue
        _unknown_keys(errors, path, light,
                      {"name", "type", "energy", "location", "rotation_deg", "color"})
        _name(errors, path + ".name", light.get("name"), light_names)
        if light.get("type") not in LIGHT_TYPES:
            errors.append("%s.type deve ser um de %s" % (path, ", ".join(sorted(LIGHT_TYPES))))
        if "energy" in light:
            _positive(errors, path + ".energy", light["energy"])
        for key in ("location", "rotation_deg", "color"):
            if key in light:
                _vector(errors, "%s.%s" % (path, key), light[key])
        if names & {light.get("name")}:
            errors.append("%s.name repete o nome de um objeto" % path)

    camera = spec.get("camera")
    if camera is not None:
        if not isinstance(camera, dict):
            errors.append("camera deve ser um objeto")
        else:
            _unknown_keys(errors, "camera", camera, {"name", "location", "look_at", "lens"})
            _name(errors, "camera.name", camera.get("name"), set())
            _vector(errors, "camera.location", camera.get("location"))
            if "look_at" in camera:
                _vector(errors, "camera.look_at", camera["look_at"])
            if "lens" in camera:
                _positive(errors, "camera.lens", camera["lens"])
            if camera.get("name") in names | light_names:
                errors.append("camera.name repete o nome de um objeto ou luz")
    return errors
