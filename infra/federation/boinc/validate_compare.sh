#!/usr/bin/env bash
# BOINC script_validator: do the two volunteers' copies of a work unit agree?  Exit 0 = yes.
# Arguments: the first result's output files, then the second result's (forecast.tar and summary.json each).
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FED="${FEDERATION_DIR:-$HERE/../federation}"
export VALIDATOR_BUNDLE_DIR="${VALIDATOR_BUNDLE_DIR:-$FED/bundle/standin-persistence}"
exec node "$FED/server/validator.mjs" compare "$@"
