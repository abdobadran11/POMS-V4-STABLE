#!/usr/bin/env bash
# يُشغَّل بـsetsid من start.sh: يسجّل رقمه (وهو رئيس مجموعة العمليات) ثم يتحول إلى الخادم، فيوقفه stop.sh بكل عملياته.
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"; secrets
echo $$ > "$RUN/app.pid"
cd "$SRC" && exec env $(app_env) npx tsx server.ts
