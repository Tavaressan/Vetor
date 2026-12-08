/**
 * Static validation of glTF 2.0 / GLB assets (issue #672, operation `3d.asset.validate`).
 *
 * No dependencies, no network, no Blender. Checks structure, references and budgets that can be
 * computed from the file alone. It does not judge visual quality: that needs a render or a human.
 *
 * Usage:
 *   deno run --allow-read [--allow-run] validate-gltf.ts <asset.glb|asset.gltf> [options]
 *
 * Options:
 *   --max-bytes <n>          Budget for the file size (bytes).
 *   --max-triangles <n>      Budget for the triangle count.
 *   --max-materials <n>      Budget for the material count.
 *   --max-texture-size <n>   Budget for the largest embedded texture side (pixels).
 *   --external-validator     Also run the Khronos `gltf_validator` CLI if it is in PATH
 *                            (needs --allow-run); reported as unavailable when it is not.
 *   --json                   JSON output.
 *
 * Exit codes: 0 no failure (warnings allowed), 1 at least one failure, 2 usage error.
 */

export type CheckStatus = "pass" | "fail" | "warn" | "skipped" | "unavailable";

export interface Check {
  id: string;
  status: CheckStatus;
  message: string;
}

export interface Budgets {
  maxBytes?: number;
  maxTriangles?: number;
  maxMaterials?: number;
  maxTextureSize?: number;
}

export interface Metrics {
  bytes: number;
  container: "glb" | "gltf";
  generator?: string;
  scenes: number;
  nodes: number;
  meshes: number;
  primitives: number;
  vertices: number;
  triangles: number;
  materials: number;
  textures: number;
  images: number;
  largestTexture?: [number, number];
  animations: number;
  skins: number;
  extensionsUsed: string[];
  extensionsRequired: string[];
}

export interface ValidationReport {
  file: string;
  status: "pass" | "fail";
  checks: Check[];
  metrics?: Metrics;
  scope: string;
}

export interface ValidateOptions {
  budgets?: Budgets;
  /** Reads an external resource referenced by a .gltf; undefined when it does not exist. */
  readExternal?: (uri: string) => Uint8Array | undefined;
}

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const COMPONENT_SIZES: Record<number, number> = {
  5120: 1,
  5121: 1,
  5122: 2,
  5123: 2,
  5125: 4,
  5126: 4,
};
const TYPE_SIZES: Record<string, number> = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT2: 4,
  MAT3: 9,
  MAT4: 16,
};
const ANIMATION_PATHS = new Set(["translation", "rotation", "scale", "weights"]);

export const SCOPE =
  "Static validation: structure, references and budgets computable from the file. " +
  "It does not judge visual quality, scale in the runtime or the look of materials.";

// deno-lint-ignore no-explicit-any
type Json = any;

class Collector {
  checks: Check[] = [];
  private failures = new Map<string, string[]>();

  add(id: string, status: CheckStatus, message: string) {
    this.checks.push({ id, status, message });
  }

  /** Accumulates reference problems so a broken file yields a readable list, not hundreds. */
  problem(id: string, message: string) {
    const list = this.failures.get(id) ?? [];
    list.push(message);
    this.failures.set(id, list);
  }

  flush(id: string, passMessage: string) {
    const list = this.failures.get(id);
    if (!list) return this.add(id, "pass", passMessage);
    const shown = list.slice(0, 5).join("; ");
    this.add(id, "fail", list.length > 5 ? `${shown}; (+${list.length - 5} more)` : shown);
  }
}

