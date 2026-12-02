import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LABELS, byName, cleared, command, decode, describe, encode, hooked, labelsFor, portable, program, quote, record, settings, typed,
} from "../mods/relaunch/lib/core.js";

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

test("encoding leaves no quote or backslash for JSON to escape, and decodes back", () => {
  for (const s of ['nvim "a b".md', "C:\\dir\\x", "100% done %22 %5C %25", "Tài liệu/Đơn hàng"]) {
    const e = encode(s);
    assert.ok(!/["\\]/.test(e), e);
    assert.equal(decode(e), s);
  }
});

test("a record is read back from the terminal's labels", () => {
  const labels = { [LABELS.line]: encode('nvim "a b.txt"'), [LABELS.cwd]: encode("/srv/my app"), [LABELS.shell]: "4242", [LABELS.boot]: "b1" };
  assert.deepEqual(record(labels), { line: 'nvim "a b.txt"', via: "", cwd: "/srv/my app", shell: 4242, boot: "b1" });
  assert.deepEqual(record({ [LABELS.via]: "zsh", [LABELS.shell]: "7" }), { line: "", via: "zsh", cwd: "", shell: 7, boot: "" });
});

test("a Relaunch 1.0 argv record still reads, a program inside a shell included", () => {
  assert.equal(record({ [LABELS.argv]: '["nvim","a b.txt"]', [LABELS.cwd]: "/x" }).line, "nvim 'a b.txt'");
  assert.deepEqual(
    { ...record({ [LABELS.argv]: '["zsh","-ic","lazygit; exec zsh -i"]' }), shell: 0 },
    { line: "lazygit", via: "zsh", cwd: "", shell: 0, boot: "" },
  );
});

test("missing or damaged records read as none", () => {
  assert.equal(record(undefined), null);
  assert.equal(record({ [LABELS.line]: "" }), null);
  assert.equal(record({ [LABELS.argv]: "not json" }), null);
  assert.equal(record({ [LABELS.argv]: "[]" }), null);
  assert.equal(record({ [LABELS.argv]: "[1]" }), null);
  assert.equal(record({ [LABELS.via]: "rm -rf" }), null, "a shell that is no program name");
  assert.equal(record({ "resume.line": "lazygit" }), null, "another mod's labels are not ours");
});

test("only one plain command names a program", () => {
  assert.deepEqual(program("lazygit"), { path: "lazygit", name: "lazygit" });
  assert.deepEqual(program("  NVIM_APPNAME=x  /usr/bin/nvim a.md"), { path: "/usr/bin/nvim", name: "nvim" });
  assert.deepEqual(program("nvim $FILE"), { path: "nvim", name: "nvim" });
  for (const line of ["make && lazygit", "lazygit; rm -rf x", "htop | tee x", "vim $(ls)", "vi `ls`", "top >x", "(lazygit)", "a\nb", "'nvim' x", "", "X=1"]) {
    assert.equal(program(line), null, JSON.stringify(line));
  }
});

test("a program whose full path is gone comes back by name", () => {
  assert.equal(byName("/opt/old/bin/lazygit -p /opt/old/x"), "lazygit -p /opt/old/x");
  assert.equal(byName("FOO=1 /opt/htop -d 5"), "FOO=1 htop -d 5");
  assert.equal(byName("lazygit"), "lazygit");
});

test("the command runs the line, the shell, or the line inside the shell", () => {
  assert.equal(command({ line: "lazygit", via: "" }), "lazygit");
  assert.equal(command({ line: "", via: "zsh" }), "zsh");
  assert.equal(command({ line: "nvim 'a b'", via: "fish" }), `fish -ic 'nvim '\\''a b'\\''; exec fish -i'`);
  assert.equal(describe({ line: "lazygit", via: "zsh" }), "zsh › lazygit");
  assert.equal(describe({ line: "", via: "zsh" }), "zsh");
  assert.equal(describe({ line: "nvim x", via: "" }), "nvim x");
});

test("the typed command starts with a space and changes folder only when needed", () => {
  assert.equal(typed({ line: "lazygit", via: "", cwd: "/srv/app" }, "/srv/app"), " lazygit");
  assert.equal(typed({ line: "lazygit", via: "", cwd: "/srv/app" }, "/home/me"), " cd -- /srv/app && lazygit");
  assert.equal(typed({ line: "lazygit", via: "", cwd: "" }, "/home/me"), " lazygit");
  assert.equal(typed({ line: "nvim x", via: "", cwd: "/My Projects/x" }, undefined), ` cd -- '/My Projects/x' && nvim x`);
});

test("written labels encode the record, clear the 1.0 one, and read back the same", () => {
  const rec = { line: 'nvim "x"', via: "zsh", cwd: "/a b" };
  const pairs = labelsFor(rec, 12, "boot");
  assert.ok(pairs.includes(`${LABELS.argv}=`));
  const labels = Object.fromEntries(pairs.map((p) => p.split(/=(.*)/s).slice(0, 2)).filter(([, v]) => v !== ""));
  assert.deepEqual(record(labels), { ...rec, shell: 12, boot: "boot" });
  assert.ok(cleared().every((p) => p.endsWith("=")));
  assert.ok(!cleared().includes(`${LABELS.hook}=`), "forgetting a record keeps the shell's hook");
});

test("a terminal is the shell's own only while its own shell runs the integration", () => {
  assert.ok(hooked({ pid: 42, labels: { [LABELS.hook]: "42" } }));
  assert.ok(!hooked({ pid: 43, labels: { [LABELS.hook]: "42" } }), "a hook left by a shell that is gone");
  assert.ok(!hooked({ pid: 42, labels: {} }));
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
