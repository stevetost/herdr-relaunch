// Relaunch's pure parts. Nothing here imports `herdr`, so `node --test` loads it as it is.

/** Programs relaunched out of the box: full-screen terminal programs that are safe to start again. */
export const PROGRAMS = [
  "lazygit", "lazydocker", "tig", "gitui",
  "vim", "nvim", "vi", "hx", "micro", "nano", "emacs",
  "htop", "btop", "top",
  "yazi", "ranger", "lf", "nnn",
  "k9s",
];

/** Shells that come back when one was started inside the terminal's own shell. */
export const SHELLS = ["zsh", "fish"];

/**
 * The terminal labels a record lives in. `line` and `cwd` are %-encoded (see `encode`); `via` is the
 * kept shell the program ran in, if any; `hook` is the pid of a root shell running relaunch.sh;
 * `argv` is the JSON record Relaunch 1.0 wrote, still read and cleared on the next write.
 */
export const LABELS = {
  line: "relaunch.line",
  via: "relaunch.via",
  cwd: "relaunch.cwd",
  shell: "relaunch.shell",
  boot: "relaunch.boot",
  hook: "relaunch.hook",
  argv: "relaunch.argv",
};
/** Every label a record is made of; `hook` belongs to the shell, not to a record. */
export const RECORD_KEYS = [LABELS.line, LABELS.via, LABELS.cwd, LABELS.shell, LABELS.boot, LABELS.argv];

const NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
const SAFE = /^[A-Za-z0-9_\/.,:=@%+-]+$/;
// What makes a line more than one plain command: relaunch.sh refuses the same characters.
const COMPOUND = /[;&|<>()`\n\r]/;
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
// Where a program's path does not outlive a reboot: temp folders, an AppImage's mount, the Nix store.
const EPHEMERAL = ["/tmp/", "/var/tmp/", "/run/", "/nix/store/"];

/** @param {string} s */
export const quote = (s) => (SAFE.test(s) ? s : `'${String(s).replace(/'/g, `'\\''`)}'`);
/** @param {string[]} argv */
export const commandLine = (argv) => argv.map(quote).join(" ");
/** @param {string | undefined} p */
export const basename = (p) => String(p ?? "").split("/").pop();

/**
 * A label value with no `"` or `\` left, so `hc`'s JSON carries it unescaped and relaunch.sh can read it
 * back with plain parameter expansion: `%` `\` `"` become `%25` `%5C` `%22`.
 * @param {string} s
 */
