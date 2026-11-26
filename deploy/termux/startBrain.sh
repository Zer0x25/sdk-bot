#!/bin/bash
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$REPO/apps/brain" || exit 1
export SDK_BRAIN_STATE_DIR="$REPO/brain"
export PYTHONPATH="$REPO/apps/brain:${PYTHONPATH:-}"
export BRAIN_PORT=${BRAIN_PORT:-5100}
export BRAIN_HOST=${BRAIN_HOST:-127.0.0.1}
exec "$REPO/brain/venv/bin/python" main.py
