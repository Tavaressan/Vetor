import type { ValidationError } from "../validate.ts";
import { isParseableVersionRange } from "../validate.ts";
import { CAPABILITY_NAMES } from "../types.ts";
import { TOOL_OPERATION_IDS, type ToolDescriptor } from "./types.ts";

const KEBAB_CASE_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const OPERATION_SET: ReadonlySet<string> = new Set(TOOL_OPERATION_IDS);
const CAPABILITY_SET: ReadonlySet<string> = new Set(CAPABILITY_NAMES);

/** Pure validation of a tool profile, mirroring validateDescriptor for harnesses. */
export function validateToolDescriptor(descriptor: ToolDescriptor): ValidationError[] {
  const errors: ValidationError[] = [];
  if (descriptor.descriptorVersion !== 1) {
    errors.push({ path: "descriptorVersion", message: "descriptorVersion must be 1" });
  }
  if (typeof descriptor.id !== "string" || !KEBAB_CASE_RE.test(descriptor.id)) {
    errors.push({ path: "id", message: "id must be kebab-case (e.g. blender)" });
  }
  if (descriptor.access !== "cli" && descriptor.access !== "mcp") {
    errors.push({ path: "access", message: 'access must be "cli" or "mcp"' });
  }
  if (descriptor.command !== undefined) {
    if (
      typeof descriptor.command !== "string" || descriptor.command.length === 0 ||
      /[\\/]/.test(descriptor.command)
    ) {
      errors.push({
        path: "command",
        message: "command must be the executable name only, without a path",
      });
    }
  }
  if (descriptor.access === "cli" && descriptor.command === undefined) {
    errors.push({ path: "command", message: 'access "cli" requires command' });
  }
  if (
    descriptor.versionRange !== undefined &&
    (typeof descriptor.versionRange !== "string" ||
      !isParseableVersionRange(descriptor.versionRange))
  ) {
    errors.push({ path: "versionRange", message: "versionRange must be a semver range" });
  }
  if (!Array.isArray(descriptor.requiresHarness)) {
    errors.push({ path: "requiresHarness", message: "requiresHarness must be a list" });
  } else {
    for (const capability of descriptor.requiresHarness) {
      if (!CAPABILITY_SET.has(capability)) {
        errors.push({
          path: "requiresHarness",
          message: `unknown harness capability: "${capability}"`,
        });
      }
    }
  }
  if (
    descriptor.declared === null || typeof descriptor.declared !== "object" ||
    Array.isArray(descriptor.declared)
  ) {
    errors.push({ path: "declared", message: "declared must be an object" });
    return errors;
  }
  for (const [operation, claim] of Object.entries(descriptor.declared)) {
    const path = `declared.${operation}`;
    if (!OPERATION_SET.has(operation)) {
      errors.push({ path, message: `unknown operation: "${operation}"` });
      continue;
    }
    if (!claim || !["supported", "unsupported", "unknown"].includes(claim.state)) {
      errors.push({ path: `${path}.state`, message: "invalid state" });
    }
    if (!claim || typeof claim.source !== "string" || claim.source.trim() === "") {
      errors.push({ path: `${path}.source`, message: "source is required and must not be empty" });
    }
  }
  return errors;
}
