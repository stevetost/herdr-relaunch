import { test } from "node:test";
import assert from "node:assert/strict";
import { LABELS, describe, portable, quote, record, settings, typed } from "../mods/relaunch/lib/core.js";

test("no settings keeps the built-in lists", () => {
  const s = settings(undefined);
  assert.deepEqual(s.problems, []);
  for (const name of ["lazygit", "lazydocker", "nvim", "htop", "yazi", "k9s"]) assert.ok(s.programs.has(name), name);
  assert.deepEqual([...s.shells], ["zsh", "fish"]);
});

test("plain names add to the built-in list and !name takes one out", () => {
  const s = settings({ programs: ["npm", "!top"], shells: ["!fish", "bash"] });
  assert.deepEqual(s.problems, []);
  assert.ok(s.programs.has("npm"));
  assert.ok(s.programs.has("lazygit"));
  assert.ok(!s.programs.has("top"));
  assert.deepEqual([...s.shells].sort(), ["bash", "zsh"]);
});

test("!* drops the built-in list, wherever it is", () => {
  const s = settings({ programs: ["lazygit", "!*"] });
  assert.deepEqual([...s.programs], ["lazygit"]);
  assert.ok(s.shells.has("zsh"), "the other list keeps its defaults");
});

test("a later entry wins over an earlier one", () => {
  assert.ok(settings({ programs: ["!htop", "htop"] }).programs.has("htop"));
  assert.ok(!settings({ programs: ["htop", "!htop"] }).programs.has("htop"));
});

test("entries that are not program names are named and left out", () => {
  const s = settings({ programs: ["rm -rf /", 3, "!", "ok-name"] });
  assert.equal(s.problems.length, 3);
  assert.ok(s.programs.has("ok-name"));
  assert.ok(!s.programs.has("rm -rf /"));
});

test("a malformed settings object is reported and the defaults stay", () => {
  assert.deepEqual(settings({ programs: "lazygit" }).problems, ["settings.programs must be a list of program names"]);
  assert.ok(settings({ programs: "lazygit" }).programs.has("nvim"));
  assert.deepEqual(settings({ program: [] }).problems, ["settings.program is not a setting"]);
  assert.deepEqual(settings([]).problems, ["settings must be an object"]);
});

test("a record is read back from the terminal's labels", () => {
  const labels = { [LABELS.argv]: '["nvim","a b.txt"]', [LABELS.cwd]: "/srv/app", [LABELS.shell]: "4242", [LABELS.boot]: "b1" };
  assert.deepEqual(record(labels), { argv: ["nvim", "a b.txt"], cwd: "/srv/app", shell: 4242, boot: "b1" });
});

test("missing or damaged records read as none", () => {
  assert.equal(record(undefined), null);
  assert.equal(record({ [LABELS.argv]: "" }), null);
  assert.equal(record({ [LABELS.argv]: "not json" }), null);
  assert.equal(record({ [LABELS.argv]: "[]" }), null);
  assert.equal(record({ [LABELS.argv]: "[1]" }), null);
  assert.equal(record({ "resume.argv": '["lazygit"]' }), null, "another mod's labels are not ours");
});

test("the typed command starts with a space and changes folder only when needed", () => {
  assert.equal(typed({ argv: ["lazygit"], cwd: "/srv/app" }, "/srv/app"), " lazygit");
  assert.equal(typed({ argv: ["lazygit"], cwd: "/srv/app" }, "/home/me"), " cd -- /srv/app && lazygit");
  assert.equal(typed({ argv: ["lazygit"], cwd: "" }, "/home/me"), " lazygit");
  assert.equal(typed({ argv: ["nvim", "it's.md"], cwd: "/My Projects/x" }, undefined), ` cd -- '/My Projects/x' && nvim 'it'\\''s.md'`);
});

test("quoting leaves plain words alone", () => {
  assert.equal(quote("--flag=value"), "--flag=value");
  assert.equal(quote("a b"), "'a b'");
  assert.equal(quote("$HOME"), "'$HOME'");
});

test("a program run from a path a reboot removes is kept by its name", () => {
  assert.deepEqual(portable(["/tmp/.mount_Lazygit/usr/bin/lazygit", "-p", "x"]), ["lazygit", "-p", "x"]);
  assert.deepEqual(portable(["/nix/store/abc-neovim/bin/nvim", "f"]), ["nvim", "f"]);
  assert.deepEqual(portable(["/opt/apps/x.AppImage/.mount_y/bin/htop"]), ["htop"]);
  assert.deepEqual(portable(["/usr/bin/htop"]), ["/usr/bin/htop"]);
  assert.deepEqual(portable(["lazygit"]), ["lazygit"]);
});

test("a program run inside a nested shell is described as typed", () => {
  assert.equal(describe(["zsh", "-ic", "lazygit; exec zsh -i"]), "zsh › lazygit");
  assert.equal(describe(["nvim", "a b"]), "nvim 'a b'");
});
