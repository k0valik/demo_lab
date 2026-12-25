#!/usr/bin/env bash
# Runs a program on a separate, never-shown X display (Xvfb) and waits for it.
# Nothing appears on the user's screens or taskbar, and focus is never taken.
# Linux counterpart of hidden.ps1. Needs Xvfb: sudo apt install xvfb
# usage: hidden.sh <exe> [args...]
set -euo pipefail
if ! command -v xvfb-run >/dev/null 2>&1; then
  echo "hidden.sh: xvfb-run not found. Install Xvfb (Ubuntu: sudo apt install xvfb)." >&2
  exit 127
fi
# Force the X11 backend on the private display: an inherited Wayland socket would still be visible.
unset WAYLAND_DISPLAY WAYLAND_SOCKET
screen="${DUST_HIDDEN_SCREEN:-1920x1080x24}"
exec xvfb-run -a -s "-screen 0 ${screen} +extension GLX +render -noreset" "$@"
