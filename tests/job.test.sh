#!/bin/bash
# cca job: long work run outside the Claude Code process, followed by the
# shell Claude Code tracks, and stopped when that shell is stopped unless the
# plugin kept it for a restart or a move.
# shellcheck source=tests/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

setup
jobs_dir="$CCA_ROOT/jobs"
id_of() { head -1 "$1" | cut -d' ' -f3; }
gone() { for _ in $(seq 1 40); do kill -0 "$1" 2>/dev/null || return 0; sleep 0.25; done; return 1; }

out="$(cd /tmp && "$CCA" job run 'echo one; pwd; echo two >&2; exit 3' 2>&1)"; status=$?
check "run streams the work's output, both streams, in the folder it was run from, and exits with its status" \
  "3|one|/tmp|two|cca job: ended, status 3" "$status|$(echo "$out" | sed 1d | paste -sd'|' -)"
check "a job followed to its end leaves no folder behind" "0" "$(find "$jobs_dir" -mindepth 1 -maxdepth 1 | wc -l | tr -d ' ')"
check "its first line names the job and its folder" "1" "$(echo "$out" | head -1 | grep -c "^cca job [0-9-]*-[0-9a-f]* $jobs_dir/")"

"$CCA" job run 'echo start; sleep 60' > "$LOG.stop" 2>&1 & follower=$!
sleep 1.5; id="$(id_of "$LOG.stop")"; work="$(cat "$jobs_dir/$id/pid")"
kill "$follower"
gone "$work"; check "stopping the follower stops the work" "0" "$?"
sleep 1.5; check "and its folder goes, as nobody will follow it again" "no" "$([[ -d "$jobs_dir/$id" ]] && echo yes || echo no)"

# shellcheck disable=SC2016 # the job's own shell expands $i
"$CCA" job run 'for i in 1 2 3 4; do echo line$i; sleep 1; done' > "$LOG.keep" 2>&1 & follower=$!
sleep 1.5; id="$(id_of "$LOG.keep")"
touch "$jobs_dir/$id/keep"; kill "$follower"; sleep 1.5
check "a kept job runs on when its follower ends" "1" "$("$CCA" job list | grep -c "^$id  running")"
out="$("$CCA" job attach "$id")"; status=$?
check "attach follows it from its last lines to its end, with its status" "0|line4|cca job: ended, status 0" \
  "$status|$(echo "$out" | sed 1d | tail -2 | paste -sd'|' -)"
check "and the keep is gone once a follower attaches" "no" "$([[ -e "$jobs_dir/$id/keep" ]] && echo yes || echo no)"

"$CCA" job run 'sleep 60' > "$LOG.cmd" 2>&1 & follower=$!
sleep 1.5; id="$(id_of "$LOG.cmd")"; work="$(cat "$jobs_dir/$id/pid")"
check "job stop stops a running job" "cca job $id: stopped" "$("$CCA" job stop "$id")"
gone "$work"; check "its work is gone" "0" "$?"
wait "$follower"; check "and its follower exits with the stopped status" "143" "$?"

"$CCA" job run 'sleep 2; echo done' > "$LOG.two" 2>&1 & first=$!
sleep 1; id="$(id_of "$LOG.two")"
out="$("$CCA" job attach "$id")"; wait "$first"
# The first sees the status, or the folder already gone: either way it ends.
check "with two followers, the latest prints the end, both exit, and the folder goes" "cca job: ended, status 0|no" \
  "$(echo "$out" | tail -1)|$([[ -d "$jobs_dir/$id" ]] && echo yes || echo no)"

check "attach refuses a job that is not there" "cca job: no job nope" "$("$CCA" job attach nope 2>&1)"
check "run wants the command as one string" "cca job run: give the command as one string" "$("$CCA" job run echo hi 2>&1)"

finish
