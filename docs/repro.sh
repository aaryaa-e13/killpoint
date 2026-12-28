#!/usr/bin/env bash
# Two results without Killpoint, with nothing but curl and kill -9. Run it from a Dreamshift checkout:
#   bash ../killpoint/docs/repro.sh
# It uses a temporary home and data folder and removes them at the end. The model is Dreamshift's own fake one
# (scripts/chat-e2e-fakes.mjs).
set -euo pipefail
[ -f server/index.ts ] || { echo "Run this from a Dreamshift checkout."; exit 1; }
T=$(mktemp -d); PORT=${PORT:-5391}; PID=; MODEL=
mkdir -p "$T/home" "$T/work"
trap 'kill -9 $PID $MODEL 2>/dev/null; rm -rf "$T"' EXIT

start() {
  env -i PATH="$PATH" HOME="$T/home" TASKDESK_DATA="$T/data" TASKDESK_PORT="$PORT" TASKDESK_OWN_LOOP=1 \
    TASKDESK_CLAUDE="$T/no-claude" TASKDESK_MOBILE=0 TASKDESK_BROWSER=off TASKDESK_REPORT_URL=off \
    TASKDESK_VERSION_CHECK=off TASKDESK_PUSH_RELAY=off TASKDESK_RELAY=off \
    node server/index.ts >>"$T/log" 2>&1 &
  PID=$!; disown
  for _ in $(seq 200); do api GET /api/settings >/dev/null 2>&1 && return; sleep 0.1; done
  tail "$T/log"; exit 1
}
crash() { kill -9 "$PID"; while kill -0 "$PID" 2>/dev/null; do sleep 0.05; done; }
api() { curl -s -o "$T/answer" -w '%{http_code}' -X "$1" -H 'x-taskdesk: 1' -H 'content-type: application/json' ${3:+-d "$3"} "http://127.0.0.1:$PORT$2"; }

node --input-type=module -e 'const { startFakeEngine } = await import(process.argv[1]); console.log((await startFakeEngine("fake")).url)' "$PWD/scripts/chat-e2e-fakes.mjs" >"$T/model" &
MODEL=$!; disown
until [ -s "$T/model" ]; do sleep 0.1; done

start
api POST /api/settings '{"name":"Test","onboarded":true,"memory":"off","lang":"en"}' >/dev/null
api POST /api/providers '{"kind":"ollama","baseUrl":"'"$(cat "$T/model")"'","models":["fake"]}' >/dev/null

echo "1. A new chat, then kill -9 at once"
echo "   POST /api/tasks              -> $(api POST /api/tasks "{\"id\":\"aaaa0001\",\"prompt\":\"first\",\"cwd\":\"$T/work\",\"provider\":\"ollama\",\"model\":\"fake\"}")"
crash; start
echo "   after the restart, GET it    -> $(api GET /api/tasks/aaaa0001)"
echo "   its messages on disk         -> $(grep -c . "$T/data/events/aaaa0001.jsonl" 2>/dev/null || echo 0) line(s) in events/aaaa0001.jsonl"

echo "2. A reply in a chat that is at rest, then kill -9 at once"
api POST /api/tasks "{\"id\":\"aaaa0002\",\"prompt\":\"first\",\"cwd\":\"$T/work\",\"provider\":\"ollama\",\"model\":\"fake\"}" >/dev/null
for _ in $(seq 100); do api GET /api/tasks/aaaa0002 >/dev/null; grep -q '"busy":false' "$T/answer" && grep -q '"status":"input"' "$T/answer" && break; sleep 0.2; done
sleep 2
echo "   POST /api/tasks/…/reply      -> $(api POST /api/tasks/aaaa0002/reply '{"text":"second","mode":"continue"}')"
crash; start; sleep 5
api GET /api/tasks/aaaa0002/events >/dev/null
echo "   5 s after the restart the chat ends with:"
node -e 'const v=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));for(const e of (v.events??v).slice(-2))console.log("     ",e.kind,JSON.stringify(e.text??""))' "$T/answer"
api GET /api/tasks/aaaa0002 >/dev/null
node -e 'const t=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log("      status:",t.status,"| busy:",t.busy)' "$T/answer"
