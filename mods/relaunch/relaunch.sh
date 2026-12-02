# Relaunch's shell integration, for bash and zsh. The rc block `relaunch.mjs install` writes sources it
# in every interactive shell of a Herdr terminal, so it works whatever layout is shown, app open or not.
#
# Remembers: when the terminal's own shell (its root) starts a kept program, the terminal gets the labels
#   relaunch.line   the command line as it ran (aliases expanded), %-encoded: % \ " as %25 %5C %22
#   relaunch.cwd    the folder, %-encoded the same way
#   relaunch.shell  relaunch.boot   the root shell's pid and this boot's id
# A kept shell started from the root is remembered as relaunch.via=<shell>; a kept program run in that
# shell sets relaunch.line beside it. Back at the root's prompt, the labels go.
# Relaunches: a root shell whose terminal carries the record of another shell (another pid or boot) runs
# that command at its first prompt, in the recorded folder, once. Nothing is typed, nothing lands in history.
# Every root shell sets relaunch.hook=<its pid>: the mod (main.js) leaves those terminals to this file.
# RELAUNCH_DEBUG=1 says why it did or didn't.

[ -n "${HC_TERMINAL_ID-}" ] || return 0
[ -n "${BASH_VERSION-}${ZSH_VERSION-}" ] || return 0
case $- in *i*) ;; *) return 0 ;; esac
[ -z "${__relaunch_loaded-}" ] || return 0
__relaunch_loaded=1
__relaunch_mod=${__relaunch_mod:-${HOME}/.config/herdr-app/mods/relaunch}

# The built-in lists; tests/shell.test.js keeps them equal to PROGRAMS and SHELLS in lib/core.js.
__relaunch_programs_builtin="lazygit lazydocker tig gitui vim nvim vi hx micro nano emacs htop btop top yazi ranger lf nnn k9s"
__relaunch_shells_builtin="zsh fish"

__relaunch_off=""
__relaunch_programs=" "
__relaunch_shells=" "
__relaunch_boot=""
__relaunch_nested=""
__relaunch_root_pid=""
__relaunch_dirty=""
__relaunch_cwd=""
__relaunch_armed=""
__relaunch_pending=""
__relaunch_pending_cwd=""
__relaunch_val=""
__relaunch_word=""
__relaunch_path=""

__relaunch_debug() {
  [ -z "${RELAUNCH_DEBUG-}" ] || printf 'relaunch: %s\n' "$*" >&2
}

__relaunch_label() {
  "${RELAUNCH_HC:-hc}" label "$HC_TERMINAL_ID" "$@" >/dev/null 2>&1
}

__relaunch_clear() {
  __relaunch_label relaunch.line= relaunch.via= relaunch.cwd= relaunch.shell= relaunch.boot= relaunch.argv=
}

