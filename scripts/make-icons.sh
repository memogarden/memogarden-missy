#!/bin/sh
# Regenerate public/icons/*.png from icons-src/*.svg (rsvg-convert).
set -e
SRC="$(cd "$(dirname "$0")/../packages/web/icons-src" && pwd)"
OUT="$(cd "$(dirname "$0")/../packages/web/public/icons" && pwd)"

for size in 192 512; do
  rsvg-convert -w "$size" -h "$size" "$SRC/icon.svg"     > "$OUT/icon-$size.png"
  rsvg-convert -w "$size" -h "$size" "$SRC/maskable.svg" > "$OUT/maskable-$size.png"
done
rsvg-convert -w 180 -h 180 "$SRC/icon.svg" > "$OUT/apple-touch-icon.png"
ls -la "$OUT"
