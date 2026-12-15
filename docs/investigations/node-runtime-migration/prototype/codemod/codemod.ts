// Prototype for issue #692: the two mechanical rewrites the migration plan relies on.
//
//   node codemod.ts tests <runtimeDir> <file...>  Deno.test -> test() from testing.ts and
//                                                 @std/assert -> assert.ts (same names)
//   node codemod.ts api   <runtimeDir> <file...>  Deno.<api> -> rt.<api> from runtime.ts
//
// Files are rewritten in place, so run it on a scratch copy of the repository. Regex-based on
// purpose: the measured call shapes are regular (see the report, question 2). It prints one
// line per file with the number of rewrites, and "SKIP" when an identifier would collide.
import * as fs from "node:fs";
import * as path from "node:path";
import process from "node:process";

const [mode, runtimeDir, ...files] = process.argv.slice(2);
if ((mode !== "tests" && mode !== "api") || !runtimeDir || files.length === 0) {
  console.error("usage: node codemod.ts <tests|api> <runtimeDir> <file...>");
  process.exit(2);
}

function relImport(from: string, target: string): string {
  const rel = path.relative(path.dirname(path.resolve(from)), path.resolve(target));
  return rel.startsWith(".") ? rel : `./${rel}`;
}

// After the leading comment block and before the first statement, so file headers stay put.
function addImport(source: string, line: string): string {
  const lines = source.split("\n");
  let i = 0;
  while (i < lines.length && (lines[i].startsWith("//") || lines[i].trim() === "")) i++;
  lines.splice(i, 0, line);
  return lines.join("\n");
}

const ASSERT_IMPORT = /from\s+"(?:jsr:)?@std\/assert(?:@[^"/]+)?"/g;
const DENO_TEST = /\bDeno\.test\(/g;
// Types that runtime.ts exports under the same name; other `Deno.<Type>` stay for review.
const API = /\bDeno\.(?!test\b)([A-Za-z]+)/g;

let total = 0;
for (const file of files) {
  let src = fs.readFileSync(file, "utf8");
  let count = 0;

  if (mode === "tests") {
    const assertPath = relImport(file, path.join(runtimeDir, "assert.ts"));
    src = src.replace(ASSERT_IMPORT, () => (count++, `from "${assertPath}"`));
    const tests = src.match(DENO_TEST)?.length ?? 0;
    if (tests > 0) {
      if (/\b(?:function|const|let|var|import)\s+(?:\{[^}]*\b)?test\b/.test(src)) {
        console.info(`SKIP\t${file}\t"test" already declared`);
        continue;
      }
      src = addImport(
        src.replace(DENO_TEST, "test("),
        `import { test } from "${relImport(file, path.join(runtimeDir, "testing.ts"))}";`,
      );
      count += tests;
    }
  } else {
    // Reading stdin through Response costs ~27 ms per call on Node; use the runtime helpers.
    src = src.replace(/new Response\(Deno\.stdin\.readable\)\.arrayBuffer\(\)/g, () => (count++, "rt.readStdin()"))
      .replace(/new Response\(Deno\.stdin\.readable\)\.text\(\)/g, () => (count++, "rt.readStdinText()"));
    const apis = (src.match(API)?.length ?? 0) + count;
    if (apis > 0) {
      if (/\b(?:function|const|let|var|import)\s+(?:\*\s+as\s+)?rt\b/.test(src)) {
        console.info(`SKIP\t${file}\t"rt" already declared`);
        continue;
      }
      src = addImport(
        src.replace(API, "rt.$1"),
        `import * as rt from "${relImport(file, path.join(runtimeDir, "runtime.ts"))}";`,
      );
      count = apis;
    }
  }

  if (count > 0) fs.writeFileSync(file, src);
  total += count;
  console.info(`${count}\t${file}`);
}
console.error(`${mode}: ${total} rewrites in ${files.length} files`);
