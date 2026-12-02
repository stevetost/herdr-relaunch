// relaunch.sh, run by real bash and zsh against a stand-in `hc` that keeps one terminal's labels in a file.
import { test, describe as group, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PROGRAMS, SHELLS, decode, encode, program, settings } from "../mods/relaunch/lib/core.js";

const MOD = join(dirname(fileURLToPath(import.meta.url)), "..", "mods", "relaunch");
const BOOT = existsSync("/proc/sys/kernel/random/boot_id") ? readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim() : "";
const has = (shell) => spawnSync(shell, ["-c", "exit 0"]).status === 0;

// The stand-in hc: `label <t> k=v... [--json]` and `get <t> --json`, labels in $FAKE_HC_STATE; the
// terminal's pid is read from $FAKE_HC_PIDFILE (the test shell writes its own $$ there to be the root).
const FAKE_HC = `#!${process.execPath}
const fs = require("fs");
const file = process.env.FAKE_HC_STATE;
const s = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { labels: {}, calls: [] };
const [cmd, t, ...rest] = process.argv.slice(2);
s.calls.push([cmd, ...rest]);
if (cmd === "label") for (const kv of rest) {
  if (kv === "--json") continue;
  const i = kv.indexOf("=");
  const k = kv.slice(0, i), v = kv.slice(i + 1);
  if (v === "") delete s.labels[k]; else s.labels[k] = v;
}
fs.writeFileSync(file, JSON.stringify(s));
if (rest.includes("--json") || cmd === "get") {
  const pid = Number(fs.existsSync(process.env.FAKE_HC_PIDFILE) ? fs.readFileSync(process.env.FAKE_HC_PIDFILE, "utf8") : 0);
  const labels = Object.fromEntries(Object.entries(s.labels).sort(([a], [b]) => a.localeCompare(b)));
  process.stdout.write(JSON.stringify({ address: t, argv: ["/bin/sh"], foreground: { argv: ["x"], name: "x", pid: pid + 1 }, labels, name: null, pid, reason: null, state: "live" }));
}
`;

// A stand-in program: appends what it was run with, where, and the labels at that moment.
const FAKE_PROGRAM = `#!${process.execPath}
const fs = require("fs");
const path = require("path");
const s = fs.existsSync(process.env.FAKE_HC_STATE) ? JSON.parse(fs.readFileSync(process.env.FAKE_HC_STATE, "utf8")) : { labels: {} };
fs.appendFileSync(process.env.FAKE_RUNS, JSON.stringify({ name: path.basename(process.argv[1]), args: process.argv.slice(2), cwd: process.cwd(), labels: s.labels }) + "\\n");
`;

let root;
before(() => {
  root = mkdtempSync(join(tmpdir(), "relaunch-shell-"));
  mkdirSync(join(root, "bin"));
  writeFileSync(join(root, "bin", "hc"), FAKE_HC);
  for (const name of ["lazygit", "fish", "nvim"]) writeFileSync(join(root, "bin", name), FAKE_PROGRAM);
  for (const name of ["hc", "lazygit", "fish", "nvim"]) chmodSync(join(root, "bin", name), 0o755);
});
after(() => rmSync(root, { recursive: true, force: true }));

