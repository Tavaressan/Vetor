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
    errors.push({ path: "descriptorVersion", message: "descriptorVersion deve ser 1" });
  }
  if (typeof descriptor.id !== "string" || !KEBAB_CASE_RE.test(descriptor.id)) {
    errors.push({ path: "id", message: "id deve ser kebab-case (ex.: blender)" });
  }
  if (descriptor.access !== "cli" && descriptor.access !== "mcp") {
    errors.push({ path: "access", message: 'access deve ser "cli" ou "mcp"' });
  }
  if (descriptor.command !== undefined) {
    if (
      typeof descriptor.command !== "string" || descriptor.command.length === 0 ||
      /[\\/]/.test(descriptor.command)
    ) {
      errors.push({
        path: "command",
        message: "command deve ser só o nome do executável, sem caminho",
      });
    }
  }
  if (descriptor.access === "cli" && descriptor.command === undefined) {
    errors.push({ path: "command", message: 'access "cli" exige command' });
  }
  if (
    descriptor.versionRange !== undefined &&
    (typeof descriptor.versionRange !== "string" ||
      !isParseableVersionRange(descriptor.versionRange))
  ) {
    errors.push({ path: "versionRange", message: "versionRange deve ser uma faixa semver" });
  }
  if (!Array.isArray(descriptor.requiresHarness)) {
    errors.push({ path: "requiresHarness", message: "requiresHarness deve ser uma lista" });
  } else {
    for (const capability of descriptor.requiresHarness) {
      if (!CAPABILITY_SET.has(capability)) {
        errors.push({
          path: "requiresHarness",
          message: `capacidade de harness desconhecida: "${capability}"`,
        });
      }
    }
  }
  if (
    descriptor.declared === null || typeof descriptor.declared !== "object" ||
    Array.isArray(descriptor.declared)
  ) {
    errors.push({ path: "declared", message: "declared deve ser um objeto" });
    return errors;
  }
  for (const [operation, claim] of Object.entries(descriptor.declared)) {
    const path = `declared.${operation}`;
    if (!OPERATION_SET.has(operation)) {
      errors.push({ path, message: `operação desconhecida: "${operation}"` });
      continue;
    }
    if (!claim || !["supported", "unsupported", "unknown"].includes(claim.state)) {
      errors.push({ path: `${path}.state`, message: "state inválido" });
    }
    if (!claim || typeof claim.source !== "string" || claim.source.trim() === "") {
      errors.push({ path: `${path}.source`, message: "source é obrigatório e não vazio" });
    }
  }
  return errors;
}
