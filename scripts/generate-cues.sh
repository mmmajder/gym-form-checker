#!/usr/bin/env bash
# Optional, local-development only: synthesize the cue bank with the macOS system
# voice. Generated files stay untracked in apps/mobile/assets/audio/cues.
# Redistribution of system-voice output is not licensed; do not ship or commit it.
set -euo pipefail
if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "generate-cues.sh uses macOS 'say' and 'afconvert'; use device TTS elsewhere." >&2
  exit 1
fi
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/apps/mobile/assets/audio/cues"
mkdir -p "$OUT"
node -e '
const fs=require("fs");
const m=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));
for (const c of m.cues) console.log(c.cueId+"\t"+c.text);
' "$ROOT/assets/audio/cues.manifest.json" | while IFS=$'\t' read -r id text; do
  aiff="$OUT/$id.aiff"
  wav="$OUT/$id.wav"
  say -o "$aiff" --data-format=LEI16@22050 "$text"
  afconvert -f WAVE -d LEI16@22050 "$aiff" "$wav"
  rm -f "$aiff"
  echo "wrote $wav"
done
echo "Generated local cue bank in $OUT (untracked)."
