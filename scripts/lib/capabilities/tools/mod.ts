import { blenderProfile } from "./blender.ts";
import type { ToolDescriptor } from "./types.ts";

/** Bundled tool profiles. Static data, not a registry: no registration, selection or storage. */
export const toolProfiles: readonly ToolDescriptor[] = [blenderProfile];
