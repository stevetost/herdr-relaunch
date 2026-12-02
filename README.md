# Relaunch

A mod for the [Herdr](https://herdr.dev) desktop app. When a reboot or a herdr-core restart brings your terminals back as bare shells, Relaunch types back the programs that were running in them: lazygit, nvim, htop, yazi, k9s and the rest, with the same arguments, in the same folder.

![Relaunch](preview.png)

Coding agents are not its job: [Revive](https://github.com/dmazlum/herdr-revive) brings those back with their conversations. Relaunch steps aside on any terminal Revive remembers, so the two run side by side without typing into the same terminal.

## Install

Ask your agent to add `herdr.dev/mods/stevetost/herdr-relaunch`, or by hand:

```sh
git clone https://github.com/stevetost/herdr-relaunch
cp -r herdr-relaunch/mods/relaunch ~/.config/herdr-app/mods/
```

Relaunch only runs while a layout that holds it is shown, so add a block for it to the layouts you use. It is small: a `↻ 3` counter, for example at the end of the tab bar:

```json
{ "id": "relaunch", "type": "block", "content": { "mod": "relaunch" }, "size": { "px": 40 } }
```

Then `herdr-app check ~/.config/herdr-app/mods/relaunch`.

## What it does

- **Remembers**: every 3 seconds it looks at each terminal's foreground program. A program on the list is written to the terminal's labels with its command line and folder. Quitting it, or starting anything else, clears them, so only what was running when the shell went away comes back.
- **Relaunches**: once a terminal shows a new shell (a new pid, or a new boot) that sits idle at its prompt, Relaunch types ` cd -- <folder> && <command>` into it, once.
  - The leading space keeps the line out of your shell history: bash with `HISTCONTROL=ignorespace` or `ignoreboth`, zsh with `setopt HIST_IGNORE_SPACE`, fish always.
  - `cd` is left out when the shell already starts in that folder.
  - A folder that no longer exists is skipped and named in the toast.
  - A program run by a full path that the reboot removed (under `/tmp`, an AppImage mount, the Nix store) comes back by its name, from `PATH`.
- **Tells you**: a toast lists what came back (`Relaunched 2 programs`) and what was skipped. Clicking the `↻` counter lists what it keeps now and which programs it watches.
- **Nested shells**: a program started from a `zsh` or `fish` you opened inside the terminal's own shell comes back inside that shell (`zsh › lazygit`), and an idle nested shell comes back as itself.

## Settings

In `mods/relaunch/mod.json`; saving the file reloads the mod.

```json
"settings": {
  "programs": ["npm", "!top"],
  "shells": []
}
```

- Each name is added to the built-in list; `!name` takes one out; `!*` starts from an empty list.
- Built-in programs: `lazygit lazydocker tig gitui vim nvim vi hx micro nano emacs htop btop top yazi ranger lf nnn k9s`.
- Built-in shells: `zsh fish`.
- A name is matched against the process name or the basename of its `argv[0]`.
- Only add programs that are safe to start twice. Never a command with side effects (`git push`, a migration).

A wrong entry turns the counter into `↻ !`; click it to read what is wrong.

## Limits

- Local terminals only; terminals on other machines are left alone.
- Environment variables are not restored (a virtualenv, `NVIM_APPNAME` set by an alias).
- The full command line is stored in the terminal's labels: keep secrets out of the arguments of listed programs.
- It runs only while a layout with its block is shown; another layout starts its mods fresh.

## Related

- [devicki/herdr-respawn](https://github.com/devicki/herdr-respawn): the same idea for the herdr TUI (`herdr server`), as a plugin.
- [ntindle/herdr-resurrect](https://github.com/ntindle/herdr-resurrect): tmux-resurrect-style snapshots for the herdr TUI.
- [dmazlum/herdr-revive](https://github.com/dmazlum/herdr-revive): coding agents, for the desktop app.

## Development

```sh
npm test                                   # node --test, the pure parts in mods/relaunch/lib/core.js
herdr-app check mods/relaunch              # loads the mod once
```

[RECIPE.md](RECIPE.md) describes the mod well enough for an agent to build it again from scratch.

## License

MIT
