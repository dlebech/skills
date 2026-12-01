#!/usr/bin/env bash
# Start an interactive agent in a hidden hc terminal and give it its first task.
#
# Usage: start-agent.sh --name NAME --cwd DIR --kind KIND --task-file FILE
#          [--model MODEL] [--shared DIR] [--arg ARG]... [--label K=V]...
#          [--no-parent] [--accept-trust] [--allow RULE]... [--print-settings]
#
# Claude Code gets its task on the command line, as its initial prompt: hc send
# pastes, and Claude Code wraps a long paste in <pasted_content>, so a task such as
# `/herdr-app-orchestrator ...` would arrive as text instead of running the skill.
# The prompt also waits behind the folder trust prompt. Every other kind launches
# with no task, and once it reports a status, gets it sent: kinds differ in how they
# take a first task (opencode's --prompt only fills its input box, pi sits idle
# while a local model loads). The task is a file, because it can hold the user's or
# a run's text, and a shell argument could run part of it; it goes to the agent as
# one argv entry, never parsed by a shell.
#
# The agent starts through the user's interactive shell (in-shell.sh), which execs it, so it has
# what ~/.bashrc sets up (nvm's node and npx, an installer's PATH), not only herdr-core's
# environment. It is still the terminal's root program, and its terminal ends when it exits.
#
#   --kind     claude, agy, pi or opencode (tested), codex or copilot (untested), or any
#              program. copilot starts on a session id of its own (--session-id), so it
#              can be resumed
#   --model    claude: sonnet; pi: provider/id; opencode: provider/id; agy: a model name, e.g. gemini-4-hydrogen-medium
#   --shared   claude and agy: allow reading and writing this absolute directory
#              without a permission prompt (agy: --add-dir). Both are also allowed
#              `hc send`, so they can report; other kinds have no such restriction
#   --allow    claude only: one more permission rule for its `permissions.allow`,
#              repeatable, e.g. --allow 'Bash(git add:*)'. Other kinds, agy too
#              (its rules are command(<prefix>), not Claude's syntax), ignore it
#              (with one warning)
#   --print-settings   claude and agy: print the --settings JSON and exit, starting
#              nothing. With --shared, agy's settings trust --cwd for the session, so a trust
#              prompt (and its permanent entry in agy's settings.json) does not come up.
#              Without it (an orchestrator) agy's own trust prompt appears and is saved.
#              agy merges --settings into the user's settings.json according to its
#              binary (MergeCliSettings); not verified for nested `permissions`, so a
#              user's own allow/ask/deny lists may not survive for the session
#   --arg      one extra argument for the agent, repeatable, e.g. --arg --auto
#   --no-parent        an independent agent, not this terminal's child (a run's
#              orchestrator, which must outlive the captain that started it)
#   --accept-trust     answer a folder trust prompt (Claude Code, agy) with "Yes".
#              Pass it only for a folder the user said to trust. Also resumes a
#              start that stopped at the prompt, under the same name
#
# Claude Code's trust prompt reports no status, and hc send is not refused there:
# its Enter would pick the default, "No, exit". agy's reports blocked ("Trust
# this folder?") with "Yes" selected, where hc send is refused; Enter accepts
# it. So this never sends until the agent reports ready.
#
# Prints one line:
#   started <address>      it took the task (exit 0)
#   unconfirmed <address>  sent, but it did not start; hc read it, do not resend (exit 6)
#   trust <address>        stopped at the trust prompt, still open (exit 4)
#   blocked <address>      another dialog is open; hc read it (exit 5)
#   exited <address>       the agent exited during startup; hc read it (exit 7)
#   timeout <address>      it never reported a status; hc read it (exit 8)
# Exits 1 if hc fails, 2 on bad usage.
set -uo pipefail

