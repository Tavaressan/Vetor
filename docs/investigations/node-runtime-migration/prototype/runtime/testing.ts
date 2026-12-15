// Prototype for issue #692: `Deno.test` call shapes used by Vetor, mapped onto node:test.
//
// The test codemod rewrites `Deno.test(` to `test(` and imports this module, so the 1,212 test
// registrations keep their exact shape. Deno-only options have no node:test equivalent:
// `permissions` is dropped, and `sanitizeOps`/`sanitizeResources`/`sanitizeExit` are ignored
// (node:test has no leak sanitizers; see the report, question 2).
import { test as nodeTest, type TestContext } from "node:test";

interface StepContext {
  name: string;
  step(name: string | StepDefinition, fn?: StepFn): Promise<boolean>;
}

type StepFn = (t: StepContext) => void | Promise<void>;

interface StepDefinition {
  name: string;
  fn: StepFn;
  ignore?: boolean;
}

interface TestDefinition extends StepDefinition {
  only?: boolean;
  permissions?: unknown;
  sanitizeOps?: boolean;
  sanitizeResources?: boolean;
  sanitizeExit?: boolean;
}

function wrapContext(t: TestContext): StepContext {
  return {
    name: t.name,
    async step(nameOrDef, maybeFn) {
      const def = typeof nameOrDef === "string" ? { name: nameOrDef, fn: maybeFn! } : nameOrDef;
      await t.test(def.name, { skip: def.ignore === true }, (sub) => def.fn(wrapContext(sub)));
      return true;
    },
  };
}

export function test(
  nameOrDef: string | TestDefinition | StepFn,
  optsOrFn?: Partial<TestDefinition> | StepFn,
  maybeFn?: StepFn,
): void {
  let def: TestDefinition;
  if (typeof nameOrDef === "function") {
    def = { name: nameOrDef.name, fn: nameOrDef };
  } else if (typeof nameOrDef === "string" && typeof optsOrFn === "function") {
    def = { name: nameOrDef, fn: optsOrFn };
  } else if (typeof nameOrDef === "string") {
    def = { ...(optsOrFn as Partial<TestDefinition>), name: nameOrDef, fn: maybeFn! };
  } else {
    def = nameOrDef;
  }
  // `only` is set only when true: with --test-isolation=none on Node 26.14, an explicit
  // `only: false` drops the test from the run (0 tests reported).
  const options = def.only ? { skip: def.ignore === true, only: true } : { skip: def.ignore === true };
  nodeTest(def.name, options, (t) => def.fn(wrapContext(t)));
}