function parseGlb(bytes: Uint8Array, c: Collector): { json?: Json; bin?: Uint8Array } {
  if (bytes.length < 20) {
    c.add("container", "fail", "file smaller than the GLB header (20 bytes)");
    return {};
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC) {
    c.add("container", "fail", 'GLB header without the "glTF" magic');
    return {};
  }
  const version = view.getUint32(4, true);
  if (version !== 2) {
    c.add("container", "fail", `GLB container version ${version}, expected 2`);
    return {};
  }
  const declared = view.getUint32(8, true);
  if (declared !== bytes.length) {
    c.add(
      "container",
      "fail",
      `the header declares ${declared} bytes, the file has ${bytes.length}`,
    );
    return {};
  }
  let offset = 12;
  let json: Json;
  let bin: Uint8Array | undefined;
  let index = 0;
  while (offset < bytes.length) {
    if (offset + 8 > bytes.length) {
      c.add("container", "fail", "chunk truncated at the end of the file");
      return {};
    }
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (start + length > bytes.length) {
      c.add("container", "fail", `chunk ${index} goes past the end of the file`);
      return {};
    }
    if (length % 4 !== 0) {
      c.add("container", "fail", `chunk ${index} is not 4-byte aligned`);
      return {};
    }
    const data = bytes.subarray(start, start + length);
    if (index === 0) {
      if (type !== CHUNK_JSON) {
        c.add("container", "fail", "the first chunk is not JSON");
        return {};
      }
      try {
        json = JSON.parse(new TextDecoder().decode(data).trimEnd());
      } catch (error) {
        c.add("json", "fail", `invalid JSON: ${(error as Error).message}`);
        return {};
      }
    } else if (index === 1 && type === CHUNK_BIN) {
      bin = data;
    }
    offset = start + length;
    index++;
  }
  c.add("container", "pass", `GLB 2, ${index} chunk(s)`);
  return { json, bin };
}

function isIndex(value: unknown, length: number): boolean {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) < length;
}

function arrayOf(json: Json, key: string): Json[] {
  return Array.isArray(json?.[key]) ? json[key] : [];
}

function decodeDataUri(uri: string): Uint8Array | undefined {
  const match = uri.match(/^data:[^;,]*(;base64)?,(.*)$/s);
  if (!match) return undefined;
  if (!match[1]) return new TextEncoder().encode(decodeURIComponent(match[2]));
  try {
    const binary = atob(match[2]);
    return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  } catch {
    return undefined;
  }
}

/** Width and height of a PNG or JPEG, or undefined for other formats. */
export function imageSize(bytes: Uint8Array): [number, number] | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 24 && view.getUint32(0) === 0x89504e47 && view.getUint32(12) === 0x49484452) {
    return [view.getUint32(16), view.getUint32(20)];
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) return undefined;
      const marker = bytes[offset + 1];
      const length = view.getUint16(offset + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return [view.getUint16(offset + 7), view.getUint16(offset + 5)];
      }
      offset += 2 + length;
    }
  }
  return undefined;
}

