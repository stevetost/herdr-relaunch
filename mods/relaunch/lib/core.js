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

/** The terminal labels a record lives in. */
export const LABELS = { argv: "relaunch.argv", cwd: "relaunch.cwd", shell: "relaunch.shell", boot: "relaunch.boot" };
export const LABEL_KEYS = Object.values(LABELS);

const NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
const SAFE = /^[A-Za-z0-9_\/.,:=@%+-]+$/;
// Where a program's path does not outlive a reboot: temp folders, an AppImage's mount, the Nix store.
const EPHEMERAL = ["/tmp/", "/var/tmp/", "/run/", "/nix/store/"];

/** @param {string} s */
export const quote = (s) => (SAFE.test(s) ? s : `'${String(s).replace(/'/g, `'\\''`)}'`);
/** @param {string[]} argv */
export const commandLine = (argv) => argv.map(quote).join(" ");
/** @param {string | undefined} p */
export const basename = (p) => String(p ?? "").split("/").pop();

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
 * The record a terminal's labels carry, or null when there is none or it is damaged.
 * @param {Record<string, string> | undefined} labels
 * @returns {{ argv: string[], cwd: string, shell: number, boot: string } | null}
 */
export function record(labels) {
  const l = labels ?? {};
  if (!l[LABELS.argv]) return null;
  try {
    const argv = JSON.parse(l[LABELS.argv]);
    if (!Array.isArray(argv) || argv.length === 0 || !argv.every((a) => typeof a === "string")) return null;
    return { argv, cwd: l[LABELS.cwd] ?? "", shell: Number(l[LABELS.shell]), boot: l[LABELS.boot] ?? "" };
  } catch {
    return null;
  }
}

/** A path that won't be there after a reboot. @param {string} path */
export const ephemeral = (path) => path.startsWith("/") && (EPHEMERAL.some((dir) => path.startsWith(dir)) || path.includes("/.mount_"));

/** The command line to keep: a program run from a temp folder or the Nix store is kept by its name. @param {string[]} argv */
export const portable = (argv) => (argv.length && ephemeral(argv[0]) ? [basename(argv[0]), ...argv.slice(1)] : [...argv]);

/** A recorded command as the person would type it: `zsh › lazygit` for one wrapped in a shell. @param {string[]} argv */
export function describe(argv) {
  if (argv.length === 3 && argv[1] === "-ic") return `${argv[0]} › ${argv[2].replace(/; exec \S+ -i$/, "")}`;
  return commandLine(argv);
}

/**
 * What to type into the new shell. The leading space keeps it out of the shell's history (bash with
 * `ignorespace`/`ignoreboth`, zsh with `HIST_IGNORE_SPACE`, fish always); `cd` only when the shell is elsewhere.
 * @param {{ argv: string[], cwd: string }} rec @param {string | undefined} shellCwd
 */
export function typed(rec, shellCwd) {
  const cd = rec.cwd && rec.cwd !== shellCwd ? `cd -- ${quote(rec.cwd)} && ` : "";
  return ` ${cd}${commandLine(rec.argv)}`;
}
