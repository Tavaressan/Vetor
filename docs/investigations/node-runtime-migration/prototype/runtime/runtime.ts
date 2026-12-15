// Prototype for issue #692 (not wired to hooks, tasks or CI).
//
// A thin runtime module over node:fs, node:child_process and node:process that keeps the
// Deno-shaped names Vetor scripts already call (`readTextFile`, `Command`, `errors.NotFound`,
// ...). The point is that the API codemod becomes a rename (`Deno.x` -> `rt.x`) instead of a
// per-call-site rewrite. It covers only the surface measured in scripts/ and opencode/scripts/
// on 2026-12-15; anything else throws so gaps show up in tests instead of silently passing.
import * as fs from "node:fs";
import * as fsp from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import process from "node:process";
import { type ChildProcess as NodeChild, spawn, spawnSync, type StdioOptions } from "node:child_process";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

// ---------------------------------------------------------------------------------------------
// Errors: Deno code branches on `err instanceof Deno.errors.NotFound`; Node uses `err.code`.

class RuntimeError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = new.target.name;
    this.code = code;
  }
}

export const errors = {
  NotFound: class NotFound extends RuntimeError {},
  AlreadyExists: class AlreadyExists extends RuntimeError {},
  PermissionDenied: class PermissionDenied extends RuntimeError {},
  BrokenPipe: class BrokenPipe extends RuntimeError {},
  NotADirectory: class NotADirectory extends RuntimeError {},
  IsADirectory: class IsADirectory extends RuntimeError {},
  DirectoryNotEmpty: class DirectoryNotEmpty extends RuntimeError {},
};

const ERROR_BY_CODE: Record<string, new (message: string, code?: string) => RuntimeError> = {
  ENOENT: errors.NotFound,
  EEXIST: errors.AlreadyExists,
  EACCES: errors.PermissionDenied,
  EPERM: errors.PermissionDenied,
  EPIPE: errors.BrokenPipe,
  ENOTDIR: errors.NotADirectory,
  EISDIR: errors.IsADirectory,
  ERR_FS_EISDIR: errors.IsADirectory,
  ENOTEMPTY: errors.DirectoryNotEmpty,
};

function translate(err: unknown): unknown {
  const code = (err as { code?: string })?.code;
  const Cls = code ? ERROR_BY_CODE[code] : undefined;
  return Cls ? new Cls((err as Error).message, code) : err;
}

function sync<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    throw translate(err);
  }
}

async function wrap<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    throw translate(err);
  }
}

type PathLike = string | URL;
const p = (value: PathLike): string => value instanceof URL ? fileURLToPath(value) : value;

// ---------------------------------------------------------------------------------------------
// Process

export const args: string[] = process.argv.slice(2);
export const pid = process.pid;
export const cwd = (): string => process.cwd();
export const chdir = (dir: PathLike): void => sync(() => process.chdir(p(dir)));
export const execPath = (): string => process.execPath;
// A function declaration, not an arrow: tsc only narrows on `never` calls through declarations.
export function exit(code = 0): never {
  process.exit(code);
}
export const uid = (): number | null => process.getuid?.() ?? null;
export const kill = (target: number, signal: NodeJS.Signals = "SIGTERM"): void => {
  process.kill(target, signal);
};

export const env = {
  get: (key: string): string | undefined => process.env[key],
  set: (key: string, value: string): void => {
    process.env[key] = value;
  },
  delete: (key: string): void => {
    delete process.env[key];
  },
  has: (key: string): boolean => key in process.env,
  toObject: (): Record<string, string> => ({ ...process.env }) as Record<string, string>,
};

const OS_NAMES: Record<string, string> = { win32: "windows", darwin: "darwin", linux: "linux" };
export const build = { os: OS_NAMES[process.platform] ?? process.platform, arch: process.arch };

export const stdin = {
  get readable(): ReadableStream<Uint8Array> {
    return Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>;
  },
  isTerminal: (): boolean => Boolean(process.stdin.isTTY),
};

// Prefer these over `new Response(stdin.readable)`: on Node 26.14 that path loads the fetch
// stack and adds ~27 ms to every hook call (measured, see the report, question 1).
export const readStdin = async (): Promise<Uint8Array> => {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return bytes(Buffer.concat(chunks));
};
export const readStdinText = async (): Promise<string> => new TextDecoder().decode(await readStdin());