function validateDocument(
  json: Json,
  bin: Uint8Array | undefined,
  container: "glb" | "gltf",
  bytes: number,
  c: Collector,
  options: ValidateOptions,
): Metrics {
  // asset
  if (json?.asset?.version === "2.0") c.add("asset", "pass", "asset.version 2.0");
  else c.add("asset", "fail", `asset.version must be "2.0" (found: ${json?.asset?.version})`);

  const scenes = arrayOf(json, "scenes");
  const nodes = arrayOf(json, "nodes");
  const meshes = arrayOf(json, "meshes");
  const accessors = arrayOf(json, "accessors");
  const bufferViews = arrayOf(json, "bufferViews");
  const buffers = arrayOf(json, "buffers");
  const materials = arrayOf(json, "materials");
  const textures = arrayOf(json, "textures");
  const images = arrayOf(json, "images");
  const samplers = arrayOf(json, "samplers");
  const animations = arrayOf(json, "animations");
  const skins = arrayOf(json, "skins");
  const cameras = arrayOf(json, "cameras");

  // buffers and their data
  const bufferData: (Uint8Array | undefined)[] = buffers.map((buffer, i) => {
    if (!Number.isInteger(buffer?.byteLength) || buffer.byteLength < 1) {
      c.problem("buffers", `buffers[${i}].byteLength is invalid`);
      return undefined;
    }
    let data: Uint8Array | undefined;
    if (buffer.uri === undefined) {
      if (container === "glb" && i === 0) data = bin;
      if (!data) c.problem("buffers", `buffers[${i}] has no uri and there is no BIN chunk`);
    } else if (typeof buffer.uri === "string" && buffer.uri.startsWith("data:")) {
      data = decodeDataUri(buffer.uri);
      if (!data) c.problem("buffers", `buffers[${i}] has an invalid data URI`);
    } else if (typeof buffer.uri === "string") {
      data = options.readExternal?.(buffer.uri);
      if (!data) c.problem("buffers", `buffers[${i}] could not be read locally: ${buffer.uri}`);
    }
    if (data && data.length < buffer.byteLength) {
      c.problem("buffers", `buffers[${i}] has ${data.length} bytes, declares ${buffer.byteLength}`);
    }
    return data;
  });
  c.flush("buffers", `${buffers.length} buffer(s) with data present`);

  // bufferViews
  bufferViews.forEach((view, i) => {
    if (!isIndex(view?.buffer, buffers.length)) {
      return c.problem("buffer-views", `bufferViews[${i}].buffer is invalid`);
    }
    const end = (view.byteOffset ?? 0) + view.byteLength;
    if (!Number.isInteger(view.byteLength) || end > (buffers[view.buffer].byteLength ?? 0)) {
      c.problem("buffer-views", `bufferViews[${i}] goes past the end of buffer ${view.buffer}`);
    }
  });
  c.flush("buffer-views", `${bufferViews.length} bufferView(s) within their buffers`);

  // accessors
  accessors.forEach((accessor, i) => {
    const componentSize = COMPONENT_SIZES[accessor?.componentType];
    const typeSize = TYPE_SIZES[accessor?.type];
    if (!componentSize || !typeSize) {
      return c.problem("accessors", `accessors[${i}] has an invalid componentType or type`);
    }
    if (!Number.isInteger(accessor.count) || accessor.count < 1) {
      return c.problem("accessors", `accessors[${i}].count is invalid`);
    }
    if (accessor.bufferView === undefined) return; // sparse/zero-filled accessor
    if (!isIndex(accessor.bufferView, bufferViews.length)) {
      return c.problem("accessors", `accessors[${i}].bufferView is invalid`);
    }
    const view = bufferViews[accessor.bufferView];
    const elementSize = componentSize * typeSize;
    const stride = view.byteStride ?? elementSize;
    const needed = (accessor.byteOffset ?? 0) + stride * (accessor.count - 1) + elementSize;
    if (needed > view.byteLength) {
      c.problem("accessors", `accessors[${i}] reads past bufferView ${accessor.bufferView}`);
    }
  });
  c.flush("accessors", `${accessors.length} accessor(s) within their bufferViews`);

  // images and textures
  let largest: [number, number] | undefined;
  images.forEach((image, i) => {
    let data: Uint8Array | undefined;
    if (image?.bufferView !== undefined) {
      if (!isIndex(image.bufferView, bufferViews.length)) {
        return c.problem("images", `images[${i}].bufferView is invalid`);
      }
      if (!image.mimeType) c.problem("images", `images[${i}] with a bufferView requires mimeType`);
      const view = bufferViews[image.bufferView];
      const buffer = bufferData[view.buffer];
      data = buffer?.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
    } else if (typeof image?.uri === "string") {
      data = image.uri.startsWith("data:")
        ? decodeDataUri(image.uri)
        : options.readExternal?.(image.uri);
      if (!data) c.problem("images", `images[${i}] could not be read locally: ${image.uri}`);
    } else {
      c.problem("images", `images[${i}] has neither uri nor bufferView`);
    }
    const size = data ? imageSize(data) : undefined;
    if (size && (!largest || Math.max(...size) > Math.max(...largest))) largest = size;
  });
  c.flush("images", `${images.length} image(s) present`);

  textures.forEach((texture, i) => {
    const source = texture?.source ??
      Object.values(texture?.extensions ?? {}).map((e: Json) => e?.source).find((s) =>
        s !== undefined
      );
    if (source !== undefined && !isIndex(source, images.length)) {
      c.problem("textures", `textures[${i}].source is invalid`);
    }
    if (texture?.sampler !== undefined && !isIndex(texture.sampler, samplers.length)) {
      c.problem("textures", `textures[${i}].sampler is invalid`);
    }
  });
  const textureRefs = (material: Json): Json[] =>
    [
      material?.pbrMetallicRoughness?.baseColorTexture,
      material?.pbrMetallicRoughness?.metallicRoughnessTexture,
      material?.normalTexture,
      material?.occlusionTexture,
      material?.emissiveTexture,
    ].filter(Boolean);
  materials.forEach((material, i) => {
    for (const ref of textureRefs(material)) {
      if (!isIndex(ref.index, textures.length)) {
        c.problem("textures", `materials[${i}] references missing texture ${ref.index}`);
      }
    }
  });
  c.flush("textures", `${textures.length} texture(s) with valid references`);

  // meshes
  let primitives = 0;
  let vertices = 0;
  let triangles = 0;
  meshes.forEach((mesh, m) => {
    const list = Array.isArray(mesh?.primitives) ? mesh.primitives : [];
    if (list.length === 0) c.problem("meshes", `meshes[${m}] has no primitives`);
    list.forEach((primitive: Json, p: number) => {
      primitives++;
      const where = `meshes[${m}].primitives[${p}]`;
      const position = primitive?.attributes?.POSITION;
      if (!isIndex(position, accessors.length)) {
        return c.problem("meshes", `${where} has no valid POSITION`);
      }
      for (const [name, index] of Object.entries(primitive.attributes ?? {})) {
        if (!isIndex(index, accessors.length)) {
          c.problem("meshes", `${where}.attributes.${name} is invalid`);
        }
      }
      if (primitive.indices !== undefined && !isIndex(primitive.indices, accessors.length)) {
        return c.problem("meshes", `${where}.indices is invalid`);
      }
      if (primitive.material !== undefined && !isIndex(primitive.material, materials.length)) {
        c.problem("meshes", `${where}.material is invalid`);
      }
      const count = primitive.indices !== undefined
        ? accessors[primitive.indices].count
        : accessors[position].count;
      vertices += accessors[position].count;
      const mode = primitive.mode ?? 4;
      if (mode === 4) triangles += Math.floor(count / 3);
      else if (mode === 5 || mode === 6) triangles += Math.max(0, count - 2);
    });
  });
  c.flush("meshes", `${meshes.length} mesh(es), ${primitives} primitive(s)`);

  // nodes and scenes
  const parents = new Map<number, number>();
  nodes.forEach((node, i) => {
    if (node?.mesh !== undefined && !isIndex(node.mesh, meshes.length)) {
      c.problem("nodes", `nodes[${i}].mesh is invalid`);
    }
    if (node?.skin !== undefined && !isIndex(node.skin, skins.length)) {
      c.problem("nodes", `nodes[${i}].skin is invalid`);
    }
    if (node?.camera !== undefined && !isIndex(node.camera, cameras.length)) {
      c.problem("nodes", `nodes[${i}].camera is invalid`);
    }
    for (const child of node?.children ?? []) {
      if (!isIndex(child, nodes.length)) c.problem("nodes", `nodes[${i}].children has ${child}`);
      else if (parents.has(child)) c.problem("nodes", `nodes[${child}] has more than one parent`);
      else parents.set(child, i);
    }
  });
  for (const start of parents.keys()) {
    const seen = new Set<number>();
    for (let n: number | undefined = start; n !== undefined; n = parents.get(n)) {
      if (seen.has(n)) {
        c.problem("nodes", `cycle in the node hierarchy through ${start}`);
        break;
      }
      seen.add(n);
    }
  }
  scenes.forEach((scene, i) => {
    for (const root of scene?.nodes ?? []) {
      if (!isIndex(root, nodes.length)) c.problem("nodes", `scenes[${i}].nodes has ${root}`);
      else if (parents.has(root)) {
        c.problem("nodes", `scenes[${i}] uses child node ${root} as a root`);
      }
    }
  });
  if (json?.scene !== undefined && !isIndex(json.scene, scenes.length)) {
    c.problem("nodes", `default scene ${json.scene} does not exist`);
  }
  c.flush("nodes", `${nodes.length} node(s), ${scenes.length} scene(s), acyclic hierarchy`);
  if (scenes.length === 0) c.add("scene", "warn", "no scene: the runtime has nothing to display");

  // animations and skins
  animations.forEach((animation, a) => {
    const animSamplers = Array.isArray(animation?.samplers) ? animation.samplers : [];
    animSamplers.forEach((sampler: Json, s: number) => {
      if (
        !isIndex(sampler?.input, accessors.length) || !isIndex(sampler?.output, accessors.length)
      ) {
        c.problem("animations", `animations[${a}].samplers[${s}] has an invalid accessor`);
      }
    });
    (animation?.channels ?? []).forEach((channel: Json, ch: number) => {
      if (!isIndex(channel?.sampler, animSamplers.length)) {
        c.problem("animations", `animations[${a}].channels[${ch}].sampler is invalid`);
      }
      if (channel?.target?.node !== undefined && !isIndex(channel.target.node, nodes.length)) {
        c.problem("animations", `animations[${a}].channels[${ch}].target.node is invalid`);
      }
      if (!ANIMATION_PATHS.has(channel?.target?.path)) {
        c.problem("animations", `animations[${a}].channels[${ch}].target.path is invalid`);
      }
    });
  });
  skins.forEach((skin, s) => {
    for (const joint of skin?.joints ?? []) {
      if (!isIndex(joint, nodes.length)) c.problem("animations", `skins[${s}].joints has ${joint}`);
    }
  });
  c.flush("animations", `${animations.length} animation(s), ${skins.length} skin(s)`);

  // extensions
  const used: string[] = Array.isArray(json?.extensionsUsed) ? json.extensionsUsed : [];
  const required: string[] = Array.isArray(json?.extensionsRequired) ? json.extensionsRequired : [];
  const notDeclared = required.filter((e) => !used.includes(e));
  if (notDeclared.length > 0) {
    c.add("extensions", "fail", `extensionsRequired not in extensionsUsed: ${notDeclared}`);
  } else if (required.length > 0) {
    c.add(
      "extensions",
      "warn",
      `the runtime must support: ${required.join(", ")} (not verified here)`,
    );
  } else {
    c.add("extensions", "pass", used.length ? `optional extensions: ${used}` : "no extensions");
  }

  const metrics: Metrics = {
    bytes,
    container,
    ...(typeof json?.asset?.generator === "string" ? { generator: json.asset.generator } : {}),
    scenes: scenes.length,
    nodes: nodes.length,
    meshes: meshes.length,
    primitives,
    vertices,
    triangles,
    materials: materials.length,
    textures: textures.length,
    images: images.length,
    ...(largest ? { largestTexture: largest } : {}),
    animations: animations.length,
    skins: skins.length,
    extensionsUsed: used,
    extensionsRequired: required,
  };
  checkBudgets(metrics, options.budgets ?? {}, c, images.length > 0);
  return metrics;
}

