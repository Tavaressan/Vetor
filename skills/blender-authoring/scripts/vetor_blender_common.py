"""Shared helpers for the blender-authoring scripts.

Pure Python: nothing here imports bpy, so it is unit-testable outside Blender
(see scripts/tests/). Every script prints exactly one result line:

    VETOR_RESULT {"ok": true, ...}

Blender prints its own banner and warnings, so callers look for that prefix
instead of parsing the whole output.
"""

import json
import os
import shutil
import sys
from datetime import datetime, timezone

RESULT_PREFIX = "VETOR_RESULT "
MIN_BLENDER_VERSION = (4, 2, 0)

EXIT_OK = 0
EXIT_ERROR = 1
EXIT_USAGE = 2
EXIT_INCOMPATIBLE = 3


class ScriptError(Exception):
    """An expected failure with an exit code and a message for the user."""

    def __init__(self, message, exit_code=EXIT_ERROR):
        super().__init__(message)
        self.exit_code = exit_code


def script_args(argv=None):
    """Arguments after `--`; Blender keeps its own arguments before it."""
    argv = sys.argv if argv is None else argv
    if "--" not in argv:
        return []
    return argv[argv.index("--") + 1:]


def parse_options(args, flags=(), options=()):
    """Tiny parser: `flags` are booleans, `options` take one value.

    Returns a dict keyed by the name without dashes (dashes become underscores).
    Unknown arguments are a usage error, never ignored.
    """
    result = {name.lstrip("-").replace("-", "_"): False for name in flags}
    for name in options:
        result[name.lstrip("-").replace("-", "_")] = None
    i = 0
    while i < len(args):
        arg = args[i]
        key = arg.lstrip("-").replace("-", "_")
        if arg in flags:
            result[key] = True
        elif arg in options:
            if i + 1 >= len(args) or args[i + 1].startswith("--"):
                raise ScriptError("valor ausente para %s" % arg, EXIT_USAGE)
            result[key] = args[i + 1]
            i += 1
        else:
            raise ScriptError("argumento desconhecido: %s" % arg, EXIT_USAGE)
        i += 1
    return result


def check_version(version, minimum=MIN_BLENDER_VERSION):
    """Fails explicitly below the minimum version; never assumes compatibility."""
    found = tuple(int(part) for part in version[:3])
    if found < tuple(minimum):
        raise ScriptError(
            "Blender %s é anterior ao mínimo %s"
            % (".".join(map(str, found)), ".".join(map(str, minimum))),
            EXIT_INCOMPATIBLE,
        )
    return found


def timestamp():
    return datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")


def prepare_output(path, overwrite=False, backup_suffix=None):
    """Policy for every file a script writes.

    - The parent directory must already exist (no surprise directory trees).
    - An existing file is never overwritten without `overwrite=True`.
    - With `overwrite=True`, the existing file is first copied to
      `<path>.<timestamp>.bak`, and the backup path is returned.
    """
    if not path:
        raise ScriptError("caminho de saída ausente", EXIT_USAGE)
    absolute = os.path.abspath(path)
    parent = os.path.dirname(absolute)
    if not os.path.isdir(parent):
        raise ScriptError("diretório de saída não existe: %s" % parent, EXIT_USAGE)
    if os.path.isdir(absolute):
        raise ScriptError("a saída é um diretório: %s" % path, EXIT_USAGE)
    if not os.path.exists(absolute):
        return None
    if not overwrite:
        raise ScriptError(
            "%s já existe; use --overwrite para substituir (um backup é feito antes)" % path,
            EXIT_USAGE,
        )
    backup = "%s.%s.bak" % (absolute, backup_suffix or timestamp())
    shutil.copy2(absolute, backup)
    return backup


def require_input(path, extension=None):
    if not path:
        raise ScriptError("arquivo de entrada ausente", EXIT_USAGE)
    if not os.path.isfile(path):
        raise ScriptError("arquivo de entrada não encontrado: %s" % path, EXIT_USAGE)
    if extension and not path.lower().endswith(extension):
        raise ScriptError("esperado um arquivo %s: %s" % (extension, path), EXIT_USAGE)
    return os.path.abspath(path)


def emit(payload, stream=None):
    stream = sys.stdout if stream is None else stream
    stream.write(RESULT_PREFIX + json.dumps(payload, sort_keys=True) + "\n")
    stream.flush()


def run(main):
    """Runs `main()` -> dict, prints the result line and exits with its code.

    Use with `blender --background --factory-startup --python-exit-code 1 --python <script> -- ...`
    so that an unexpected Python error also ends Blender with a non-zero code.
    """
    try:
        payload = main()
        emit(dict({"ok": True}, **payload))
        code = EXIT_OK
    except ScriptError as error:
        emit({"ok": False, "error": str(error), "exit_code": error.exit_code})
        code = error.exit_code
    except Exception as error:  # noqa: BLE001 - reported, never swallowed
        emit({"ok": False, "error": "%s: %s" % (type(error).__name__, error),
              "exit_code": EXIT_ERROR})
        code = EXIT_ERROR
    sys.stdout.flush()
    sys.exit(code)


def parse_result(output):
    """Finds the last result line in a Blender run's stdout (used by callers and tests)."""
    for line in reversed(output.splitlines()):
        if line.startswith(RESULT_PREFIX):
            return json.loads(line[len(RESULT_PREFIX):])
    return None
