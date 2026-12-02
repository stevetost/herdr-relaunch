// Relaunch: brings terminal programs (lazygit, nvim, htop, ... and nested shells such as zsh) back
// into a terminal that lost them to a reboot or a herdr-core restart. Coding agents are Revive's
// (github.com/dmazlum/herdr-revive): Relaunch steps aside whenever a terminal carries a Revive record.
//
// The work is done by relaunch.sh, the shell integration `node relaunch.mjs install` puts in the rc
// files: it remembers and relaunches from inside each terminal's shell, whatever layout is shown and
// while the app is closed. A terminal whose own shell runs it carries `relaunch.hook=<its pid>`.
//
// This view is the counter (`↻ N`) and the fallback for terminals without the shell integration.
// Which programs: `settings` in this folder's mod.json (saving it reloads the mod; relaunch.sh reads it
// as each shell starts), over the built-in lists in ./lib/core.js:
//   "programs": names added to the built-in list, `!name` to take one out, `!*` to start empty;
//               matched against the foreground process (its name or argv[0]'s basename), they come
//               back with the same command line, in the same folder.
//   "shells":   the same for shells started inside the terminal's own shell; an idle one comes back
//               as itself, and a program running under one comes back inside it.
//
// Record (see LABELS in ./lib/core.js): `relaunch.line` (the command line, %-encoded), `relaunch.via`
// (the kept shell it runs in), `relaunch.cwd`, and `relaunch.shell` + `relaunch.boot`: the terminal
// program's pid and the boot it belongs to. Exiting the program (back at the terminal's own shell)
// or starting something else removes them, so only what was running when the shell was lost returns.
// Relaunch: a terminal whose labels name another shell (new pid or new boot) and whose foreground is
// its own idle shell gets ` cd -- <cwd> && <command>` typed in once, unless that folder is gone. A shell
// running relaunch.sh claims its record as it starts, so it is never typed in twice.
import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { terminals, theme, hc, exec, notify, readTextFile, appHome, checking } from "herdr";
import { LABELS, basename, byName, cleared, commandLine, describe, hooked, labelsFor, portable, program, record, settings, typed } from "./lib/core.js";

const MOD = "relaunch";
const POLL_MS = 3000;
const SETTLE_MS = 1500; // a new shell sits idle this long before anything is typed into it
const GRACE_MS = 30000; // a new shell's rc files may run commands in the foreground meanwhile

async function loadSettings() {
  try {
    return settings(JSON.parse((await readTextFile(`${appHome()}/mods/${MOD}/mod.json`)) ?? "{}").settings);
  } catch (e) {
    const fallback = settings(undefined);
    return { ...fallback, problems: [`mod.json could not be read: ${e.message}`] };
  }
}

// A process's own name and its parent's pid, from /proc.
async function procStat(pid) {
  const stat = await readTextFile(`/proc/${pid}/stat`);
  if (!stat) return null;
  const rest = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return { comm: stat.slice(stat.indexOf("(") + 1, stat.lastIndexOf(")")), ppid: Number(rest[1]) };
}

// Whether `test <flag> <path>` passes on this machine. True when it can't be asked: the typed
// `cd -- <cwd> &&` still keeps a command out of a missing folder.
async function passes(flag, path) {
  try {
    return (await exec("test", [flag, path])).code === 0;
  } catch {
    return true;
  }
}