function checkBudgets(metrics: Metrics, budgets: Budgets, c: Collector, hasImages: boolean) {
  const budget = (
    id: string,
    limit: number | undefined,
    value: number | undefined,
    unit: string,
  ) => {
    if (limit === undefined) {
      return c.add(id, "skipped", "no budget configured");
    }
    if (value === undefined) {
      return c.add(id, "unavailable", `could not be measured (${unit})`);
    }
    c.add(
      id,
      value <= limit ? "pass" : "fail",
      `${value} ${unit} (budget: ${limit})`,
    );
  };
  budget("budget-bytes", budgets.maxBytes, metrics.bytes, "bytes");
  budget("budget-triangles", budgets.maxTriangles, metrics.triangles, "triangles");
  budget("budget-materials", budgets.maxMaterials, metrics.materials, "materials");
  if (!hasImages && budgets.maxTextureSize !== undefined) {
    c.add("budget-texture-size", "pass", "no textures");
  } else {
    budget(
      "budget-texture-size",
      budgets.maxTextureSize,
      metrics.largestTexture ? Math.max(...metrics.largestTexture) : undefined,
      "px on the largest side (PNG/JPEG only)",
    );
  }
}

/** Validates the bytes of a .glb or .gltf file. Pure: no file system access except readExternal. */
export function validateGltf(
  file: string,
  bytes: Uint8Array,
  options: ValidateOptions = {},
): ValidationReport {
  const c = new Collector();
  const lower = file.toLowerCase();
  let json: Json;
  let bin: Uint8Array | undefined;
  let container: "glb" | "gltf";
  if (lower.endsWith(".glb")) {
    container = "glb";
    ({ json, bin } = parseGlb(bytes, c));
  } else if (lower.endsWith(".gltf")) {
    container = "gltf";
    try {
      json = JSON.parse(new TextDecoder().decode(bytes));
      c.add("container", "pass", "glTF JSON");
    } catch (error) {
      c.add("json", "fail", `invalid JSON: ${(error as Error).message}`);
    }
  } else {
    c.add("container", "fail", "the extension must be .glb or .gltf");
    return { file, status: "fail", checks: c.checks, scope: SCOPE };
  }
  if (json === undefined || json === null || typeof json !== "object") {
    if (!c.checks.some((ch) => ch.status === "fail")) {
      c.add("json", "fail", "JSON document missing or not an object");
    }
    return { file, status: "fail", checks: c.checks, scope: SCOPE };
  }
  const metrics = validateDocument(json, bin, container, bytes.length, c, options);
  const status = c.checks.some((ch) => ch.status === "fail") ? "fail" : "pass";
  return { file, status, checks: c.checks, metrics, scope: SCOPE };
}

