#!/usr/bin/env bash
# BOINC script_validator: is ONE result well formed and believable?  Exit 0 = yes.
# Arguments: the result's output files (forecast.tar, summary.json), in either order.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FED="${FEDERATION_DIR:-$HERE/../federation}"
export VALIDATOR_BUNDLE_DIR="${VALIDATOR_BUNDLE_DIR:-$FED/bundle/standin-persistence}"
exec node "$FED/server/validator.mjs" init "$@"