name= cwd= kind= task_file= model= shared= accept_trust= prompt_arg= ready_wait=${START_AGENT_WAIT:-120}
extra=() labels=() parent=() allow=() print_settings=
while [ $# -gt 0 ]; do
  case $1 in
    --name) name=$2; shift 2 ;;
    --cwd) cwd=$2; shift 2 ;;
    --kind) kind=$2; shift 2 ;;
    --task-file) task_file=$2; shift 2 ;;
    --model) model=$2; shift 2 ;;
    --shared) shared=$2; shift 2 ;;
    --arg) extra+=("$2"); shift 2 ;;
    --label) labels+=(--label "$2"); shift 2 ;;
    --no-parent) parent=(--no-parent); shift ;;
    --accept-trust) accept_trust=1; shift ;;
    --allow) allow+=("$2"); shift 2 ;;
    --print-settings) print_settings=1; shift ;;
    *) echo "start-agent.sh: unknown option $1" >&2; exit 2 ;;
  esac
done
if [ -z "$name" ] || [ -z "$cwd" ] || [ -z "$kind" ] || [ -z "$task_file" ]; then
  echo "usage: start-agent.sh --name NAME --cwd DIR --kind KIND --task-file FILE [options]" >&2
  exit 2
fi
[ -r "$task_file" ] || { echo "cannot read $task_file" >&2; exit 2; }
task=$(cat "$task_file")

# The program by its absolute path: hc run looks it up on Herdr's own PATH, which can lack the
# folder an installer added in ~/.bashrc (agent-path.sh). Not found anywhere: hc run says so.
bin=$("$(dirname "$0")/agent-path.sh" "$kind" 2>/dev/null) || bin=$kind

[ "$kind" = claude ] || [ ${#allow[@]} -eq 0 ] ||
  echo "start-agent.sh: --allow is ignored for kind $kind" >&2
case $kind in
  claude)
    argv=("$bin" ${model:+--model "$model"})
    # In --settings, since --add-dir and --allowedTools take every argument after them.
    # additionalDirectories only brings a folder into reach; writing still prompts.
    extra_allow=$(printf '%s\n' ${allow[@]+"${allow[@]}"} | jq -R . | jq -sc 'map(select(. != ""))')
    settings=$(jq -cn --arg dir "$shared" --argjson more "$extra_allow" '{permissions: (if $dir == "" then {allow: (["Bash(hc send:*)"] + $more)}
      else {additionalDirectories: [$dir],
        allow: (["Bash(hc send:*)", "Read(/\($dir)/**)", "Edit(/\($dir)/**)", "Write(/\($dir)/**)"] + $more)} end)}')
    [ -z "$print_settings" ] || { echo "$settings"; exit 0; }
    argv+=(--settings "$settings")
    prompt_arg=1 ;;
  agy)
    # --add-dir brings the shared folder into the workspace, so writing there needs no approval.
    # --settings is for this session only; the user's own settings.json is never touched.
    # permissions.allow takes command(<prefix>).
    settings=$(jq -cn '{permissions: {allow: ["command(hc send)"]}}')
    # Only task agents (--shared) get their worktree trusted this way, instead of through a prompt
    # whose answer agy saves for good (trustedWorkspaces would grow with every worktree). An
    # orchestrator's folder is trusted the normal, saved way (trust outcome / --accept-trust), so
    # a later revive (agy --resume, which passes no --settings) does not stop at the prompt again.
    if [ -n "$shared" ]; then
      abs_cwd=$(cd "$cwd" 2>/dev/null && pwd) || abs_cwd=$cwd
      settings=$(jq -c --arg cwd "$abs_cwd" '{trustedWorkspaces: [$cwd]} + .' <<<"$settings")
    fi
    [ -z "$print_settings" ] || { echo "$settings"; exit 0; }
    argv=("$bin" ${model:+--model "$model"} ${shared:+--add-dir "$shared"} --settings "$settings") ;;
  pi) argv=("$bin" ${model:+--model "$model"}) ;;
  opencode)
    argv=("$bin")
    # Its full-screen interface has no --model flag, and `opencode mini`, which
    # has, reports no status. Config from the environment needs a private server,
    # since the background service ignores it, and hc run does not pass on the
    # caller's environment, so the variable goes in the command (in-shell.sh execs env).
    [ -z "$model" ] ||
      argv=(env "OPENCODE_CONFIG_CONTENT=$(jq -cn --arg m "$model" '{model: $m}')" "$bin" --standalone) ;;
  codex) argv=("$bin" --no-daemon ${model:+--model "$model"}) ;; # hc --skill requires --no-daemon
  copilot)
    # Its session id is ours, on its command line, so tokens.sh records it and Harbormaster can
    # resume the conversation after a restart (copilot --resume=<id>).
    sid=$(cat /proc/sys/kernel/random/uuid 2>/dev/null || uuidgen 2>/dev/null | tr 'A-F' 'a-f')
    argv=("$bin" ${model:+--model "$model"} ${sid:+"--session-id=$sid"}) ;;
  *) argv=("$bin" ${model:+--model "$model"}) ;;