export const stdout = {
  writeSync: (data: Uint8Array): number => fs.writeSync(1, data),
  isTerminal: (): boolean => Boolean(process.stdout.isTTY),
};

// ---------------------------------------------------------------------------------------------
// Files

export interface FileInfo {
  isFile: boolean;
  isDirectory: boolean;
  isSymlink: boolean;
  size: number;
  mtime: Date | null;
  atime: Date | null;
  birthtime: Date | null;
  mode: number | null;
}

const toInfo = (st: fs.Stats): FileInfo => ({
  isFile: st.isFile(),
  isDirectory: st.isDirectory(),
  isSymlink: st.isSymbolicLink(),
  size: st.size,
  mtime: st.mtime,
  atime: st.atime,
  birthtime: st.birthtime,
  mode: st.mode,
});

export interface DirEntry {
  name: string;
  isFile: boolean;
  isDirectory: boolean;
  isSymlink: boolean;
}

const toEntry = (d: fs.Dirent): DirEntry => ({
  name: d.name,
  isFile: d.isFile(),
  isDirectory: d.isDirectory(),
  isSymlink: d.isSymbolicLink(),
});

interface WriteOptions {
  append?: boolean;
  create?: boolean;
  createNew?: boolean;
  mode?: number;
}

const writeFlag = (o: WriteOptions = {}): string => o.createNew ? "wx" : o.append ? "a" : "w";
const bytes = (b: Buffer): Uint8Array => new Uint8Array(b.buffer, b.byteOffset, b.byteLength);

export const readTextFile = (f: PathLike) => wrap(() => fsp.readFile(p(f), "utf8"));
export const readTextFileSync = (f: PathLike) => sync(() => fs.readFileSync(p(f), "utf8"));
export const readFile = (f: PathLike) => wrap(async () => bytes(await fsp.readFile(p(f))));
export const readFileSync = (f: PathLike) => sync(() => bytes(fs.readFileSync(p(f))));

export const writeTextFile = (f: PathLike, data: string, o?: WriteOptions) =>
  wrap(() => fsp.writeFile(p(f), data, { flag: writeFlag(o), mode: o?.mode }));
export const writeTextFileSync = (f: PathLike, data: string, o?: WriteOptions) =>
  sync(() => fs.writeFileSync(p(f), data, { flag: writeFlag(o), mode: o?.mode }));
export const writeFile = (f: PathLike, data: Uint8Array, o?: WriteOptions) =>
  wrap(() => fsp.writeFile(p(f), data, { flag: writeFlag(o), mode: o?.mode }));
export const writeFileSync = (f: PathLike, data: Uint8Array, o?: WriteOptions) =>
  sync(() => fs.writeFileSync(p(f), data, { flag: writeFlag(o), mode: o?.mode }));

export const openSync = (f: PathLike, o: WriteOptions & { write?: boolean; read?: boolean }) =>
  sync(() => {
    const fd = fs.openSync(p(f), o.createNew ? "wx" : o.write ? "w" : "r");
    return { rid: fd, close: () => fs.closeSync(fd) };
  });

export const mkdir = (d: PathLike, o?: { recursive?: boolean; mode?: number }) =>
  wrap(async () => {
    await fsp.mkdir(p(d), o);
  });
export const mkdirSync = (d: PathLike, o?: { recursive?: boolean; mode?: number }) =>
  sync(() => {
    fs.mkdirSync(p(d), o);
  });

// Deno.remove without `recursive` deletes a file or an EMPTY directory; fs.rm refuses any
// directory without `recursive`, so the non-recursive path branches on lstat.
export const remove = (f: PathLike, o?: { recursive?: boolean }) =>
  wrap(async () => {
    if (o?.recursive) return await fsp.rm(p(f), { recursive: true });
    const st = await fsp.lstat(p(f));
    return st.isDirectory() ? await fsp.rmdir(p(f)) : await fsp.unlink(p(f));
  });
export const removeSync = (f: PathLike, o?: { recursive?: boolean }) =>
  sync(() => {
    if (o?.recursive) return fs.rmSync(p(f), { recursive: true });
    return fs.lstatSync(p(f)).isDirectory() ? fs.rmdirSync(p(f)) : fs.unlinkSync(p(f));
  });

interface TempOptions {
  dir?: string;
  prefix?: string;
  suffix?: string;
}

export const makeTempDir = (o: TempOptions = {}) =>
  wrap(() => fsp.mkdtemp(path.join(o.dir ?? os.tmpdir(), o.prefix ?? "tmp-")));
