#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"
if [ "${1:-doctor}" = setup ]; then
    python3 -m venv .venv
    .venv/bin/python -m pip install -r automation/requirements.txt
    exec .venv/bin/python -m automation doctor --save-paths
fi
if [ "$#" -eq 0 ]; then set -- doctor; fi
exec .venv/bin/python -m automation "$@"
