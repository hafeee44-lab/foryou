#!/bin/zsh
# Contact sheet for visual review: one row per post id, 4 candidates per row (240x180 each).
# Usage: sheet.sh <candDir> <out.jpg> id...
d=$1; out=$2; shift 2
rows=()
for id in "$@"; do
  inputs=(); filt=""
  for k in 0 1 2 3; do
    f="$d/t_${id}_${k}.jpg"; [[ -f $f ]] || f="$d/blank.jpg"
    inputs+=(-i "$f"); filt+="[$k:v]scale=240:180:force_original_aspect_ratio=decrease,pad=240:180:(ow-iw)/2:(oh-ih)/2,setsar=1[v$k];"
  done
  ffmpeg -loglevel error -y "${inputs[@]}" -filter_complex "${filt}[v0][v1][v2][v3]hstack=4" -frames:v 1 "$d/row_$id.jpg"
  rows+=(-i "$d/row_$id.jpg")
done
n=$(( ${#rows[@]} / 2 ))
ffmpeg -loglevel error -y "${rows[@]}" -filter_complex "vstack=$n" -frames:v 1 "$out"
