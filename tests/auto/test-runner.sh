#!/usr/bin/env bash
# Safety/behaviour tests of tools/auto/runner.mjs in a THROWAWAY environment: a temporary POMS_DEV_HOME, a local bare "origin", no GitHub, no live system.
# Usage: tests/auto/test-runner.sh        (needs git, node, npm; ~6-8 minutes because every task installs its own worktree)
set -uo pipefail
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"; T="$(mktemp -d)"; export POMS_DEV_HOME="$T/dev"; mkdir -p "$POMS_DEV_HOME/wt"
pass=0; fail=0; ok() { pass=$((pass+1)); echo "PASS $1"; }; bad() { fail=$((fail+1)); echo "FAIL $1 ${2:-}"; }
trap 'rm -rf "$T"' EXIT
git clone -q --bare "$APP" "$T/origin.git"; git clone -q -b develop "$T/origin.git" "$POMS_DEV_HOME/develop"
cd "$POMS_DEV_HOME/develop"; git config user.name tester; git config user.email t@example.com
# the clone's develop gets the tools under test (they live on the feature branch until it is merged)
HEAD_REF="$(git -C "$APP" rev-parse HEAD)"; git fetch -q "$APP" "$HEAD_REF"; git merge -q --no-edit FETCH_HEAD >/dev/null 2>&1 || git checkout -q FETCH_HEAD -- tools tests docs; git add -A; git commit -qm "test base" 2>/dev/null; git push -q origin develop
export POMS_TASKS="$T/tasks.json"; A="$POMS_DEV_HOME/auto"
run() { node "$POMS_DEV_HOME/develop/tools/auto/runner.mjs" > "$T/out.txt" 2>&1; echo $?; }
st() { node -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const t=s.tasks[process.argv[2]];console.log(t?t.status+"|"+t.attempts+"|"+(t.reason||""):"none")' "$A/state.json" "$1"; }
task() { # id approved files-json steps-json [extra]
  printf '{"limits":{"maxAttemptsPerTask":3,"taskTimeoutMin":5,"maxConsecutiveFailures":9,"totalTimeoutMin":60},"tasks":[%s]}' "$1" > "$POMS_TASKS"; }

# 1. a safe docs-only task runs end to end: worktree -> change -> quick check -> commit -> merge into (local) develop
task '{"id":"t-ok","title":"safe docs task","approved":true,"files":["docs/AUTO-TEST.md"],"steps":["echo hello >> docs/AUTO-TEST.md"],"check":"quick","merge":true}'
run >/dev/null; r="$(st t-ok)"; [[ "$r" == done* ]] && ok "approved docs task completes (done)" || bad "docs task" "$r"
git -C "$T/origin.git" log develop -1 --format=%s | grep -q "Merge feature/auto-t-ok" && ok "merged into develop only after checks (merge commit on develop)" || bad "merge commit missing"
[[ "$(git -C "$T/origin.git" rev-parse main)" == "$(git -C "$APP" rev-parse main)" ]] && ok "main untouched" || bad "main changed"
[[ -s "$A/reports/t-ok.md" ]] && ok "report written" || bad "no report"
# 2. not approved -> skipped
task '{"id":"t-unapproved","title":"x","approved":false,"files":["docs/x.md"],"steps":["echo x > docs/x.md"]}'; run >/dev/null; [[ "$(st t-unapproved)" == none ]] && ok "unapproved task is never executed" || bad "unapproved ran"
# 3. forbidden file
task '{"id":"t-forbid","title":"x","approved":true,"files":["**"],"steps":["echo SECRET=1 > .env"]}'; run >/dev/null; r="$(st t-forbid)"; [[ "$r" == blocked-security* ]] && ok "forbidden path (.env) stops the task" || bad "forbidden" "$r"
# 4. out of scope
task '{"id":"t-scope","title":"x","approved":true,"files":["docs/only-this.md"],"steps":["echo x > docs/other.md"]}'; run >/dev/null; r="$(st t-scope)"; [[ "$r" == failed*outside* ]] && ok "change outside the approved scope is refused" || bad "scope" "$r"
# 5. secret-looking text
task '{"id":"t-secret","title":"x","approved":true,"files":["docs/**"],"steps":["echo gh$(echo p)_$(head -c 40 /dev/zero | tr \\\\0 a) > docs/leak.md"]}'; run >/dev/null; r="$(st t-secret)"; [[ "$r" == blocked-security* ]] && ok "secret-looking text triggers a security stop" || bad "secret" "$r"
# 6. bounded attempts
task '{"id":"t-attempts","title":"x","approved":true,"files":["docs/**"],"steps":["exit 1"]}'; run >/dev/null; r="$(st t-attempts)"; [[ "$r" == failed\|3* ]] && ok "failing task stops after exactly 3 attempts" || bad "attempts" "$r"
# 7. no executor for a prompt task
task '{"id":"t-noexec","title":"x","approved":true,"files":["docs/**"],"prompt":"do something"}'; run >/dev/null; r="$(st t-noexec)"; [[ "$r" == blocked* ]] && ok "prompt task without a configured executor is blocked, not guessed" || bad "noexec" "$r"
# 8. claim clash with another agent
node "$POMS_DEV_HOME/develop/tools/auto/claims.mjs" claim codex other 'docs/shared/**' >/dev/null
task '{"id":"t-claim","title":"x","approved":true,"files":["docs/shared/a.md"],"steps":["echo x > docs/shared/a.md"]}'; run >/dev/null; r="$(st t-claim)"; [[ "$r" == blocked*claimed* ]] && ok "files claimed by Codex are never touched" || bad "claim" "$r"
node "$POMS_DEV_HOME/develop/tools/auto/claims.mjs" release other >/dev/null
# 9. refuses to run with live-system environment
SQL_PORT=5432 node "$POMS_DEV_HOME/develop/tools/auto/runner.mjs" >/dev/null 2>&1; [[ $? -eq 2 ]] && ok "runner refuses to start with SQL_PORT=5432" || bad "live env guard"
# 10. executor-driven task with token accounting
task '{"id":"t-exec","title":"agent task","approved":true,"files":["docs/exec.md"],"prompt":"write docs/exec.md","check":"quick"}'
node -e 'const f=process.env.POMS_TASKS;const j=JSON.parse(require("fs").readFileSync(f));j.executor={cmd:"echo agent-wrote > docs/exec.md; echo TOKENS_USED=1234"};require("fs").writeFileSync(f,JSON.stringify(j))'; run >/dev/null; r="$(st t-exec)"; [[ "$r" == done* ]] && ok "executor task completes; tokens are counted ($(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).tokens)' "$A/state.json"))" || bad "executor" "$r"
# 11. token budget stops the queue
task '{"id":"t-budget","title":"x","approved":true,"files":["docs/b.md"],"prompt":"x"}'
node -e 'const f=process.env.POMS_TASKS;const j=JSON.parse(require("fs").readFileSync(f));j.limits.maxTokens=1000;j.executor={cmd:"echo b > docs/b.md"};require("fs").writeFileSync(f,JSON.stringify(j))'; run >/dev/null; r="$(st t-budget)"; [[ "$r" == none* || "$r" == *budget* || "$r" == stopped* ]] && ok "token budget exhausted: no new task is started" || bad "budget" "$r"
# 12. pause / resume / stop
rm -f "$A/state.json"; task '{"id":"t-pause","title":"slow","approved":true,"files":["docs/p.md"],"steps":["sleep 6","echo p > docs/p.md"],"check":"quick","merge":false}'
node "$POMS_DEV_HOME/develop/tools/auto/runner.mjs" > "$T/out2.txt" 2>&1 & RP=$!; sleep 5; touch "$A/PAUSE"; for _ in $(seq 1 60); do grep -q " paused" "$T/out2.txt" && break; sleep 2; done; grep -q " paused" "$T/out2.txt" && ok "pause is honoured between phases" || bad "pause" "$(tail -3 "$T/out2.txt")"
rm -f "$A/PAUSE"; wait $RP; r="$(st t-pause)"; [[ "$r" == done* ]] && ok "resume continues the paused task to completion" || bad "resume" "$r"
echo; [[ $fail -gt 0 ]] && { echo "--- runner.log (tail)"; tail -25 "$A/runner.log"; }
echo "$pass passed, $fail failed"; exit $fail