// The record for the terminal's foreground, or null when it is nothing this mod keeps.
async function wanted(t, cfg) {
  const fg = t.foreground;
  if (!fg || fg.pid === t.pid) return null;
  const cwd = fg.cwd ?? t.cwd ?? "";
  const shell = [fg.name, basename(fg.argv?.[0])].find((n) => cfg.shells.has(n));
  if (shell) return { line: "", via: shell, cwd };
  if (!cfg.programs.has(fg.name) && !cfg.programs.has(basename(fg.argv?.[0]))) return null;
  const line = commandLine(portable(fg.argv?.length ? fg.argv : [fg.name]));
  // Started from a shell inside the terminal's own: come back inside the nearest such shell too.
  let pid = fg.pid;
  for (let hop = 0; hop < 6; hop++) {
    const self = await procStat(pid);
    if (!self || self.ppid <= 1 || self.ppid === t.pid) break;
    pid = self.ppid;
    const parent = (await procStat(pid))?.comm;
    if (cfg.shells.has(parent)) return { line, via: parent, cwd };
  }
  return { line, via: "", cwd };
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const local = (t) => t.state === "live" && !String(t.address).includes("/") && Boolean(t.pid);

export default class Relaunch extends View {
  init(_props, cx) {
    this.firstSeen = new Map(); // `${address}:${pid}` -> when this shell was first seen
    this.done = new Set(); // `${address}:${pid}` already handled
    this.boot = null;
    this.cfg = null;
    this.busy = false;
    if (checking()) return;
    cx.timer.every(POLL_MS, (cx) => this.tick(cx));
    this.tick(cx);
  }

  tick(cx) {
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        if (this.cfg === null) {
          this.cfg = await loadSettings();
          if (this.cfg.problems.length) notify({ title: "Relaunch settings", body: this.cfg.problems.join("\n"), level: "warning" });
        }
        if (this.boot === null) this.boot = ((await readTextFile("/proc/sys/kernel/random/boot_id")) ?? "").trim();
        const relaunched = [];
        const skipped = [];
        for (const t of terminals()) {
          if (!local(t)) continue;
          const r = await this.step(t);
          if (r?.relaunched) relaunched.push(r.relaunched);
          if (r?.skipped) skipped.push(r.skipped);
        }
        if (relaunched.length || skipped.length) {
          notify({
            title: relaunched.length ? `Relaunched ${plural(relaunched.length, "program")}` : `Relaunch skipped ${plural(skipped.length, "program")}`,
            body: [...relaunched, ...skipped.map((s) => `Skipped ${s}`)].join("\n"),
            level: skipped.length ? "warning" : "success",
          });
        }
      } finally {
        this.busy = false;
        cx.notify();
      }
    });
  }

  async label(t, pairs) {
    await hc(["label", t.address, ...pairs]);
  }

  async step(t) {
    const rec = record(t.labels);
    const key = `${t.address}:${t.pid}`;
    const now = Date.now();
    if (!this.firstSeen.has(key)) this.firstSeen.set(key, now);
    const shellIdle = t.foreground?.pid === t.pid;

    if (rec && (rec.shell !== t.pid || rec.boot !== this.boot)) {
      // The shell that ran the program is gone; this one replaced it.
      const revive = t.labels?.["revive.session"] && !t.labels?.["revive.failed"];
      if (revive || this.done.has(key)) return null;
      if (!shellIdle) {
        if (now - this.firstSeen.get(key) > GRACE_MS) await this.label(t, cleared());
        return null;
      }
      if (now - this.firstSeen.get(key) < SETTLE_MS) return null;
      this.done.add(key);
      const where = t.labels?.where ?? t.address;
      if (rec.cwd && !(await passes("-d", rec.cwd))) {
        await this.label(t, cleared());
        return { skipped: `${where}: ${describe(rec)} (${rec.cwd} is gone)` };
      }
      // A program run by its full path that the reboot took away comes back by name, from PATH.
      const path = program(rec.line)?.path ?? "";
      const back = path.startsWith("/") && !(await passes("-x", path)) ? { ...rec, line: byName(rec.line) } : rec;
      await this.label(t, [`${LABELS.shell}=${t.pid}`, `${LABELS.boot}=${this.boot}`]);
      await hc(["send", t.address, typed(back, t.cwd)]);
      return { relaunched: `${where}: ${describe(back)}` };
    }

    // The terminal's own shell runs relaunch.sh: it records this terminal itself.
    if (hooked(t)) return null;
    const want = await wanted(t, this.cfg);
    if (!want) {
      if (rec) await this.label(t, cleared());
      return null;
    }
    const same = rec && rec.line === want.line && rec.via === want.via && rec.cwd === want.cwd && !t.labels?.[LABELS.argv];
    if (same) return null;
    await this.label(t, labelsFor(want, t.pid, this.boot));
    return null;
  }

  // A click lists what would come back, whether the shell integration is on, or what is wrong with the settings.
  show() {
    const problems = this.cfg?.problems ?? [];
    if (problems.length) {
      notify({ title: "Relaunch settings", body: problems.join("\n"), level: "warning" });
      return;
    }
    const live = terminals().filter(local);
    const kept = live.filter((t) => record(t.labels));
    const shell = live.filter(hooked).length;
    const watching = [...(this.cfg?.programs ?? []), ...(this.cfg?.shells ?? [])].join(", ");
    const integration = shell
      ? `Shell integration: on in ${shell} of ${plural(live.length, "terminal")}`
      : `Shell integration: off. For every layout and while the app is closed, run:\nnode ${appHome()}/mods/${MOD}/relaunch.mjs install`;
    notify({
      title: kept.length ? `Relaunch keeps ${kept.length}` : "Relaunch: nothing running",
      body: [...kept.map((t) => `${t.labels?.where ?? t.address}: ${describe(record(t.labels))}`), `Watching: ${watching}`, integration].join("\n"),
    });
  }

  render() {
    const th = theme();
    const kept = terminals().filter((t) => local(t) && record(t.labels)).length;
    const problems = this.cfg?.problems?.length ?? 0;
    const text = problems ? "↻ !" : kept ? `↻ ${kept}` : "↻";
    return h_flex().id("relaunch").size_full().items_center().justify_center().bg(th.chrome).text_size(12)
      .text_color(problems ? th.blocked : kept ? th.muted : th.dim)
      .hover((s) => s.text_color(th.foreground))
      .on_click(() => this.show())
      .child(div().child(text));
  }
}
