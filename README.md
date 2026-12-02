# Relaunch

A mod for the [Herdr](https://herdr.dev) desktop app. When a reboot or a herdr-core restart brings your terminals back as bare shells, Relaunch brings back the programs that were running in them: lazygit, nvim, htop, yazi, k9s and the rest, with the same arguments, in the same folder. It works from inside each terminal's shell (bash or zsh), so it holds in every layout, and while the app is closed.

![Relaunch](preview.png)

Coding agents are not its job: [Revive](https://github.com/dmazlum/herdr-revive) brings those back with their conversations. Relaunch steps aside on any terminal Revive remembers, so the two run side by side without typing into the same terminal.

## Install

Ask your agent to add `herdr.dev/mods/stevetost/herdr-relaunch`, or by hand:

```sh
git clone https://github.com/stevetost/herdr-relaunch
cp -r herdr-relaunch/mods/relaunch ~/.config/herdr-app/mods/
node ~/.config/herdr-app/mods/relaunch/relaunch.mjs install
```

`install` adds a short block to `~/.zshrc` and `~/.bashrc` (only the shells you have; `--zsh` or `--bash` to pick). Shells started after that remember their programs; terminals already open need a new shell (`exec $SHELL`) or wait for the next restart. `relaunch.mjs uninstall` takes the block out again, `relaunch.mjs doctor` says where it is.

No Node? Paste the block yourself, at the end of the rc file:

```sh
# >>> herdr-relaunch >>>
if [ -n "${HC_TERMINAL_ID-}" ]; then
  __relaunch_mod="$HOME/.config/herdr-app/mods/relaunch"
  [ ! -f "$__relaunch_mod/relaunch.sh" ] || . "$__relaunch_mod/relaunch.sh"
fi
# <<< herdr-relaunch <<<
```

Optionally, show the `↻ 3` counter: add its block to a layout, for example at the end of the tab bar. It lists what is kept, and it also covers terminals whose shell has no integration (fish), while that layout is shown:

```json
{ "id": "relaunch", "type": "block", "content": { "mod": "relaunch" }, "size": { "px": 40 } }
```

Then `herdr-app check ~/.config/herdr-app/mods/relaunch`.

## What it does

- **Remembers**: when you start a program on the list from a terminal's shell, the terminal's labels get its command line (aliases expanded) and folder. Back at the prompt, they go, so only what was running when the shell went away comes back.
  - One plain command only: a line with `;`, `&&`, `|`, `<`, `>`, `(`, `)` or backticks is not remembered, so `make && lazygit` never runs `make` again.
  - `VAR=value` before the program stays part of the line.
- **Relaunches**: a new shell (a new pid, or a new boot) in a terminal that carries a record runs the program at its first prompt, once, in its folder. Nothing is typed and nothing lands in your history.
  - A folder that no longer exists is skipped: `relaunch: skipped lazygit (/old/repo is gone)`.
  - A program run by a full path that the reboot removed (under `/tmp`, an AppImage mount, the Nix store) comes back by its name, from `PATH`.
  - `RELAUNCH_DEBUG=1` prints why it did or didn't.
- **Nested shells**: a program started from a `zsh` or `fish` you opened inside the terminal's own shell comes back inside that shell (`zsh › lazygit`), and an idle nested shell comes back as itself.
- **The counter**: `↻ N` counts the terminals with a record; a click lists them, the programs it watches, and whether the shell integration is on. Where it is off, the counter does the job itself: every 3 seconds it looks at each terminal's foreground program, and types ` cd -- <folder> && <command>` into a new idle shell, with a toast (`Relaunched 2 programs`).

## Settings

In `mods/relaunch/mod.json`; saving the file reloads the counter, and every new shell reads it as it starts.

```json
"settings": {
  "programs": ["npm", "!top"],
  "shells": []
}
```

- Each name is added to the built-in list; `!name` takes one out; `!*` starts from an empty list.
- Built-in programs: `lazygit lazydocker tig gitui vim nvim vi hx micro nano emacs htop btop top yazi ranger lf nnn k9s`.
- Built-in shells: `zsh fish`.
- A name is matched against the first word of the command line (or the process name and the basename of its `argv[0]`, for the counter). A function that wraps a program, `lg() { lazygit; }`, goes in as its own name: `lg`.
- Only add programs that are safe to start twice. Never a command with side effects (`git push`, a migration).

A wrong entry turns the counter into `↻ !`; click it to read what is wrong.

## Limits

- Local terminals only; terminals on other machines are left alone.
- bash and zsh only; fish terminals rely on the counter's block being shown.
- Environment variables set before the program are not restored (an activated virtualenv); those on the command line are.
- The full command line is stored in the terminal's labels: keep secrets out of the arguments of listed programs.
- A prompt framework that takes over the DEBUG trap after the block runs may stop bash from remembering; bash-preexec (atuin, and others) is supported.

## Related

- [devicki/herdr-respawn](https://github.com/devicki/herdr-respawn): the same idea for the herdr TUI (`herdr server`), as a plugin.
- [ntindle/herdr-resurrect](https://github.com/ntindle/herdr-resurrect): tmux-resurrect-style snapshots for the herdr TUI.
- [dmazlum/herdr-revive](https://github.com/dmazlum/herdr-revive): coding agents, for the desktop app.

## Development

```sh
npm test                                   # node --test: lib/core.js, relaunch.sh under bash and zsh, the installer
herdr-app check mods/relaunch              # loads the mod once
```

[RECIPE.md](RECIPE.md) describes the mod well enough for an agent to build it again from scratch.

## License

MIT
