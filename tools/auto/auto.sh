#!/usr/bin/env bash
# Control the autonomous task runner.   tools/auto/auto.sh start | stop | pause | resume | status | report <id> | claims
# It only runs tasks marked "approved": true in tools/auto/tasks.json. Stop: `auto.sh stop` (or `touch ~/POMS-Dev/auto/STOP`). Resume after an interruption: `auto.sh resume`.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; DEV="${POMS_DEV_HOME:-$HOME/POMS-Dev}"; A="$DEV/auto"; mkdir -p "$A"
running() { [[ -f "$A/runner.pid" ]] && kill -0 "$(cat "$A/runner.pid")" 2>/dev/null; }
case "${1:-status}" in
  start|resume) running && { echo "already running (pid $(cat "$A/runner.pid"))"; exit 0; }
    rm -f "$A/STOP" "$A/PAUSE"; nohup node "$HERE/runner.mjs" >> "$A/runner.out" 2>&1 & echo "started (pid $!). log: $A/runner.log" ;;
  stop) touch "$A/STOP"; for _ in $(seq 1 30); do running || break; sleep 1; done; running && { kill "$(cat "$A/runner.pid")" 2>/dev/null; echo "force-stopped"; } || echo "stopped" ;;
  pause) touch "$A/PAUSE"; echo "paused (resume with: auto.sh resume)";;
  status) running && echo "runner: RUNNING (pid $(cat "$A/runner.pid"))" || echo "runner: not running"; [[ -f "$A/PAUSE" ]] && echo "PAUSED"; 
    node -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1]+"/state.json","utf8"));console.log("budget: agentCalls="+s.agentCalls+" tokens="+s.tokens+" failures="+s.consecutiveFailures+" status="+s.status);for(const [k,v] of Object.entries(s.tasks))console.log(" "+k.padEnd(28)+v.status.padEnd(16)+"attempts="+v.attempts+" phase="+v.phase+(v.reason?" ("+v.reason+")":"")+(v.commit?" "+v.commit:""))' "$A" 2>/dev/null || echo "no state yet";;
  report) cat "$A/reports/${2:?task id}.md";;
  claims) node "$HERE/claims.mjs" list;;
  *) echo "usage: auto.sh start|stop|pause|resume|status|report <id>|claims"; exit 2;;
esac
