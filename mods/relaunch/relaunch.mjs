#!/usr/bin/env node
// Relaunch's installer: puts the shell integration (relaunch.sh, beside this file) in the rc files of
// zsh and bash, so every Herdr terminal remembers and relaunches its programs by itself, whatever
// layout is shown, while the app is closed too.
//
//   node relaunch.mjs install [--zsh] [--bash]   both shells that are installed, or only those named
//   node relaunch.mjs uninstall                  takes the block out of every rc file it may be in
//   node relaunch.mjs doctor                     where it is installed, as JSON
//
// The block sits between `# >>> herdr-relaunch >>>` and `# <<< herdr-relaunch <<<`; installing again
// replaces it in place. It only sources relaunch.sh, so updating the mod updates the integration.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const BEGIN = "# >>> herdr-relaunch >>>";
export const END = "# <<< herdr-relaunch <<<";
const MOD_DIR = dirname(fileURLToPath(import.meta.url));
const SHELLS = ["zsh", "bash"];

const shQuote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/**
 * The mod folder as the rc file names it: `"$HOME/…"` under the home folder, so dotfiles copied to a
 * machine where home is elsewhere still find it; the quoted path anywhere else.
 * @param {string} modDir @param {string} home
 */
export function modWord(modDir, home) {
  const rest = home && modDir.startsWith(`${home}/`) ? modDir.slice(home.length) : null;
  return rest !== null && /^[A-Za-z0-9_@%+=:,./-]+$/.test(rest) ? `"$HOME${rest}"` : shQuote(modDir);
}

/** The rc block. @param {string} modDir @param {string} home */
export function shellBlock(modDir = MOD_DIR, home = homedir()) {
  return [
    BEGIN,
    "# Relaunch: bring back lazygit, nvim, htop, ... a Herdr terminal lost to a restart or reboot.",
    `# RELAUNCH_DEBUG=1 says why it did or didn't. Remove: node ${modDir}/relaunch.mjs uninstall`,
    'if [ -n "${HC_TERMINAL_ID-}" ]; then',
    `  __relaunch_mod=${modWord(modDir, home)}`,
    '  [ ! -f "$__relaunch_mod/relaunch.sh" ] || . "$__relaunch_mod/relaunch.sh"',
    "fi",
    END,
  ].join("\n");
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const BLOCK = new RegExp(`\\r?\\n?${escape(BEGIN)}[\\s\\S]*?${escape(END)}[^\\S\\n]*\\r?\\n?`, "g");

/**
 * The rc file's text with the block put at its end (replacing an older one where it was), or taken out.
 * @param {string} text @param {{ remove?: boolean, modDir?: string, home?: string }} [options]
 */
export function withShellBlock(text, { remove = false, modDir = MOD_DIR, home = homedir() } = {}) {
  const block = shellBlock(modDir, home);
  if (!remove && text.includes(BEGIN)) {
    let first = true;
    // The first block is rewritten where it stands (it may sit before lines that rely on it); others go.
    return text.replace(BLOCK, (match) => {
      if (!first) return "\n";
      first = false;
      const lead = match.startsWith("\r\n") ? "\r\n" : match.startsWith("\n") ? "\n" : "";
      const tail = /\r?\n$/.test(match) ? "\n" : "";
      return `${lead}${block}${tail}`;
    });
  }
  // The blank line install put before a block at the end goes with it.
  const stripped = text.replace(BLOCK, "\n").replace(/\n{2,}$/, "\n");
  if (remove) return stripped === "\n" ? "" : stripped;
  const body = stripped.replace(/\n*$/, "");
  return `${body}${body ? "\n\n" : ""}${block}\n`;
}

let zdotdir;
/** zsh reads .zshrc from $ZDOTDIR, often set in ~/.zshenv, which the app's environment never read: ask zsh. */
function zshDir() {
  if (zdotdir !== undefined) return zdotdir;
  zdotdir = process.env.ZDOTDIR || null;
  if (!zdotdir) {
    try {
      const out = execFileSync("zsh", ["-c", 'print -r -- "${ZDOTDIR:-$HOME}"'], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).trim();
      if (out.startsWith("/")) zdotdir = out;
    } catch {
      // no zsh: its rc file is moot
    }
  }
  zdotdir ||= homedir();
  return zdotdir;
}

/**
 * Where each shell's block goes. herdr-core starts bash on Linux without `-l`, so it reads .bashrc; on
 * macOS terminals are login shells, and bash reads the first of .bash_profile, .bash_login, .profile.
 */
const BASH_LOGIN = [".bash_profile", ".bash_login", ".profile"];
function bashRc() {
  if (process.platform !== "darwin") return join(homedir(), ".bashrc");
  return BASH_LOGIN.map((f) => join(homedir(), f)).find((p) => existsSync(p)) ?? join(homedir(), ".bash_profile");
}
const RC = { zsh: () => join(zshDir(), ".zshrc"), bash: bashRc };
const ALL_RC = () => [...new Set([RC.zsh(), RC.bash(), join(homedir(), ".bashrc"), ...BASH_LOGIN.map((f) => join(homedir(), f))])];

const readText = (path) => (existsSync(path) ? readFileSync(path, "utf8") : "");
function writeText(path, text) {
  const tmp = `${path}.relaunch-${process.pid}`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}
function installed(shell) {
  try {
    execFileSync(shell, ["-c", "exit 0"], { stdio: "ignore", timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}
const tilde = (path) => (path.startsWith(`${homedir()}/`) ? `~${path.slice(homedir().length)}` : path);

function install(args) {
  const named = SHELLS.filter((s) => args.includes(`--${s}`));
  const shells = named.length ? named : SHELLS.filter(installed);
  if (!shells.length) throw new Error("neither zsh nor bash is installed");
  for (const shell of shells) {
    const rc = RC[shell]();
    const before = readText(rc);
    const after = withShellBlock(before);
    if (after === before) console.log(`${shell}: already in ${tilde(rc)}`);
    else {
      writeText(rc, after);
      console.log(`${shell}: ${before.includes(BEGIN) ? "updated in" : "added to"} ${tilde(rc)}`);
    }
  }
  console.log("New shells in Herdr terminals now remember and relaunch their programs; open a new terminal to start.");
}

function uninstall() {
  let any = false;
  for (const rc of ALL_RC()) {
    const before = readText(rc);
    if (!before.includes(BEGIN)) continue;
    writeText(rc, withShellBlock(before, { remove: true }));
    console.log(`removed from ${tilde(rc)}`);
    any = true;
  }
  if (!any) console.log("not installed");
}

function doctor() {
  const shells = Object.fromEntries(SHELLS.map((s) => {
    const rc = RC[s]();
    return [s, { rc, installed: readText(rc).includes(BEGIN) }];
  }));
  console.log(JSON.stringify({ mod: MOD_DIR, script: existsSync(join(MOD_DIR, "relaunch.sh")), shells }, null, 2));
}

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  const [command, ...args] = process.argv.slice(2);
  try {
    if (command === "install") install(args);
    else if (command === "uninstall") uninstall();
    else if (command === "doctor") doctor();
    else {
      console.error("usage: node relaunch.mjs install [--zsh] [--bash] | uninstall | doctor");
      process.exitCode = 2;
    }
  } catch (e) {
    console.error(`relaunch: ${e.message}`);
    process.exitCode = 1;
  }
}