__relaunch_enc() {
  [ -z "${ZSH_VERSION-}" ] || emulate -L zsh
  local v=$1
  v=${v//\%/%25}
  v=${v//\\/%5C}
  v=${v//\"/%22}
  __relaunch_val=$v
}

__relaunch_dec() {
  [ -z "${ZSH_VERSION-}" ] || emulate -L zsh
  local v=$1 dq='"' bs='\'
  v=${v//\%22/$dq}
  v=${v//\%5C/$bs}
  v=${v//\%25/%}
  __relaunch_val=$v
}

# A label's raw value from `hc` JSON. Our values never hold `"` or `\`, so JSON leaves them as they are.
__relaunch_get() {
  [ -z "${ZSH_VERSION-}" ] || emulate -L zsh
  case $1 in
    *"\"$2\":\""*) __relaunch_val=${1#*\"$2\":\"}; __relaunch_val=${__relaunch_val%%\"*} ;;
    *) __relaunch_val= ;;
  esac
}

# Sets __relaunch_path to the program a command line runs (its first word after VAR=value ones) and
# __relaunch_word to its name; fails unless the line is one plain command: no ; & | < > ( ) ` or newline.
__relaunch_program() {
  [ -z "${ZSH_VERSION-}" ] || emulate -L zsh
  local rest=$1 w
  __relaunch_word=
  __relaunch_path=
  case $rest in *[\;\&\|\<\>\(\)\`]*|*$'\n'*|*$'\r'*) return 1 ;; esac
  while :; do
    rest=${rest#"${rest%%[![:blank:]]*}"}
    w=${rest%%[[:blank:]]*}
    [ -n "$w" ] || return 1
    case $w in
      *=*)
        case ${w%%=*} in ''|[0-9]*|*[!A-Za-z0-9_]*) break ;; esac
        rest=${rest#"$w"}
        continue
        ;;
    esac
    break
  done
  case $w in *[\"\'\\]*) return 1 ;; esac
  __relaunch_path=$w
  __relaunch_word=${w##*/}
  [ -n "$__relaunch_word" ]
}

# One setting's names, space-padded: the built-in list, plus each name, less each `!name`, in order;
# `!*` anywhere starts from nothing. $1: the key, $2: the built-in list, $3: mod.json's settings object.
__relaunch_list() {
  [ -z "${ZSH_VERSION-}" ] || emulate -L zsh
  local out=" $2 " rest e name
  __relaunch_val=$out
  case $3 in *"\"$1\""*) ;; *) return 0 ;; esac
  rest=${3#*\"$1\"}
  rest=${rest#"${rest%%[!:[:blank:]]*}"}
  case $rest in '['*) ;; *) return 0 ;; esac
  rest=${rest#\[}
  rest=${rest%%\]*}
  case $rest in *'"!*"'*) out=" " ;; esac
  while :; do
    case $rest in *\"*\"*) ;; *) break ;; esac
    rest=${rest#*\"}
    e=${rest%%\"*}
    rest=${rest#*\"}
    name=${e#!}
    case $name in ''|[!A-Za-z0-9]*|*[!A-Za-z0-9._+-]*) continue ;; esac
    [ "${#name}" -le 64 ] || continue
    out=${out// $name / }
    case $e in '!'*) ;; *) out="$out$name " ;; esac
  done
  __relaunch_val=$out
}

__relaunch_names() {
  [ -z "${ZSH_VERSION-}" ] || emulate -L zsh
  local json=""
  [ ! -r "$__relaunch_mod/mod.json" ] || json=$(<"$__relaunch_mod/mod.json")
  json=${json//[[:space:]]/ }
  case $json in
    *'"settings"'*) json=${json#*\"settings\"}; json=${json%%\}*} ;;
    *) json= ;;
  esac
  __relaunch_list programs "$__relaunch_programs_builtin" "$json"
  __relaunch_programs=$__relaunch_val
  __relaunch_list shells "$__relaunch_shells_builtin" "$json"
  __relaunch_shells=$__relaunch_val
}

# Before a command line runs: a kept program, or (from the root) a kept shell, is written down.
__relaunch_command() {
  [ -z "${ZSH_VERSION-}" ] || emulate -L zsh
  [ -z "$__relaunch_off" ] || return 0
  __relaunch_program "$1" || return 0
  local line cwd
  __relaunch_enc "$PWD"
  cwd=$__relaunch_val
  case $__relaunch_programs in
    *" $__relaunch_word "*)
      __relaunch_enc "$1"
      line=$__relaunch_val
      if [ -n "$__relaunch_nested" ]; then
        __relaunch_label "relaunch.line=$line" "relaunch.cwd=$cwd"
      else
        __relaunch_label "relaunch.line=$line" relaunch.via= "relaunch.cwd=$cwd" \
          "relaunch.shell=$$" "relaunch.boot=$__relaunch_boot" relaunch.argv=
      fi
      __relaunch_dirty=1
      __relaunch_debug "remembered $1"
      return 0
      ;;
  esac
  [ -z "$__relaunch_nested" ] || return 0
  case $__relaunch_shells in
    *" $__relaunch_word "*)
      __relaunch_label "relaunch.via=$__relaunch_word" relaunch.line= "relaunch.cwd=$cwd" \
        "relaunch.shell=$$" "relaunch.boot=$__relaunch_boot" relaunch.argv=
      __relaunch_dirty=1
      __relaunch_debug "remembered $__relaunch_word"
      ;;
  esac
}

# The remembered command, run as the person's own shell runs it (no `emulate`).
__relaunch_resume() {
  local cmd=$__relaunch_pending cwd=$__relaunch_pending_cwd
  __relaunch_pending=
  __relaunch_pending_cwd=
  if [ -n "$cwd" ] && [ "$cwd" != "$PWD" ]; then
    cd -- "$cwd" || return 0
  fi
  __relaunch_dirty=1
  eval "$cmd"
}

# Whether the terminal is going away: the program died of its hangup (SIGHUP, status 129), or the
# terminal's own shell is gone from under this nested one. The record then stays for the next shell.
__relaunch_hungup() {
  [ "$1" != 129 ] || return 0
  [ -n "$__relaunch_nested" ] && [ -n "$__relaunch_root_pid" ] || return 1
  ! { kill -0 "$__relaunch_root_pid" 2>/dev/null || [ -d "/proc/$__relaunch_root_pid" ]; }
}

# At every prompt: run what a restart took away (once), then forget what just ended.
__relaunch_precmd() {
  local __relaunch_rc=$?
  if [ -z "$__relaunch_off" ]; then
    if [ -n "$__relaunch_pending" ]; then
      __relaunch_resume
      __relaunch_rc=$?
    fi
    if __relaunch_hungup "$__relaunch_rc"; then
      __relaunch_debug "the terminal hung up: its record stays"
    elif [ -n "$__relaunch_nested" ]; then
      if [ -n "$__relaunch_dirty" ] || [ "$PWD" != "$__relaunch_cwd" ]; then
        __relaunch_enc "$PWD"
        __relaunch_label relaunch.line= "relaunch.cwd=$__relaunch_val"
        __relaunch_cwd=$PWD
        __relaunch_dirty=
      fi
    elif [ -n "$__relaunch_dirty" ]; then
      __relaunch_clear
      __relaunch_dirty=
    fi
  fi
  __relaunch_armed=
  return "$__relaunch_rc"
}

__relaunch_quote() {
  [ -z "${ZSH_VERSION-}" ] || emulate -L zsh
  local sq="'" q="'\\''"
  __relaunch_val="'${1//$sq/$q}'"
}

# As the shell starts: claim the terminal, and line up what a lost shell was running.
__relaunch_init() {
  [ -z "${ZSH_VERSION-}" ] || emulate -L zsh
  __relaunch_names
  [ ! -r /proc/sys/kernel/random/boot_id ] || __relaunch_boot=$(</proc/sys/kernel/random/boot_id)
  case ${RELAUNCH_ROOT-} in
    "$HC_TERMINAL_ID:$$") ;;
    "$HC_TERMINAL_ID:"*)
      __relaunch_nested=1
      __relaunch_dirty=1
      __relaunch_root_pid=${RELAUNCH_ROOT##*:}
      return 0
      ;;
  esac

  local j pid line via cwd shell boot what
  j=$("${RELAUNCH_HC:-hc}" label "$HC_TERMINAL_ID" "relaunch.hook=$$" --json 2>/dev/null) || j=
  case $j in
    *'"pid":'*) ;;
    *) __relaunch_off=1; __relaunch_debug "hc did not answer for $HC_TERMINAL_ID"; return 0 ;;
  esac
  # The terminal's own pid is the last "pid" key: the one before it is its foreground program's.
  pid=${j##*\"pid\":}
  pid=${pid%%[!0-9]*}
  if [ "$pid" != "$$" ]; then
    # A shell inside a terminal whose own shell does not run this file: write down programs only.
    __relaunch_nested=1
    __relaunch_dirty=1
    __relaunch_root_pid=$pid
    __relaunch_debug "a shell inside $HC_TERMINAL_ID's own"
    return 0
  fi
  RELAUNCH_ROOT="$HC_TERMINAL_ID:$$"
  export RELAUNCH_ROOT

  __relaunch_get "$j" relaunch.line
  __relaunch_dec "$__relaunch_val"
  line=$__relaunch_val
  __relaunch_get "$j" relaunch.via
  via=$__relaunch_val
  if [ -z "$line$via" ]; then
    __relaunch_debug "nothing remembered on $HC_TERMINAL_ID"
    return 0
  fi
  __relaunch_get "$j" relaunch.shell
  shell=$__relaunch_val
  __relaunch_get "$j" relaunch.boot
  boot=$__relaunch_val
  if [ "$shell" = "$$" ] && [ "$boot" = "$__relaunch_boot" ]; then
    __relaunch_debug "the record is this shell's"
    return 0
  fi
  case $j in
    *'"revive.session":"'*)
      case $j in
        *'"revive.failed":"'*) ;;
        *) __relaunch_debug "left to Revive"; return 0 ;;
      esac
      ;;
  esac
  __relaunch_get "$j" relaunch.cwd
  __relaunch_dec "$__relaunch_val"
  cwd=$__relaunch_val
  what=$line
  [ -z "$via" ] || what="$via${line:+ › $line}"

  if [ -n "$via" ]; then
    case $__relaunch_shells in
      *" $via "*) ;;
      *) __relaunch_clear; __relaunch_debug "$via is not a kept shell"; return 0 ;;
    esac
  fi
  if [ -n "$line" ]; then
    if ! __relaunch_program "$line"; then
      __relaunch_clear
      __relaunch_debug "not one plain command: $line"
      return 0
    fi
    case $__relaunch_programs in
      *" $__relaunch_word "*) ;;
      *) __relaunch_clear; __relaunch_debug "$__relaunch_word is not a kept program"; return 0 ;;
    esac
    # A program run by a full path that the reboot took away comes back by name, from PATH.
    case $__relaunch_path in
      /*) [ -x "$__relaunch_path" ] || line=${line/"$__relaunch_path"/"$__relaunch_word"} ;;
    esac
  fi
  if [ -n "$cwd" ] && [ ! -d "$cwd" ]; then
    __relaunch_clear
    printf 'relaunch: skipped %s (%s is gone)\n' "$what" "$cwd" >&2
    return 0
  fi

  __relaunch_label "relaunch.shell=$$" "relaunch.boot=$__relaunch_boot"
  if [ -n "$via" ] && [ -n "$line" ]; then
    __relaunch_quote "$line; exec $via -i"
    __relaunch_pending="$via -ic $__relaunch_val"
  elif [ -n "$via" ]; then
    __relaunch_pending=$via
  else
    __relaunch_pending=$line
  fi
  __relaunch_pending_cwd=$cwd
  __relaunch_debug "relaunching $what${cwd:+ in $cwd}"
}

__relaunch_init

if [ -n "${ZSH_VERSION-}" ]; then
  __relaunch_zsh_preexec() { __relaunch_command "$3"; }
  autoload -Uz add-zsh-hook
  add-zsh-hook preexec __relaunch_zsh_preexec
  add-zsh-hook precmd __relaunch_precmd
elif [ -n "${bash_preexec_imported-}${__bp_imported-}" ]; then
  # bash-preexec owns the DEBUG trap; join it.
  __relaunch_bp_preexec() { __relaunch_command "$1"; }
  preexec_functions+=(__relaunch_bp_preexec)
  precmd_functions+=(__relaunch_precmd)
else
  # bash: the DEBUG trap fires before each simple command. The first one of each entered line is the
  # program to look at: PS0 (bash 4.4+), expanded once the line is read, arms the trap without printing
  # anything. Older bash arms it from the prompt hook and skips PROMPT_COMMAND's own commands.
  __relaunch_one=x
  __relaunch_bash_debug() {
    [ -n "$__relaunch_armed" ] || return 0
    [ -z "${COMP_LINE-}" ] || return 0
    local c=$BASH_COMMAND p
    if [ -z "$__relaunch_ps0" ]; then
      for p in "${PROMPT_COMMAND[@]}"; do
        case $p in *"$c"*) return 0 ;; esac
      done
    fi
    __relaunch_armed=
    __relaunch_command "$c"
  }
  __relaunch_bash_install() {
    # `trap -p` prints nothing for DEBUG inside $(...), so the earlier trap is read back from a file.
    local f="${XDG_RUNTIME_DIR:-$HOME}/.relaunch-trap.$$" previous=""
    if trap -p DEBUG >"$f" 2>/dev/null; then
      read -r -d '' previous <"$f"
      command rm -f -- "$f"
    fi
    if [ -n "$previous" ]; then
      eval "set -- $previous"
      previous=$3
    fi
    # The earlier trap goes first: some read `$_`, which ours would change.
    trap "${previous:+$previous
}__relaunch_bash_debug" DEBUG
    if [ "${BASH_VERSINFO[0]}" -gt 4 ] || { [ "${BASH_VERSINFO[0]}" -eq 4 ] && [ "${BASH_VERSINFO[1]}" -ge 4 ]; }; then
      __relaunch_ps0=1
      PS0='${__relaunch_one:$((__relaunch_armed=1,0)):0}'"${PS0-}"
    else
      __relaunch_ps0=
    fi
  }
  __relaunch_bash_install
  unset -f __relaunch_bash_install
  __relaunch_bash_precmd() {
    local __relaunch_rc=$?
    __relaunch_precmd
    # Without PS0 the next command is armed here; with it, a prompt theme that rewrote PS0 gets ours back.
    if [ -z "$__relaunch_ps0" ]; then
      __relaunch_armed=1
    else
      case ${PS0-} in
        *__relaunch_armed*) ;;
        *) PS0='${__relaunch_one:$((__relaunch_armed=1,0)):0}'"${PS0-}" ;;
      esac
    fi
    return "$__relaunch_rc"
  }
  PROMPT_COMMAND="__relaunch_bash_precmd${PROMPT_COMMAND:+;$PROMPT_COMMAND}"
fi