export function formatReport(report: ValidationReport): string {
  const icon: Record<CheckStatus, string> = {
    pass: "[ok]",
    fail: "[fail]",
    warn: "[warn]",
    skipped: "[skipped]",
    unavailable: "[unavailable]",
  };
  const lines = [`${report.file}: ${report.status === "pass" ? "passed" : "failed"}`];
  for (const check of report.checks) {
    lines.push(`  ${icon[check.status]} ${check.id} — ${check.message}`);
  }
  if (report.metrics) {
    const m = report.metrics;
    lines.push(
      `  metrics: ${m.bytes} bytes, ${m.meshes} mesh(es), ${m.triangles} triangles, ` +
        `${m.vertices} vertices, ${m.materials} materials, ${m.textures} textures, ` +
        `${m.animations} animations`,
    );
  }
  lines.push(`  scope: ${report.scope}`);
  return lines.join("\n");
}

interface CliOptions {
  file?: string;
  json: boolean;
  externalValidator: boolean;
  budgets: Budgets;
}

export function parseCliArgs(args: string[]): CliOptions {
  const options: CliOptions = { json: false, externalValidator: false, budgets: {} };
  const numeric: Record<string, keyof Budgets> = {
    "--max-bytes": "maxBytes",
    "--max-triangles": "maxTriangles",
    "--max-materials": "maxMaterials",
    "--max-texture-size": "maxTextureSize",
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--json") options.json = true;
    else if (arg === "--external-validator") options.externalValidator = true;
    else if (arg in numeric) {
      const value = Number(args[++i]);
      if (!Number.isSafeInteger(value) || value < 0) {
        throw new Error(`${arg} requires a non-negative integer`);
      }
      options.budgets[numeric[arg]] = value;
    } else if (arg.startsWith("--")) throw new Error(`unknown option: ${arg}`);
    else if (options.file === undefined) options.file = arg;
    else throw new Error(`extra argument: ${arg}`);
  }
  if (!options.file) throw new Error("give the .glb or .gltf file");
  return options;
}