export const makeTempDirSync = (o: TempOptions = {}) =>
  sync(() => fs.mkdtempSync(path.join(o.dir ?? os.tmpdir(), o.prefix ?? "tmp-")));
export const makeTempFile = (o: TempOptions = {}) =>
  wrap(async () => {
    const name = `${o.prefix ?? "tmp-"}${crypto.randomUUID()}${o.suffix ?? ""}`;
    const file = path.join(o.dir ?? os.tmpdir(), name);
    await fsp.writeFile(file, "", { flag: "wx" });
    return file;
  });

export const stat = (f: PathLike) => wrap(async () => toInfo(await fsp.stat(p(f))));
export const statSync = (f: PathLike) => sync(() => toInfo(fs.statSync(p(f))));
export const lstat = (f: PathLike) => wrap(async () => toInfo(await fsp.lstat(p(f))));
export const lstatSync = (f: PathLike) => sync(() => toInfo(fs.lstatSync(p(f))));
export const realPath = (f: PathLike) => wrap(() => fsp.realpath(p(f)));
export const realPathSync = (f: PathLike) => sync(() => fs.realpathSync(p(f)));

export async function* readDir(d: PathLike): AsyncIterable<DirEntry> {
  const entries = await wrap(() => fsp.readdir(p(d), { withFileTypes: true }));
  for (const entry of entries) yield toEntry(entry);
}
export const readDirSync = (d: PathLike): DirEntry[] =>
  sync(() => fs.readdirSync(p(d), { withFileTypes: true }).map(toEntry));

export const rename = (a: PathLike, b: PathLike) => wrap(() => fsp.rename(p(a), p(b)));
export const renameSync = (a: PathLike, b: PathLike) => sync(() => fs.renameSync(p(a), p(b)));
export const copyFile = (a: PathLike, b: PathLike) => wrap(() => fsp.copyFile(p(a), p(b)));
export const chmod = (f: PathLike, mode: number) => wrap(() => fsp.chmod(p(f), mode));
export const chmodSync = (f: PathLike, mode: number) => sync(() => fs.chmodSync(p(f), mode));
export const utime = (f: PathLike, atime: number | Date, mtime: number | Date) =>
  wrap(() => fsp.utimes(p(f), atime, mtime));
export const symlink = (target: PathLike, link: PathLike, o?: { type?: "file" | "dir" }) =>
  wrap(() => fsp.symlink(p(target), p(link), o?.type));
export const symlinkSync = (target: PathLike, link: PathLike, o?: { type?: "file" | "dir" }) =>
  sync(() => fs.symlinkSync(p(target), p(link), o?.type));

// ---------------------------------------------------------------------------------------------
// Subprocesses: Deno.Command semantics on top of node:child_process.

type Stdio = "piped" | "inherit" | "null";

export interface CommandOptions {
  args?: (string | URL)[];
  cwd?: PathLike;
  env?: Record<string, string>;
  clearEnv?: boolean;
  stdin?: Stdio;
  stdout?: Stdio;
  stderr?: Stdio;
  signal?: AbortSignal;
}

export interface CommandStatus {
  success: boolean;
  code: number;
  signal: string | null;
}

export interface CommandOutput extends CommandStatus {
  stdout: Uint8Array;
  stderr: Uint8Array;
}

const node = (s: Stdio | undefined, fallback: Stdio): "pipe" | "inherit" | "ignore" => {
  const value = s ?? fallback;
  return value === "piped" ? "pipe" : value === "null" ? "ignore" : "inherit";
};

// Hook used only by deno-global.ts in the suite experiment to retarget `deno run` children.
export const commandHooks: {
  rewrite?: (cmd: string, args: string[]) => [string, string[]];
} = {};

export class Command {
  readonly #cmd: string;
  readonly #o: CommandOptions;

  constructor(cmd: PathLike, options: CommandOptions = {}) {
    this.#cmd = p(cmd);
    this.#o = options;
  }

