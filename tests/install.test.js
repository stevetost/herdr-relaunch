import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BEGIN, END, modWord, shellBlock, withShellBlock } from "../mods/relaunch/relaunch.mjs";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "mods", "relaunch", "relaunch.mjs");
const opts = { modDir: "/home/me/.config/herdr-app/mods/relaunch", home: "/home/me" };
const count = (text, s) => text.split(s).length - 1;

test("the block names the mod from $HOME, so copied dotfiles still find it", () => {
  assert.equal(modWord(opts.modDir, opts.home), '"$HOME/.config/herdr-app/mods/relaunch"');
  assert.equal(modWord("/opt/herdr mods/relaunch", "/home/me"), "'/opt/herdr mods/relaunch'");
  assert.match(shellBlock(opts.modDir, opts.home), /__relaunch_mod="\$HOME\/\.config\/herdr-app\/mods\/relaunch"/);
});

test("installing appends one block, and installing again changes nothing", () => {
  const rc = "export PATH=$HOME/bin:$PATH\n";
  const once = withShellBlock(rc, opts);
  assert.ok(once.startsWith(rc));
  assert.ok(once.endsWith(`${END}\n`));
  assert.equal(withShellBlock(once, opts), once);
  assert.equal(withShellBlock("", opts), `${shellBlock(opts.modDir, opts.home)}\n`);
});

test("an older block is rewritten where it stands, and duplicates go", () => {
  const old = `a\n${BEGIN}\nold stuff\n${END}\nb\n${BEGIN}\nagain\n${END}\n`;
  const out = withShellBlock(old, opts);
  assert.equal(count(out, BEGIN), 1);
  assert.ok(out.indexOf(BEGIN) < out.indexOf("\nb\n"), "before the lines that followed it");
  assert.ok(!out.includes("old stuff"));
});

test("uninstalling takes the block out and leaves the rest", () => {
  const rc = "alias ll='ls -l'\n";
  assert.equal(withShellBlock(withShellBlock(rc, opts), { ...opts, remove: true }), rc);
  assert.equal(withShellBlock(rc, { ...opts, remove: true }), rc);
});

test("the CLI writes and removes the block in the rc files of the shells asked for", () => {
  const home = mkdtempSync(join(tmpdir(), "relaunch-home-"));
  try {
    writeFileSync(join(home, ".bashrc"), "# mine\n");
    const env = { ...process.env, HOME: home, ZDOTDIR: home };
    const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { env, encoding: "utf8" });
    let r = run("install", "--bash");
    assert.equal(r.status, 0, r.stderr);
    assert.ok(readFileSync(join(home, ".bashrc"), "utf8").startsWith("# mine\n"));
    assert.equal(count(readFileSync(join(home, ".bashrc"), "utf8"), BEGIN), 1);
    assert.ok(!existsSync(join(home, ".zshrc")), "only the shell asked for");
    assert.match(run("install", "--bash").stdout, /already in ~\/\.bashrc/);
    r = run("install", "--zsh");
    assert.equal(count(readFileSync(join(home, ".zshrc"), "utf8"), BEGIN), 1);
    const doctor = JSON.parse(run("doctor").stdout);
    assert.deepEqual([doctor.shells.zsh.installed, doctor.shells.bash.installed, doctor.script], [true, true, true]);
    r = run("uninstall");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(join(home, ".bashrc"), "utf8"), "# mine\n");
    assert.equal(readFileSync(join(home, ".zshrc"), "utf8"), "");
    assert.equal(run("bogus").status, 2);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("the installed block sources the integration only inside a Herdr terminal", () => {
  const home = mkdtempSync(join(tmpdir(), "relaunch-src-"));
  try {
    const modDir = join(home, "mod");
    spawnSync("mkdir", ["-p", modDir]);
    writeFileSync(join(modDir, "relaunch.sh"), "echo sourced\n");
    const rc = join(home, "rc");
    writeFileSync(rc, withShellBlock("", { modDir, home }));
    const outside = spawnSync("bash", ["-c", `. "${rc}"; echo done`], { env: { ...process.env, HOME: home, HC_TERMINAL_ID: "" }, encoding: "utf8" });
    assert.equal(outside.stdout, "done\n");
    const inside = spawnSync("bash", ["-c", `. "${rc}"; echo done`], { env: { ...process.env, HOME: home, HC_TERMINAL_ID: "t1" }, encoding: "utf8" });
    assert.equal(inside.stdout, "sourced\ndone\n");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
