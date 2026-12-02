# Relaunch

After a reboot or a herdr-core restart, when terminals come back as bare shells, Relaunch brings back the programs that were running in them (lazygit, nvim, htop, ...), with the same command line, in the same folder. The work happens in each terminal's own shell (bash or zsh), so it holds in every layout and while the app is closed. A small `↻` counter in the window's chrome counts what is kept, and covers terminals whose shell has no integration.

![Relaunch](preview.png)

## What you see

- In a terminal: nothing while it remembers. After a restart, the program simply starts again at the first prompt; nothing is typed and nothing lands in history. A folder that is gone prints `relaunch: skipped <command> (<folder> is gone)` instead. `RELAUNCH_DEBUG=1` prints why it did or didn't.
- The optional block: 40px wide, best at the end of the tab bar row (42px high). Background `chrome`, text 12px, centered.
  - Text: `↻` when nothing is kept, `↻ N` when N local terminals carry a record, `↻ !` when the settings have a problem.
  - Text color: `dim` for `↻`, `muted` for `↻ N`, `blocked` for `↻ !`; `foreground` on hover.
- Toasts (from the block):
  - after it typed a program back (terminals without the shell integration): title `Relaunched N program(s)`, one line per terminal `<where>: <command>` (`where` is the terminal's `where` label, else its address), level `success`;
  - when a folder is gone: an extra line `Skipped <where>: <command> (<folder> is gone)`, level `warning` (title `Relaunch skipped N program(s)` when nothing came back);
  - on a click: `Relaunch keeps N` (or `Relaunch: nothing running`), the kept terminals, `Watching: <every name>`, and `Shell integration: on in N of M terminals`, or, when no terminal has it, `Shell integration: off` with the install command;
  - settings problems: `Relaunch settings`, one line per problem, level `warning`, once at load and again on a click.

## The record

Terminal labels, shared by both halves (`LABELS` in `lib/core.js`):

- `relaunch.line`: the command line to run again, %-encoded (`%` `\` `"` as `%25` `%5C` `%22`) so `hc`'s JSON never escapes it and a shell can read it with parameter expansion alone.
- `relaunch.via`: a kept shell the line runs inside (`zsh`), or an idle kept shell on its own.
- `relaunch.cwd`: the folder, %-encoded the same way.
- `relaunch.shell`, `relaunch.boot`: the pid of the terminal's own shell and `/proc/sys/kernel/random/boot_id`. A record whose shell or boot differs from the terminal's belongs to a shell that is gone.
- `relaunch.hook`: the pid of a terminal's own shell that runs `relaunch.sh`; not part of a record.
- `relaunch.argv`: Relaunch 1.0's JSON record; read as a line (`[shell, "-ic", "<cmd>; exec <shell> -i"]` as `via` + `line`) and cleared on the next write.

## How it behaves

### The shell integration: `relaunch.sh`

Sourced from the rc block in every interactive bash or zsh with `HC_TERMINAL_ID` set, once per shell.

1. **Names.** The built-in lists plus `settings` from `mod.json` (read with parameter expansion, no JSON tool), with the same rules as `settings()` in `lib/core.js`.
2. **Who it is.** A shell whose `RELAUNCH_ROOT` is `<terminal>:<other pid>` is nested (no `hc` call). Otherwise it runs `hc label <terminal> relaunch.hook=$$ --json`; the terminal's pid is the last `"pid"` key of that JSON. Equal to `$$`: it is the root, and exports `RELAUNCH_ROOT=<terminal>:$$`. Not equal: nested inside a root without the integration. No answer: it stays off.
3. **Relaunch (root, at start).** If the labels carry a record of another shell or boot: left alone when `revive.session` is set without `revive.failed`; dropped (labels cleared) when the line is not one plain command, its program or shell is off the lists, or its folder is gone (with the message above); otherwise claimed at once (`relaunch.shell=$$`, `relaunch.boot`) and run at the first prompt: `cd -- <folder>` when elsewhere, then `eval` of the line, the shell, or `<shell> -ic '<line>; exec <shell> -i'`. A full path that fails `-x` is replaced by its name.
4. **Remember.** Before each entered line (zsh `preexec` with the alias-expanded line; bash: bash-preexec when loaded, else a DEBUG trap that acts on the first simple command of a line, armed by a silent PS0 `${__relaunch_one:$((__relaunch_armed=1,0)):0}` on bash 4.4+, or by the prompt hook on older bash, which then skips PROMPT_COMMAND's own commands). A line counts when it is one plain command (no `; & | < > ( )`, backtick or newline); its program is its first word after `VAR=value` words, by name. A kept program: the root writes `line`, `cwd`, `shell`, `boot` and clears `via` and `argv`; a nested shell writes `line` and `cwd` only. A kept shell started by the root: `via`, `cwd`, `shell`, `boot`.
5. **Forget.** At each prompt: the root clears the record if it wrote one; a nested shell clears `line` and keeps `cwd` current. The prompt hook returns the status it was given.
6. **Keep the person's setup.** An earlier DEBUG trap is kept and runs first (`trap -p` prints nothing for DEBUG inside `$(...)`, so it is read back from a file in `$XDG_RUNTIME_DIR`); PS0 and PROMPT_COMMAND are prepended to, and a prompt theme that rewrites PS0 gets the arming back at the next prompt.

### The block: `main.js`

Every 3 s, for each terminal in `terminals()` that is `live`, local (no `/` in its address) and has a `pid`:

1. **Relaunch.** A record of a shell that is gone:
   - a terminal with a `revive.session` label and no `revive.failed` is left to Revive;
   - each `<address>:<pid>` is handled once per mod lifetime;
   - if the new shell's foreground is not idle 30 s after it was first seen (its rc files ran something), the labels are cleared and nothing is typed;
   - once the shell has been idle at least 1.5 s: a folder that is gone (`exec("test", ["-d", cwd])`) clears the labels and lists the terminal as skipped; a full path that fails `test -x` is replaced by its name; `relaunch.shell`/`relaunch.boot` are set to the new shell, and `hc send <address> " [cd -- <cwd> && ]<command>"` types it, the `cd` only when the shell's cwd differs.
   - A shell with the integration claims its record as it starts, so this only happens to terminals without it (or to a 1.0 record, which the shell leaves alone).
2. **Hooked terminals.** A terminal whose `relaunch.hook` is its pid is the shell's: nothing is recorded there.
3. **Record.** Otherwise, if the foreground is not the terminal's own shell and its name or `basename(argv[0])` is kept: a kept shell is recorded as `via`; a program as its command line (quoted words; an `argv[0]` under `/tmp/`, `/var/tmp/`, `/run/`, `/nix/store/` or containing `/.mount_` by its name), with `via` set to the nearest kept shell among its parents (up to 6 hops through `/proc/<pid>/stat`, stopping at the terminal's pid). Labels are written only when they change; anything else in the foreground clears them.
4. A click on the block shows the click toast above.

## Built from

- `mods/relaunch/mod.json`: `{"place": "none", "title": "Relaunch", "version": "1.1.0", "settings": {"programs": [], "shells": []}}`. `place: none`: the block is optional, added to layouts by hand.
- `mods/relaunch/relaunch.sh`: the shell integration above; bash and zsh, functions prefixed `__relaunch_`, `emulate -L zsh` in zsh for its own code but not around the `eval`.
- `mods/relaunch/relaunch.mjs`: `install [--zsh] [--bash]` (the shells that are installed, or those named), `uninstall`, `doctor` (JSON). The block, between `# >>> herdr-relaunch >>>` and `# <<< herdr-relaunch <<<`, sets `__relaunch_mod` (as `"$HOME/…"` under home) and sources `relaunch.sh` when `HC_TERMINAL_ID` is set; it goes to `${ZDOTDIR:-~}/.zshrc` (ZDOTDIR asked of `zsh -c`) and `~/.bashrc` (macOS: the first of `.bash_profile`, `.bash_login`, `.profile`). Installing again rewrites it in place.
- `mods/relaunch/lib/core.js`, pure, no `herdr` import: the built-in lists, `settings(given)` (each name added, `!name` removed, `!*` drops the built-in list; names match `^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$`; unknown keys and bad entries become `problems`), `encode`/`decode`, `program(line)`, `record(labels)`, `labelsFor`, `cleared`, `hooked(t)`, `portable(argv)`, `byName(line)`, `command(rec)`, `describe(rec)` (`zsh › lazygit`), `typed(rec, shellCwd)`, shell quoting (`'...'` unless the word is `[A-Za-z0-9_/.,:=@%+-]+`).
- `mods/relaunch/main.js`: a `View` with a `cx.timer.every(3000)` loop that does nothing under `checking()`, settings read from its own `mod.json` with `readTextFile` on first tick.
- `herdr` functions: `terminals()`, `theme()`, `hc(["label", ...])`, `hc(["send", ...])`, `exec("test", ...)`, `readTextFile` (`/proc/<pid>/stat`, `boot_id`, `mod.json`), `appHome()`, `notify()`, `checking()`.
- No art; no network; no keys.

## Watch out

- The block lives only while it is in the shown layout; the shell integration is what makes Relaunch independent of layouts. Point people at `relaunch.mjs install` first.
- The shell can only look at what it is asked to run: a function wrapping a program (`lg() { lazygit; }`) is matched by its own name, so it goes in `programs` as `lg`.
- Never record a compound line: `make && lazygit` would run `make` again after every reboot.
- Keep the prompt hook's exit status, and never print from PS0: prompt themes read `$?`, and PS0's output lands before every command.
- `hc send` presses Enter after pasting; the block never sends a record into a terminal whose foreground is not its own shell. The leading space keeps it out of history (zsh needs `setopt HIST_IGNORE_SPACE`).
- Clear the labels whenever the program ends, or an old command comes back days later.
- Terminal labels are shared by every mod: keep the `relaunch.` prefix.
- Linux only for the block (it reads `/proc`); the shell integration falls back to pids alone where there is no boot id.

## Done when

- `npm test` passes (core, relaunch.sh under bash and zsh against a stand-in `hc`, the installer) and `herdr-app check mods/relaunch` passes.
- After `node relaunch.mjs install`, in a new terminal: running `lazygit` gives it `relaunch.line=lazygit`, `relaunch.shell` equal to `relaunch.hook`, and this boot's id; quitting lazygit clears them, keeping `relaunch.hook`.
- Setting `relaunch.line=top -d 5`, `relaunch.cwd=/tmp`, `relaunch.shell=1` on a terminal and opening a new shell in it (`exec bash`, or a herdr-core restart) starts `top -d 5` in `/tmp` at the first prompt, and `history` does not list it.
- The same with `relaunch.cwd=/nonexistent` runs nothing, prints the skipped line and clears the labels; with `relaunch.line=/nonexistent/bin/top` it runs `top`; with `revive.session` set it is left untouched.
- Without the integration and with the block shown, the 1.0 behaviour holds: lazygit is recorded within 3 s, and a stale record is typed back with a `Relaunched 1 program` toast.