esac
argv+=(${extra[@]+"${extra[@]}"})
[ -z "$prompt_arg" ] || argv+=(-- "$task")
argv=("$(cd "$(dirname "$0")" && pwd)/in-shell.sh" "${argv[@]}")

state() { hc get "$name" --json 2>/dev/null | jq -r '.state // "gone"'; }
trust_prompt() { hc read "$name" --lines 0 2>/dev/null | grep -qE 'trust this folder|Do you trust'; }

if [ "$(state)" != live ]; then
  hc run --bg --name "$name" --cwd "$cwd" --json \
    ${parent[@]+"${parent[@]}"} ${labels[@]+"${labels[@]}"} -- "${argv[@]}" >/dev/null || exit 1
fi
address=$(hc get "$name" --json | jq -r .address) || exit 1

deadline=$((SECONDS + ready_wait))
trust_answered=
while :; do
  info=$(hc get "$name" --json 2>/dev/null)
  [ "$(jq -r '.state // "gone"' <<<"$info")" = live ] || { echo "exited $address"; exit 7; }
  current=$(jq -r '.status.state // empty' <<<"$info")
  app=$(jq -r '.status.app // empty' <<<"$info")
  msg=$(jq -r '.status.msg // empty' <<<"$info")
  is_trust=
  case $current in
    blocked)
      if [ "$msg" = "Trust this folder?" ] || trust_prompt; then
        is_trust=1
      else
        echo "blocked $address"; exit 5
      fi ;;
    "")
      if trust_prompt; then is_trust=1; fi ;;
    *) break ;;
  esac
  if [ -n "$is_trust" ]; then
    [ -n "$accept_trust" ] || { echo "trust $address"; exit 4; }
    if [ -z "$trust_answered" ]; then
      if [ "$kind" = agy ] || [ "$app" = antigravity ] || [ "$msg" = "Trust this folder?" ]; then
        hc keys "$name" enter >/dev/null || exit 1
      else
        hc keys "$name" down enter >/dev/null || exit 1
      fi
      trust_answered=1
    fi
  else
    trust_answered=
  fi
  [ "$SECONDS" -lt "$deadline" ] || { echo "timeout $address"; exit 8; }
  if [ -n "$is_trust" ] && [ "$current" = blocked ]; then
    # hc wait returns at once while blocked, so pause instead of spinning or resending.
    sleep 0.2
  else
    hc wait "$name" --timeout 3 >/dev/null 2>&1
  fi
done

# Claude Code took the task at launch, also when this resumes a start that stopped
# at the trust prompt; sending it again would run it twice.
[ -z "$prompt_arg" ] || { echo "started $address"; exit 0; }

# Without HC_TERMINAL_ID it arrives as a plain prompt, not in an <hc from="..."> tag,
# which would stop a task such as /skill:herdr-app-orchestrator from running as a command.
result=$(env -u HC_TERMINAL_ID hc send "$name" "$task" --json) || exit 1
if [ "$(jq -r '.started // false' <<<"$result")" = true ]; then
  echo "started $address"
else
  echo "unconfirmed $address"
  exit 6
fi