function findInPath(name: string): string | undefined {
  const separator = Deno.build.os === "windows" ? ";" : ":";
  const extensions = Deno.build.os === "windows" ? [".exe", ".cmd", ""] : [""];
  for (const dir of (Deno.env.get("PATH") ?? "").split(separator)) {
    for (const ext of extensions) {
      try {
        const candidate = `${dir}/${name}${ext}`;
        if (dir && Deno.statSync(candidate).isFile) return candidate;
      } catch {
        // not a candidate
      }
    }
  }
  return undefined;
}

/** Optional Khronos validator: explicit `unavailable` when absent, never a silent pass. */
export async function externalValidatorCheck(file: string): Promise<Check> {
  let executable: string | undefined;
  try {
    executable = findInPath("gltf_validator");
  } catch {
    executable = undefined;
  }
  if (!executable) {
    return {
      id: "khronos-validator",
      status: "unavailable",
      message: "gltf_validator is not in PATH; full Khronos validation was not run",
    };
  }
  try {
    const output = await new Deno.Command(executable, {
      args: [file],
      stdout: "piped",
      stderr: "piped",
      stdin: "null",
      signal: AbortSignal.timeout(60_000),
    }).output();
    const text = new TextDecoder().decode(output.stdout) + new TextDecoder().decode(output.stderr);
    const errors = text.match(/Errors:\s*(\d+)/i)?.[1];
    if (output.code === 0 && (errors === undefined || errors === "0")) {
      return {
        id: "khronos-validator",
        status: "pass",
        message: "gltf_validator reported no errors",
      };
    }
    return {
      id: "khronos-validator",
      status: "fail",
      message: `gltf_validator reported problems (code ${output.code}, errors: ${errors ?? "?"})`,
    };
  } catch (error) {
    return {
      id: "khronos-validator",
      status: "unavailable",
      message: `gltf_validator could not run: ${(error as Error).message}`,
    };
  }
}