  #prepare(defaults: Stdio): [string, string[], Parameters<typeof spawn>[2]] {
    const rawArgs = (this.#o.args ?? []).map((a) => a instanceof URL ? a.href : a);
    const [cmd, finalArgs] = commandHooks.rewrite?.(this.#cmd, rawArgs) ?? [this.#cmd, rawArgs];
    const stdio: StdioOptions = [
      node(this.#o.stdin, "inherit"),
      node(this.#o.stdout, defaults),
      node(this.#o.stderr, defaults),
    ];
    // Spreading process.env costs ~2 ms per spawn in a hook (CPU profile), so the child only
    // gets an explicit env object when the caller customizes it.
    const env = this.#o.clearEnv ? { ...this.#o.env } : this.#o.env ? { ...process.env, ...this.#o.env } : undefined;
    return [cmd, finalArgs, {
      cwd: this.#o.cwd === undefined ? undefined : p(this.#o.cwd),
      env,
      stdio,
      signal: this.#o.signal,
    }];
  }

  output(): Promise<CommandOutput> {
    return this.spawn("piped").output();
  }

  outputSync(): CommandOutput {
    const [cmd, finalArgs, options] = this.#prepare("piped");
    const r = spawnSync(cmd, finalArgs, { ...options, maxBuffer: 256 * 1024 * 1024 });
    if (r.error) throw translate(r.error);
    return {
      success: r.status === 0,
      code: r.status ?? 1,
      signal: r.signal,
      stdout: r.stdout ? bytes(r.stdout) : new Uint8Array(),
      stderr: r.stderr ? bytes(r.stderr) : new Uint8Array(),
    };
  }

  spawn(defaults: Stdio = "inherit"): ChildProcess {
    const [cmd, finalArgs, options] = this.#prepare(defaults);
    return new ChildProcess(spawn(cmd, finalArgs, options));
  }
}

export class ChildProcess {
  readonly pid: number | undefined;
  readonly status: Promise<CommandStatus>;
  readonly #child: NodeChild;
  readonly #closed: Promise<void>;
  #stdin?: WritableStream<Uint8Array>;

  constructor(child: NodeChild) {
    this.#child = child;
    this.pid = child.pid;
    // Deno resolves `status` on exit; `output()` additionally waits for the pipes to drain.
    this.status = new Promise((resolve, reject) => {
      child.once("error", (err) => reject(translate(err)));
      child.once("exit", (code, signal) =>
        resolve({ success: code === 0, code: code ?? 1, signal: signal ?? null }));
    });
    this.#closed = new Promise((resolve) => child.once("close", () => resolve()));
    this.#closed.catch(() => {});
  }

  // Hand-rolled instead of Writable.toWeb so EPIPE surfaces as errors.BrokenPipe, which is what
  // callers catch when the child exits before reading its stdin.
  get stdin(): WritableStream<Uint8Array> {
    const sink = this.#child.stdin;
    if (!sink) throw new TypeError("stdin is not piped");
    sink.on("error", () => {});
    this.#stdin ??= new WritableStream<Uint8Array>({
      write: (chunk) =>
        new Promise<void>((resolve, reject) =>
          sink.write(chunk, (err) => err ? reject(translate(err)) : resolve())
        ),
      close: () => new Promise<void>((resolve) => sink.end(() => resolve())),
      abort: () => {
        sink.destroy();
      },
    });
    return this.#stdin;
  }

  get stdout(): ReadableStream<Uint8Array> {
    if (!this.#child.stdout) throw new TypeError("stdout is not piped");
    return Readable.toWeb(this.#child.stdout) as ReadableStream<Uint8Array>;
  }

  get stderr(): ReadableStream<Uint8Array> {
    if (!this.#child.stderr) throw new TypeError("stderr is not piped");
    return Readable.toWeb(this.#child.stderr) as ReadableStream<Uint8Array>;
  }

  async output(): Promise<CommandOutput> {
    // Collect lazily: attaching "data" listeners earlier would steal chunks from callers that
    // read `child.stdout` as a stream instead.
    const collect = (s: Readable | null) =>
      s
        ? new Promise<Uint8Array>((resolve) => {
          const chunks: Buffer[] = [];
          s.on("data", (c: Buffer) => chunks.push(c));
          s.once("close", () => resolve(bytes(Buffer.concat(chunks))));
        })
        : Promise.resolve(new Uint8Array());
    const [status, stdout, stderr] = await Promise.all([
      this.status,
      collect(this.#child.stdout),
      collect(this.#child.stderr),
      this.#closed,
    ]);
    return { ...status, stdout, stderr };
  }

  kill(signal: NodeJS.Signals = "SIGTERM"): void {
    this.#child.kill(signal);
  }

  ref(): void {
    this.#child.ref();
  }

  unref(): void {
    this.#child.unref();
  }
}
