// Prototype for issue #692: the @std/assert subset Vetor tests import, on top of node:assert.
// The test codemod only rewrites the import specifier, so every behavioural difference between
// @std/assert@1.0.19 and node:assert shows up as a failing test in the suite experiment.
import nodeAssert, { AssertionError } from "node:assert";
import { isDeepStrictEqual } from "node:util";

export { AssertionError };

// Node 26 throws ERR_INVALID_ARG_TYPE instead of the AssertionError when a failing node:assert
// call receives an explicit `undefined` message, so the message is only forwarded when set.
const m = (msg?: string): [] | [string] => msg === undefined ? [] : [msg];

export const equal = (a: unknown, b: unknown): boolean => isDeepStrictEqual(a, b);

export function assert(expr: unknown, msg = ""): asserts expr {
  if (!expr) throw new AssertionError({ message: msg || "Expected value to be truthy" });
}

export function assertFalse(expr: unknown, msg = ""): void {
  if (expr) throw new AssertionError({ message: msg || "Expected value to be falsy" });
}

export function assertEquals<T>(actual: unknown, expected: T, msg?: string): void {
  nodeAssert.deepStrictEqual(actual, expected, ...m(msg));
}

export function assertNotEquals(actual: unknown, expected: unknown, msg?: string): void {
  nodeAssert.notDeepStrictEqual(actual, expected, ...m(msg));
}

export function assertStrictEquals(actual: unknown, expected: unknown, msg?: string): void {
  nodeAssert.strictEqual(actual, expected, ...m(msg));
}

export function assertExists<T>(actual: T, msg?: string): asserts actual is NonNullable<T> {
  if (actual === undefined || actual === null) {
    throw new AssertionError({ message: msg ?? `Expected actual: "${actual}" to not be null or undefined.` });
  }
}

export function assertStringIncludes(actual: string, expected: string, msg?: string): void {
  if (!actual.includes(expected)) {
    throw new AssertionError({
      message: msg ?? `Expected actual: "${actual}" to contain: "${expected}".`,
    });
  }
}

export function assertMatch(actual: string, expected: RegExp, msg?: string): void {
  nodeAssert.match(actual, expected, ...m(msg));
}

export function assertNotMatch(actual: string, expected: RegExp, msg?: string): void {
  nodeAssert.doesNotMatch(actual, expected, ...m(msg));
}

export function assertAlmostEquals(actual: number, expected: number, tolerance = 1e-7, msg?: string) {
  if (Math.abs(actual - expected) > tolerance) {
    throw new AssertionError({ message: msg ?? `Expected ${actual} to be close to ${expected}` });
  }
}

export function fail(msg?: string): never {
  throw new AssertionError({ message: msg ?? "Failed assertion" });
}

export function unreachable(msg?: string): never {
  throw new AssertionError({ message: msg ?? "Unreachable" });
}

// deno-lint-ignore no-explicit-any
type ErrorClass = new (...args: any[]) => Error;

function checkError(err: unknown, cls?: ErrorClass | string, includes?: string, msg?: string) {
  if (typeof cls === "string" || cls === undefined) return;
  if (!(err instanceof cls)) {
    throw new AssertionError({
      message: msg ?? `Expected error to be instance of "${cls.name}", got "${(err as Error)?.name}"`,
    });
  }
  if (includes !== undefined && !String((err as Error).message).includes(includes)) {
    throw new AssertionError({
      message: msg ?? `Expected error message to include "${includes}", got "${(err as Error).message}"`,
    });
  }
}

export function assertThrows(
  fn: () => unknown,
  cls?: ErrorClass | string,
  includes?: string,
  msg?: string,
): Error {
  try {
    fn();
  } catch (err) {
    checkError(err, cls, includes, msg);
    return err as Error;
  }
  throw new AssertionError({ message: msg ?? "Expected function to throw." });
}

export async function assertRejects(
  fn: () => PromiseLike<unknown>,
  cls?: ErrorClass | string,
  includes?: string,
  msg?: string,
): Promise<Error> {
  try {
    await fn();
  } catch (err) {
    checkError(err, cls, includes, msg);
    return err as Error;
  }
  throw new AssertionError({ message: msg ?? "Expected function to reject." });
}