let n = 0;
/** A fresh terminal: its labels, where its programs log, its own folder, and mod.json settings. */
function terminal({ labels = {}, settings: given } = {}) {
  const dir = join(root, `t${++n}`);
  mkdirSync(join(dir, "mod"), { recursive: true });
  mkdirSync(join(dir, "work dir"), { recursive: true });
  writeFileSync(join(dir, "state.json"), JSON.stringify({ labels, calls: [] }));
  writeFileSync(join(dir, "mod", "mod.json"), JSON.stringify({ place: "none", title: "Relaunch", settings: given }, null, 2));
  writeFileSync(join(dir, "mod", "relaunch.sh"), readFileSync(join(MOD, "relaunch.sh")));
  return {
    dir,
    cwd: join(dir, "work dir"),
    env: {
      PATH: `${join(root, "bin")}:${process.env.PATH}`,
      HOME: dir,
      XDG_RUNTIME_DIR: dir,
      TERM: "dumb",
      HC_TERMINAL_ID: "t1",
      RELAUNCH_HC: join(root, "bin", "hc"),
      FAKE_HC_STATE: join(dir, "state.json"),
      FAKE_HC_PIDFILE: join(dir, "pid"),
      FAKE_RUNS: join(dir, "runs.jsonl"),
    },
    state: () => JSON.parse(readFileSync(join(dir, "state.json"), "utf8")),
    runs: () => (existsSync(join(dir, "runs.jsonl")) ? readFileSync(join(dir, "runs.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []),
  };
}

const ARGS = { bash: ["--norc", "--noprofile", "-i"], zsh: ["-f", "-i"] };
/** What the shell runs first: be the terminal's own shell (or not), run `pre`, then source relaunch.sh. */
const prelude = (t, { root: isRoot = true, pre = "" } = {}) =>
  `${isRoot ? `printf %s $$ > "${t.env.FAKE_HC_PIDFILE}"` : `printf 1 > "${t.env.FAKE_HC_PIDFILE}"`}\n${pre}\n` +
  `__relaunch_mod="${join(t.dir, "mod")}"\n. "$__relaunch_mod/relaunch.sh"\n`;

/** `script` with -c: no prompt, so precmd is called by hand. */
function runC(shell, t, script, opts) {
  const r = spawnSync(shell, [...ARGS[shell], "-c", prelude(t, opts) + script], { cwd: t.cwd, env: t.env, encoding: "utf8", timeout: 20000 });
  assert.equal(r.error, undefined);
  return r;
}

/** Lines typed at the prompt of an interactive shell reading stdin: its hooks fire as at a keyboard. */
function runTyped(shell, t, lines) {
  const r = spawnSync(shell, ARGS[shell], { cwd: t.cwd, env: t.env, input: `${prelude(t)}${lines.join("\n")}\nexit\n`, encoding: "utf8", timeout: 20000 });
  assert.equal(r.error, undefined);
  return r;
}

const RECORD = ["relaunch.line", "relaunch.via", "relaunch.cwd", "relaunch.shell", "relaunch.boot", "relaunch.argv"];
const recordOf = (labels) => Object.fromEntries(Object.entries(labels).filter(([k]) => RECORD.includes(k)));

for (const shell of ["bash", "zsh"]) {
  group(shell, { skip: !has(shell) && `${shell} is not installed` }, () => {
    test("the built-in lists are the mod's", () => {
      const t = terminal();
      const r = runC(shell, t, 'printf "%s|%s" "$__relaunch_programs_builtin" "$__relaunch_shells_builtin"');
      const [programs, shells] = r.stdout.split("|");
      assert.deepEqual(programs.split(" "), PROGRAMS);
      assert.deepEqual(shells.split(" "), SHELLS);
    });

    for (const given of [undefined, { programs: ["npm", "!top"], shells: ["!fish", "bash"] }, { programs: ["lazygit", "!*"] },
      { programs: ["!htop", "htop", "a.b+c-d"] }, { programs: ["rm -rf /", "!", "ok-name", "-x"] }, { programs: "lazygit" }]) {
      test(`settings read the same as the mod reads them: ${JSON.stringify(given)}`, () => {
        const t = terminal({ settings: given });
        const r = runC(shell, t, 'printf "%s|%s" "$__relaunch_programs" "$__relaunch_shells"');
        const [programs, shells] = r.stdout.split("|").map((s) => s.trim().split(/ +/).filter(Boolean).sort());
        const want = settings(given);
        assert.deepEqual(programs, [...want.programs].sort());
        assert.deepEqual(shells, [...want.shells].sort());
      });
    }

    test("encoding and the plain-command check match the mod's", () => {
      const t = terminal();
      const samples = ['nvim "a b".md', "C:\\dir\\x", "100% done %22", "lazygit", "  FOO=1 /usr/bin/htop -d 5", "make && lazygit",
        "vim $(ls)", "vi `ls`", "top >x", "nvim $FILE", "'nvim' x", "X=1", "(lazygit)"];
      const script = samples.map((s, i) => `s${i}=${shQuote(s)}; __relaunch_enc "$s${i}"; e=$__relaunch_val; __relaunch_dec "$e"; ` +
        `if __relaunch_program "$s${i}"; then w=$__relaunch_path; else w=-; fi; printf '%s\\t%s\\t%s\\n' "$e" "$__relaunch_val" "$w"`).join("\n");
      const lines = runC(shell, t, script).stdout.split("\n").filter(Boolean);
      samples.forEach((s, i) => {
        const [e, back, word] = lines[i].split("\t");
        assert.equal(e, encode(s), s);
        assert.equal(back, decode(encode(s)), s);
        assert.equal(word, program(s)?.path ?? "-", s);
      });
    });

    test("a kept program typed at the root's prompt is remembered while it runs, and forgotten after", () => {
      const t = terminal();
      runTyped(shell, t, ['lazygit one "two three"', "ls >/dev/null"]);
      const [run] = t.runs();
      assert.deepEqual(run.args, ["one", "two three"]);
      assert.equal(decode(run.labels["relaunch.line"]), 'lazygit one "two three"');
      assert.equal(decode(run.labels["relaunch.cwd"]), t.cwd);
      assert.equal(run.labels["relaunch.boot"], BOOT);
      assert.equal(run.labels["relaunch.shell"], run.labels["relaunch.hook"], "the root shell's pid");
      assert.deepEqual(recordOf(t.state().labels), {}, "gone once back at the prompt");
      assert.ok(t.state().labels["relaunch.hook"], "the hook stays");
    });

    test("an alias is remembered as what it runs", () => {
      const t = terminal();
      runTyped(shell, t, ["alias lg='lazygit -p x'", "lg"]);
      assert.equal(decode(t.runs()[0].labels["relaunch.line"]), "lazygit -p x");
    });

    test("compound lines and programs off the list are not remembered", () => {
      const t = terminal({ settings: { programs: ["!nvim"] } });
      runTyped(shell, t, ["true && lazygit", "nvim x"]);
      const runs = t.runs();
      assert.equal(runs.length, 2);
      for (const run of runs) assert.equal(run.labels["relaunch.line"], undefined, run.name);
    });

    test("a kept shell started from the root is remembered as the shell to come back in", () => {
      const t = terminal();
      runC(shell, t, '__relaunch_command "zsh -l"; printf done');
      const labels = t.state().labels;
      assert.equal(labels["relaunch.via"], "zsh");
      assert.equal(labels["relaunch.line"], undefined);
      assert.equal(labels["relaunch.shell"], labels["relaunch.hook"]);
    });

    test("a shell inside the terminal's own writes down only its program and folder", () => {
      const t = terminal({ labels: { "relaunch.via": "zsh", "relaunch.shell": "1", "relaunch.boot": BOOT } });
      runC(shell, t, '__relaunch_command "lazygit"; printf "%s" "$__relaunch_nested"', { root: false });
      let labels = t.state().labels;
      assert.equal(labels["relaunch.line"], "lazygit");
      assert.equal(labels["relaunch.via"], "zsh", "the root's part stays");
      assert.equal(labels["relaunch.shell"], "1");
      runC(shell, t, "__relaunch_precmd", { root: false });
      labels = t.state().labels;
      assert.equal(labels["relaunch.line"], undefined, "back at its prompt");
      assert.equal(decode(labels["relaunch.cwd"]), t.cwd);
      assert.equal(labels["relaunch.via"], "zsh");
    });

    test("a nested shell started by a hooked root never asks hc who it is", () => {
      const t = terminal();
      const r = runC(shell, t, 'printf "%s" "$__relaunch_nested"', { root: false, pre: 'RELAUNCH_ROOT="t1:1"' });
      assert.equal(r.stdout, "1");
      assert.deepEqual(t.state().calls, []);
    });

    test("after a restart the root runs the lost program once, in its folder", () => {
      const t = terminal();
      const folder = join(t.dir, `it's "here" 100%`);
      mkdirSync(folder);
      const labels = { "relaunch.line": encode('lazygit -p "a b"'), "relaunch.cwd": encode(folder), "relaunch.shell": "1", "relaunch.boot": BOOT };
      writeFileSync(t.env.FAKE_HC_STATE, JSON.stringify({ labels, calls: [] }));
      runC(shell, t, "__relaunch_precmd; __relaunch_precmd; pwd > here");
      const runs = t.runs();
      assert.equal(runs.length, 1, "once");
      assert.deepEqual(runs[0].args, ["-p", "a b"]);
      assert.equal(runs[0].cwd, folder);
      assert.equal(runs[0].labels["relaunch.shell"], runs[0].labels["relaunch.hook"], "claimed by the new shell while it runs");
      assert.deepEqual(recordOf(t.state().labels), {}, "forgotten once it ends");
      assert.ok(existsSync(join(folder, "here")), "the shell itself is left in that folder");
    });

    test("a program that ran inside a kept shell comes back inside that shell", () => {
      const t = terminal();
      const labels = { "relaunch.via": "fish", "relaunch.line": encode("nvim 'a b'"), "relaunch.shell": "1", "relaunch.boot": BOOT };
      writeFileSync(t.env.FAKE_HC_STATE, JSON.stringify({ labels, calls: [] }));
      runC(shell, t, "__relaunch_precmd");
      const [run] = t.runs();
      assert.equal(run.name, "fish");
      assert.deepEqual(run.args, ["-ic", "nvim 'a b'; exec fish -i"]);
    });

    test("a program run by a full path that is gone comes back by name", () => {
      const t = terminal();
      writeFileSync(t.env.FAKE_HC_STATE, JSON.stringify({ labels: { "relaunch.line": encode("/gone/bin/lazygit x"), "relaunch.shell": "1" }, calls: [] }));
      runC(shell, t, "__relaunch_precmd");
      assert.deepEqual(t.runs()[0].args, ["x"]);
    });

    for (const { why, labels, keeps = false, settings: given, pre = "" } of [
      // The record names the shell reading it: written with that shell's pid before it sources the file.
      { why: "the record is this shell's own", labels: { "relaunch.line": "lazygit", "relaunch.boot": BOOT }, keeps: true,
        pre: '"$RELAUNCH_HC" label t1 "relaunch.shell=$$" >/dev/null' },
      { why: "Revive brings the terminal back", labels: { "relaunch.line": "lazygit", "relaunch.shell": "1", "revive.session": "abc" }, keeps: true },
      { why: "the line is more than one command", labels: { "relaunch.line": encode("lazygit; touch pwned"), "relaunch.shell": "1" } },
      { why: "the program is off the list", labels: { "relaunch.line": "nvim", "relaunch.shell": "1" }, settings: { programs: ["!nvim"] } },
      { why: "the shell is off the list", labels: { "relaunch.via": "bash", "relaunch.shell": "1" } },
      { why: "its folder is gone", labels: { "relaunch.line": "lazygit", "relaunch.cwd": "/gone/away", "relaunch.shell": "1" } },
    ]) {
      test(`nothing runs when ${why}`, () => {
        const t = terminal({ settings: given });
        writeFileSync(t.env.FAKE_HC_STATE, JSON.stringify({ labels, calls: [] }));
        const r = runC(shell, t, "__relaunch_precmd", { pre });
        assert.deepEqual(t.runs(), []);
        assert.ok(!existsSync(join(t.cwd, "pwned")));
        if (keeps) assert.ok(t.state().labels["relaunch.line"], "left as it is");
        else assert.deepEqual(recordOf(t.state().labels), {}, "a record that can't come back is dropped");
        if (why === "its folder is gone") assert.match(r.stderr, /relaunch: skipped lazygit \(\/gone\/away is gone\)/);
      });
    }

    test("without hc it stays out of the way", () => {
      const t = terminal();
      const r = spawnSync(shell, ARGS[shell], {
        cwd: t.cwd, env: { ...t.env, RELAUNCH_HC: join(t.dir, "no-hc") }, encoding: "utf8",
        input: `${prelude(t)}lazygit\nprintf 'status=%s\\n' "$?"\nexit\n`,
      });
      assert.match(r.stdout, /status=0/);
      assert.equal(t.runs().length, 1);
    });

    test("a program killed by the terminal's hangup keeps its record for the next shell", () => {
      const t = terminal();
      runC(shell, t, '__relaunch_command "lazygit"; (exit 129); __relaunch_precmd');
      assert.equal(t.state().labels["relaunch.line"], "lazygit");
      runC(shell, t, '__relaunch_command "lazygit"; (exit 0); __relaunch_precmd');
      assert.equal(t.state().labels["relaunch.line"], undefined, "quitting it still forgets it");
    });

    test("a nested shell whose terminal shell is gone keeps the record", () => {
      const t = terminal({ labels: { "relaunch.via": "zsh", "relaunch.line": "lazygit", "relaunch.shell": "1" } });
      // A pid that is certainly gone: a child that already ended.
      const gone = '( exit 0 ) & p=$!; wait "$p"; RELAUNCH_ROOT="t1:$p"';
      runC(shell, t, "__relaunch_dirty=1; (exit 1); __relaunch_precmd", { root: false, pre: gone });
      assert.equal(t.state().labels["relaunch.line"], "lazygit");
      runC(shell, t, '__relaunch_dirty=1; (exit 1); __relaunch_precmd', { root: false, pre: `RELAUNCH_ROOT="t1:${process.pid}"` });
      assert.equal(t.state().labels["relaunch.line"], undefined, "with its terminal shell alive it forgets as usual");
    });

    test("the prompt keeps the last command's exit status", () => {
      const t = terminal();
      const r = runC(shell, t, "false; __relaunch_precmd; printf 'status=%s' \"$?\"");
      assert.match(r.stdout, /status=1/);
    });
  });
}

function shQuote(s) {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}
