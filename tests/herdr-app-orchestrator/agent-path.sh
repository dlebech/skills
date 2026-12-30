#!/usr/bin/env bash
# Checks agent-path.sh when it runs in a real terminal, as some agents run their commands: asking
# the login shell for its PATH must not hang (an interactive shell in a background process group
# stops itself and the timeout around it), with setsid and without it (macOS). It must still find
# a program in a folder only ~/.bashrc adds, and still give up on a shell that never answers.
# Uses a throwaway HOME. No model turns, nothing written outside a temporary folder.
#
# Usage: bash tests/herdr-app-orchestrator/agent-path.sh
set -uo pipefail

repo=$(cd "$(dirname "$0")/../.." && pwd)
script=$repo/skills/herdr-app-orchestrator/scripts/agent-path.sh
for c in python3 timeout; do command -v "$c" >/dev/null || { echo "needs $c" >&2; exit 1; }; done
bash=$(command -v bash)

tmp=$(cd "$(mktemp -d)" && pwd -P)
trap 'rm -rf "$tmp"' EXIT
failed=0
check() { # check <description> <got> <want>
  if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1"; echo "  got:  $(printf %q "$2")"; echo "  want: $(printf %q "$3")"; failed=1; fi
}

home=$tmp/home
mkdir -p "$home/tools" "$tmp/bin" "$tmp/bin-nosetsid"
cat >"$home/.bashrc" <<'RC'
case $- in *i*) ;; *) return ;; esac
echo "Welcome, have a banner"
export PATH="$HOME/tools:$PATH"
RC
echo '. ~/.bashrc' >"$home/.bash_profile"
printf '#!/bin/sh\n' >"$home/tools/kindtest-agent"; chmod +x "$home/tools/kindtest-agent"
printf '#!/bin/sh\nexec sleep 60\n' >"$tmp/silent-shell"; chmod +x "$tmp/silent-shell"
# A PATH with only what the script needs, with and without setsid.
for c in bash timeout sed tail sleep; do
  ln -s "$(command -v "$c")" "$tmp/bin/$c"; ln -s "$(command -v "$c")" "$tmp/bin-nosetsid/$c"
done
command -v setsid >/dev/null && ln -s "$(command -v setsid)" "$tmp/bin/setsid"

# Runs a command in a new terminal; prints its output and exit code, or "hung" after 15 seconds,
# and kills what it left running.
cat >"$tmp/in_terminal.py" <<'PY'
import os, pty, select, signal, subprocess, sys, time
pid, fd = pty.fork()
if pid == 0:
    os.execvp(sys.argv[1], sys.argv[1:])
out, status, end = b"", None, time.time() + 15
while status is None and time.time() < end:
    done, st = os.waitpid(pid, os.WNOHANG)
    if done:
        status = os.waitstatus_to_exitcode(st)
    while select.select([fd], [], [], 0.1)[0]:
        try:
            chunk = os.read(fd, 65536)
        except OSError:  # Linux: every program in the terminal has ended
            chunk = b""
        if not chunk:
            break
        out += chunk
if status is None:
    rows = subprocess.run(["ps", "-A", "-o", "pid=,ppid="], capture_output=True, text=True).stdout
    kids = {}
    for row in rows.splitlines():
        p, pp = map(int, row.split())
        kids.setdefault(pp, []).append(p)
    todo, tree = [pid], []
    while todo:
        p = todo.pop()
        tree.append(p)
        todo += kids.get(p, [])
    for p in tree:
        try:
            os.kill(p, signal.SIGKILL)
        except ProcessLookupError:
            pass
    print("hung")
else:
    print(out.decode().replace("\r\n", "\n").strip() + " exit " + str(status))
PY
look() { # look <PATH> <shell> <program>
  env -i HOME="$home" SHELL="$2" PATH="$1" "$(command -v python3)" "$tmp/in_terminal.py" "$bash" "$script" "$3"
}

# The cases are independent, so they run at the same time, each in its own terminal.
cases=()
for d in bin bin-nosetsid; do
  [ "$d" = bin ] && [ ! -e "$tmp/bin/setsid" ] && { echo "skip with setsid: not installed"; continue; }
  p=$tmp/$d; ln -s "$(command -v ps)" "$p/ps" # in_terminal.py uses ps to clean up after a hang
  look "$p" "$bash" kindtest-missing >"$tmp/$d.missing" &
  look "$p" "$bash" kindtest-agent >"$tmp/$d.found" &
  look "$p" "$tmp/silent-shell" kindtest-missing >"$tmp/$d.silent" &
  cases+=("$d")
done
wait
for d in "${cases[@]}"; do
  check "$d: a missing program ends with exit 1" "$(cat "$tmp/$d.missing")" " exit 1"
  check "$d: a program only ~/.bashrc's PATH has is found" "$(cat "$tmp/$d.found")" "$home/tools/kindtest-agent exit 0"
  check "$d: a shell that never answers is given up on" "$(cat "$tmp/$d.silent")" " exit 1"
done
exit $failed
