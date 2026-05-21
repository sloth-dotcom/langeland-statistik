#!/bin/sh
# Rebuild data.js from data.json (which scrape.py produces).
set -e
cd "$(dirname "$0")"
{
  printf 'window.LANGELAND_DATA = '
  cat data.json
  printf ';\nwindow.LANGELAND_DATA_SOURCE = "LIVE";\nwindow.LANGELAND_SOURCE_NAME = "Boligsiden API";\nwindow.LANGELAND_BUILT_AT = "%s";\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
} > data.js
echo "wrote data.js ($(wc -c < data.js) bytes)"