export const encode = (s) => String(s).replace(/%/g, "%25").replace(/\\/g, "%5C").replace(/"/g, "%22");
/** @param {string} s */
export const decode = (s) => String(s).replace(/%22/g, '"').replace(/%5C/g, "\\").replace(/%25/g, "%");

/**
 * The program a command line runs: its first word after `VAR=value` ones (`path`) and that word's
 * name (`name`). Null unless the line is one plain command, the only kind relaunch.sh runs again.
 * @param {string} line
 * @returns {{ path: string, name: string } | null}
 */
export function program(line) {
  if (COMPOUND.test(line)) return null;
  const word = String(line).trim().split(/[ \t]+/).find((w) => !ASSIGNMENT.test(w));
  if (!word || /["'\\]/.test(word)) return null;
  const name = basename(word);
  return name ? { path: word, name } : null;
}

/**
 * One setting's names: the built-in list, plus each plain name, less each `!name`, in order.
 * `!*` anywhere in the list drops the built-in list.
 * @param {string} key @param {unknown} given @param {string[]} builtIn
 * @returns {{ names: Set<string>, problems: string[] }}
 */
export function names(key, given, builtIn) {
  if (given === undefined || given === null) return { names: new Set(builtIn), problems: [] };
  if (!Array.isArray(given)) return { names: new Set(builtIn), problems: [`settings.${key} must be a list of program names`] };
  const problems = [];
  const out = new Set(given.includes("!*") ? [] : builtIn);
  for (const entry of given) {
    if (entry === "!*") continue;
    const drop = typeof entry === "string" && entry.startsWith("!");
    const name = drop ? entry.slice(1) : entry;
    if (typeof name !== "string" || !NAME.test(name)) {
      problems.push(`settings.${key}: ${JSON.stringify(entry)} is not a program name`);
      continue;
    }
    if (drop) out.delete(name);
    else out.add(name);
  }
  return { names: out, problems };
}

/**
 * `settings` from mod.json over the built-in lists; every entry that can't be used is named in `problems`.
 * @param {unknown} given
 * @returns {{ programs: Set<string>, shells: Set<string>, problems: string[] }}
 */
export function settings(given) {
  const problems = [];
  let object = {};
  if (given !== undefined && given !== null) {
    if (typeof given === "object" && !Array.isArray(given)) object = given;
    else problems.push("settings must be an object");
  }
  for (const key of Object.keys(object)) if (key !== "programs" && key !== "shells") problems.push(`settings.${key} is not a setting`);
  const programs = names("programs", object.programs, PROGRAMS);
  const shells = names("shells", object.shells, SHELLS);
  return { programs: programs.names, shells: shells.names, problems: [...problems, ...programs.problems, ...shells.problems] };
}

/**
 * A Relaunch 1.0 `relaunch.argv` record as a line: `[shell, "-ic", "<cmd>; exec <shell> -i"]` was a
 * program run inside a kept shell.
 * @param {string} json
 * @returns {{ line: string, via: string } | null}
 */
function legacy(json) {
  try {
    const argv = JSON.parse(json);
    if (!Array.isArray(argv) || argv.length === 0 || !argv.every((a) => typeof a === "string")) return null;
    if (argv.length === 3 && argv[1] === "-ic" && NAME.test(argv[0])) return { via: argv[0], line: argv[2].replace(/; exec \S+ -i$/, "") };
    return { via: "", line: commandLine(argv) };
  } catch {
    return null;
  }
}

/**
 * The record a terminal's labels carry, or null when there is none or it is damaged.
 * @param {Record<string, string> | undefined} labels
 * @returns {{ line: string, via: string, cwd: string, shell: number, boot: string } | null}
 */
export function record(labels) {
  const l = labels ?? {};
  let line = decode(l[LABELS.line] ?? "");
  let via = l[LABELS.via] ?? "";
  if (!line && !via && l[LABELS.argv]) {
    const old = legacy(l[LABELS.argv]);
    if (!old) return null;
    ({ line, via } = old);
  }
  if (!line && !via) return null;
  if (via && !NAME.test(via)) return null;
  return { line, via, cwd: decode(l[LABELS.cwd] ?? ""), shell: Number(l[LABELS.shell]), boot: l[LABELS.boot] ?? "" };
}

/**
 * The labels that write `rec` down for the shell `shell` of boot `boot`; the 1.0 `argv` label goes.
 * @param {{ line: string, via: string, cwd: string }} rec @param {number} shell @param {string} boot
 */
export const labelsFor = (rec, shell, boot) => [
  `${LABELS.line}=${encode(rec.line)}`,
  `${LABELS.via}=${rec.via}`,
  `${LABELS.cwd}=${encode(rec.cwd)}`,
  `${LABELS.shell}=${shell}`,
  `${LABELS.boot}=${boot}`,
  `${LABELS.argv}=`,
];

/** The labels that forget a record. */
export const cleared = () => RECORD_KEYS.map((k) => `${k}=`);

/**
 * Whether the terminal's own shell runs relaunch.sh: it then records and relaunches by itself.
 * @param {{ pid?: number, labels?: Record<string, string> }} t
 */
export const hooked = (t) => Boolean(t.pid) && t.labels?.[LABELS.hook] === String(t.pid);

/** A path that won't be there after a reboot. @param {string} path */
export const ephemeral = (path) => path.startsWith("/") && (EPHEMERAL.some((dir) => path.startsWith(dir)) || path.includes("/.mount_"));

/** The command line to keep: a program run from a temp folder or the Nix store is kept by its name. @param {string[]} argv */
export const portable = (argv) => (argv.length && ephemeral(argv[0]) ? [basename(argv[0]), ...argv.slice(1)] : [...argv]);

/**
 * The line with its program's full path replaced by the program's name, for a path that is gone.
 * @param {string} line
 */
export function byName(line) {
  const p = program(line);
  return p && p.path !== p.name ? line.replace(p.path, p.name) : line;
}

/**
 * The command that brings a record back: the line, the shell, or the line inside the shell.
 * @param {{ line: string, via: string }} rec
 */
export function command(rec) {
  if (!rec.via) return rec.line;
  if (!rec.line) return rec.via;
  return `${rec.via} -ic ${quote(`${rec.line}; exec ${rec.via} -i`)}`;
}

/** A record as the person would type it: `zsh › lazygit` for one run inside a shell. @param {{ line: string, via: string }} rec */
export const describe = (rec) => (rec.via && rec.line ? `${rec.via} › ${rec.line}` : rec.via || rec.line);

/**
 * What to type into the new shell. The leading space keeps it out of the shell's history (bash with
 * `ignorespace`/`ignoreboth`, zsh with `HIST_IGNORE_SPACE`, fish always); `cd` only when the shell is elsewhere.
 * @param {{ line: string, via: string, cwd: string }} rec @param {string | undefined} shellCwd
 */
export function typed(rec, shellCwd) {
  const cd = rec.cwd && rec.cwd !== shellCwd ? `cd -- ${quote(rec.cwd)} && ` : "";
  return ` ${cd}${command(rec)}`;
}
