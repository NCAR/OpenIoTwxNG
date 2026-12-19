#!/usr/bin/env bash
# What the BOINC wrapper runs for one work unit on a volunteer's computer (see boinc/app/job.xml).
# It starts the forecast runner inside a rootless Podman container: no network, no extra privileges,
# a read-only system, and write access only to this task's own folder (the BOINC "slot").
set -euo pipefail
UNIT="${1:-unit.json}"
IMAGE="${CREDIT_RUNNER_IMAGE:-localhost/openiotwx-credit-runner}"
SLOT="$(pwd)"
mkdir -p "$SLOT/work"
# run as the volunteer's own user inside the container so files stay owned by BOINC
exec podman run --rm \
  --network=none \
  --read-only \
  --cap-drop=all \
  --security-opt=no-new-privileges \
  --userns=keep-id \
  --user "$(id -u):$(id -g)" \
  --memory="${CREDIT_RUNNER_MEMORY:-2g}" \
  -v "$SLOT:/slot:Z" \
  "$IMAGE" --unit "/slot/$UNIT"
# the runner's exit code (0 done, 2 bad unit, 3 canary failed, 4 wrong bundle, 5 region outside the model) goes back to BOINC
