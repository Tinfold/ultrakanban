#!/usr/bin/env bash
# Cuts the demo video's sound effects from their originals: see src/demo/audio/sfx/CREDITS.md for who made each one.
#
#   scripts/demo-video/make-sfx.sh <originals> [<out>]
#
# <originals> holds the downloaded audio files, one folder per source (audio files only):
#   interface-sounds/  https://kenney.nl/assets/interface-sounds  (the zip's Audio folder)
#   ui-audio/          https://kenney.nl/assets/ui-audio
#   impact-sounds/     https://kenney.nl/assets/impact-sounds
#   sci-fi-sounds/     https://kenney.nl/assets/sci-fi-sounds
#   freesound/         the HQ OGG preview of each Freesound page in CREDITS.md, under the name it has there
# <out> is src/demo/audio/sfx by default. The alternates go to <out>/alternates.
#
# Each sound: cut from its offset, high-passed where given, the silence before it removed, its length capped, a fade of
# 10 ms at the end, the peak at -3 dB, 48 kHz OGG Vorbis. To replace a sound, change its line at the bottom.
set -euo pipefail

src=${1:?usage: make-sfx.sh <originals> [<out>]}
out=${2:-$(cd "$(dirname "$0")/../.." && pwd)/src/demo/audio/sfx}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$out/alternates"

ff() { ffmpeg -nostdin -hide_banner -loglevel error -y "$@"; }

# The peak of a file in dB, after decoding it.
peak() {
  ffmpeg -nostdin -hide_banner -i "$1" -af astats=measure_perchannel=none:measure_overall=Peak_level -f null - 2>&1 |
    awk -F': ' '/Peak level dB/ { print $2 }'
}

calc() { awk "BEGIN { printf \"%.4f\", $1 }"; }

# cut <name> <original> <offset s> <longest length s> [<filter before the trim>]
cut() {
  local name=$1 input=$src/$2 offset=$3 length=$4 filter=${5:-anull}
  [ -f "$input" ] || {
    echo "make-sfx: missing $input" >&2
    exit 1
  }

  # Mono 48 kHz from the offset on, filtered.
  ff -ss "$offset" -i "$input" -af "aresample=48000,aformat=channel_layouts=mono,$filter" -c:a pcm_f32le "$tmp/a.wav"
  # Peak at 0 dB, so that the threshold of the silence is relative to the sound's own peak.
  ff -i "$tmp/a.wav" -af "volume=$(calc "-($(peak "$tmp/a.wav"))")dB" -c:a pcm_f32le "$tmp/b.wav"
  # The sound starts where it first gets within 30 dB of its peak.
  ff -i "$tmp/b.wav" -af "silenceremove=start_periods=1:start_threshold=-30dB:detection=peak:window=0,atrim=end=$length" \
    -c:a pcm_f32le "$tmp/c.wav"

  local samples fade_at
  samples=$(ffprobe -v error -show_entries stream=duration_ts -of csv=p=0 "$tmp/c.wav")
  fade_at=$(calc "$samples / 48000 - 0.01")
  ff -i "$tmp/c.wav" -af "afade=t=in:d=0.001,afade=t=out:st=$fade_at:d=0.01" -c:a pcm_f32le "$tmp/d.wav"

  # Vorbis moves the peak a little, so set the gain by the peak of the encoded file.
  local gain=-3 i now
  for i in 1 2 3 4; do
    ff -i "$tmp/d.wav" -af "volume=${gain}dB" -map_metadata -1 -c:a libvorbis -q:a 6 -fflags +bitexact \
      -flags:a +bitexact "$tmp/e.ogg"
    now=$(peak "$tmp/e.ogg")
    gain=$(calc "$gain + (-3 - ($now))")
  done
  mv "$tmp/e.ogg" "$out/$name.ogg"
  echo "$name: peak $now dB"
}

no_rumble=highpass=f=70

cut whoosh freesound/427823_2247456-hq.ogg 0 0.3
cut slide-stone freesound/321488_5485024-hq.ogg 1.87 0.38 "$no_rumble"
cut slide-metal freesound/448414_2294740-hq.ogg 0 0.38 "$no_rumble"
cut click ui-audio/mouseclick1.ogg 0 0.06
cut tick interface-sounds/tick_004.ogg 0 0.06
cut pop interface-sounds/drop_002.ogg 0 0.1
cut slam sci-fi-sounds/impactMetal_004.ogg 0 0.35 "$no_rumble"
cut hit sci-fi-sounds/lowFrequency_explosion_001.ogg 0 0.9 highpass=f=30
# Played at 84 % of its speed, which makes the 1.26 s reverse cymbal 1.5 s long.
cut rise freesound/388448_7301591-hq.ogg 0 1.5 asetrate=40320,aresample=48000
cut success interface-sounds/confirmation_003.ogg 0 0.32
cut error interface-sounds/error_008.ogg 0 0.15
cut notify freesound/380482_6512973-hq.ogg 0 0.32
cut type freesound/421583_8368754-hq.ogg 0 0.1
cut switch freesound/210306_3844637-hq.ogg 0 0.11

# The second candidate of the four sounds that had two. sfx.json doesn't use them.
cut alternates/slide-stone freesound/667284_2531187-hq.ogg 0 0.38 "$no_rumble"
cut alternates/slide-metal freesound/448395_2294740-hq.ogg 0 0.38 "$no_rumble"
cut alternates/slam impact-sounds/impactPunch_heavy_002.ogg 0 0.35 "$no_rumble"
cut alternates/hit sci-fi-sounds/lowFrequency_explosion_000.ogg 0 0.9 highpass=f=30
