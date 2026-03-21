#!/usr/bin/env bash
# Project Zenith - Quick Start Script

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVER_DIR="$SCRIPT_DIR/server"

echo ""
echo "╔══════════════════════════════════════╗"
echo "║      PROJECT ZENITH  ⬡  STARTUP      ║"
echo "╚══════════════════════════════════════╝"
echo ""

# Check Node
if ! command -v node &> /dev/null; then
    echo "❌ Node.js not found. Install from https://nodejs.org"
    exit 1
fi

echo "✓ Node.js $(node --version)"

# Install deps if needed
if [ ! -d "$SERVER_DIR/node_modules" ]; then
    echo "📦 Installing dependencies..."
    cd "$SERVER_DIR" && npm install
fi

echo ""
echo "🚀 Starting Zenith server..."
echo ""

cd "$SERVER_DIR" && node server.js
