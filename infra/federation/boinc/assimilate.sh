#!/usr/bin/env bash
# BOINC script_assimilator: a work unit has a validated (canonical) result, or BOINC gave up on it.
# Arguments: the work unit name, then the canonical result's output files. With no files, the work unit failed.
# STATE_DIR (default ../state) is shared with the bridge; PUBLISH_DIR is where finished forecasts are served from.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FED="${FEDERATION_DIR:-$HERE/../federation}"
export STATE_DIR="${STATE_DIR:-$HERE/../state}"
WU="$1"; shift
if [ "$#" -lt 2 ]; then
  exec node "$FED/server/assimilator.mjs" --failed "$WU" "BOINC gave up on this work unit (no valid result)"
fi
exec node "$FED/server/assimilator.mjs" "$WU" "$@"
