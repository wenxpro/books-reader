#!/bin/sh
# 用带 playwright 的 Python 运行端到端回归；可用 PYTHON=/path/to/python3 覆盖解释器。
set -e
cd "$(dirname "$0")/.."
PY="${PYTHON:-python3}"
exec "$PY" e2e/run.py "$@"
