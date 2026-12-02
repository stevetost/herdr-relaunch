# Relaunch

A small `↻` counter in the window's chrome. While you work it counts the terminals running a program it would bring back (lazygit, nvim, htop, ...). After a reboot or a herdr-core restart, when those terminals come back as bare shells, it types each program back in, in its folder, and a toast says what came back.

![Relaunch](preview.png)

## What you see

- One block, 40px wide, best at the end of the tab bar row (42px high). Background `chrome`, text 12px, centered.
- Text: `↻` when nothing is kept, `↻ N` when N terminals carry a record, `↻ !` when the settings have a problem.
- Text color: `dim` for `↻`, `muted` for `↻ N`, `blocked` for `↻ !`; `foreground` on hover.
- Toasts:
  - after a relaunch: title `Relaunched N program(s)`, one line per terminal `<where>: <command>` (`where` is the terminal's `where` label, else its address), level `success`;
  - when a folder is gone: an extra line `Skipped <where>: <command> (<folder> is gone)`, level `warning` (title `Relaunch skipped N program(s)` when nothing came back);
  - on a click: `Relaunch keeps N` (or `Relaunch: nothing running`), the kept terminals and `Watching: <every name>`;
  - settings problems: `Relaunch settings`, one line per problem, level `warning`, once at load and again on a click.

## How it behaves

Every 3 s, for each terminal in `terminals()` that is `live`, local (no `/` in its address) and has a `pid`:

1. **Record.** If the foreground process is not the terminal's own shell (`foreground.pid !== pid`) and its name or `basename(argv[0])` is a kept program, the terminal gets the labels `relaunch.argv` (JSON array), `relaunch.cwd` (the foreground's cwd), `relaunch.shell` (the terminal's pid) and `relaunch.boot` (`/proc/sys/kernel/random/boot_id`), written only when they change. A kept shell in the foreground is recorded as `[shell]`. A kept program whose parent chain (up to 6 hops through `/proc/<pid>/stat`, stopping at the terminal's pid) holds a kept shell is recorded as `[shell, "-ic", "<cmd>; exec <shell> -i"]`. An `argv[0]` under `/tmp/`, `/var/tmp/`, `/run/`, `/nix/store/` or containing `/.mount_` is recorded by its basename. Anything else in the foreground, or the bare shell, clears the four labels.
2. **Relaunch.** A record whose `shell` differs from the terminal's pid, or whose `boot` differs from this boot, belongs to a shell that is gone:
   - a terminal with a `revive.session` label and no `revive.failed` is left to Revive;
   - each `<address>:<pid>` is handled once per mod lifetime;
   - if the new shell's foreground is not idle 30 s after it was first seen (its rc files ran something), the labels are cleared and nothing is typed;
   - once the shell has been idle at least 1.5 s: if `relaunch.cwd` is not a folder (`exec("test", ["-d", cwd])`), the labels are cleared and the terminal is listed as skipped; if `argv[0]` is an absolute path that fails `test -x`, its basename is used; `relaunch.shell`/`relaunch.boot` are set to the new shell, and `hc send <address> " [cd -- <cwd> && ]<command>"` types it, the `cd` only when the shell's cwd differs.
3. A click on the block shows the click toast above.

## Built from

- `mods/relaunch/mod.json`: `{"place": "none", "title": "Relaunch", "version": "1.0.0", "settings": {"programs": [], "shells": []}}`. `place: none`: the person adds the block to their layouts.
- `mods/relaunch/lib/core.js`, pure, no `herdr` import (tested with `node --test`): the built-in lists, `settings(given)` (each name added, `!name` removed, `!*` drops the built-in list; names match `^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$`; unknown keys and bad entries become `problems`), `record(labels)`, `portable(argv)`, `describe(argv)` (`zsh › lazygit` for the `-ic` form), `typed(rec, shellCwd)`, shell quoting (`'...'` unless the word is `[A-Za-z0-9_/.,:=@%+-]+`).
- `mods/relaunch/main.js`: a `View` with a `cx.timer.every(3000)` loop that does nothing under `checking()`, settings read from its own `mod.json` with `readTextFile` on first tick.
- `herdr` functions: `terminals()`, `theme()`, `hc(["label", ...])`, `hc(["send", ...])`, `exec("test", ...)`, `readTextFile` (`/proc/<pid>/stat`, `boot_id`, `mod.json`), `appHome()`, `notify()`, `checking()`.
- No art; no network; no keys.

## Watch out

- The mod lives only while its block is in the shown layout. Put the block in every layout the person uses, or nothing is recorded or relaunched there.
- The leading space matters: without it every relaunch lands in shell history. zsh needs `setopt HIST_IGNORE_SPACE` for that.
- `hc send` presses Enter after pasting; never send a record into a terminal whose foreground is not its own shell.
- Clear the labels whenever the foreground stops being a kept program, or an old command comes back days later.
- Terminal labels are shared by every mod: keep the `relaunch.` prefix.
- Linux only: it reads `/proc`.

## Done when

- `npm test` passes and `herdr-app check mods/relaunch` passes.
- With the block shown, running `lazygit` in a terminal gives it `relaunch.argv=["lazygit"]` within 3 s and the counter goes up; quitting lazygit clears the labels and the counter goes down.
- In a new tab, setting `relaunch.argv=["top","-d","5"]`, `relaunch.cwd=/tmp`, `relaunch.shell=1` and this boot's id makes `top -d 5` start there within ~5 s, a `Relaunched 1 program` toast shows, and `history` in that shell does not list the line (bash with `HISTCONTROL=ignoreboth`).
- The same with `relaunch.cwd=/nonexistent` types nothing, clears the labels and toasts `Skipped ...`.
- The same with `relaunch.argv=["/nonexistent/bin/top"]` types ` top`.
- A terminal that also has `revive.session` is left untouched.