if (import.meta.main) {
  let options: CliOptions;
  try {
    options = parseCliArgs(Deno.args);
  } catch (error) {
    console.error(`validate-gltf: ${(error as Error).message}`);
    Deno.exit(2);
  }
  let bytes: Uint8Array;
  try {
    bytes = Deno.readFileSync(options.file!);
  } catch (error) {
    console.error(
      `validate-gltf: could not read ${options.file}: ${(error as Error).message}`,
    );
    Deno.exit(2);
  }
  const base = options.file!.replace(/[^/\\]*$/, "");
  const report = validateGltf(options.file!, bytes, {
    budgets: options.budgets,
    readExternal: (uri) => {
      if (/^[a-z][a-z0-9+.-]*:/i.test(uri) || uri.startsWith("/")) {
        return undefined; // remote or absolute URIs are not fetched
      }
      try {
        return Deno.readFileSync(base + decodeURIComponent(uri));
      } catch {
        return undefined;
      }
    },
  });
  report.checks.push(
    options.externalValidator ? await externalValidatorCheck(options.file!) : {
      id: "khronos-validator",
      status: "skipped",
      message: "not requested (use --external-validator)",
    },
  );
  if (report.checks.some((check) => check.status === "fail")) report.status = "fail";
  console.log(options.json ? JSON.stringify(report, null, 2) : formatReport(report));
  Deno.exit(report.status === "fail" ? 1 : 0);
}
