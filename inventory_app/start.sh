#!/usr/bin/env sh
set -e
cd "$(dirname "$0")"

if ! command -v python >/dev/null 2>&1; then
    echo "Python was not found."
    exit 1
fi

echo "Starting Local Inventory at http://127.0.0.1:8000"
exec python server.py
