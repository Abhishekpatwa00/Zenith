@echo off
echo.
echo ╔══════════════════════════════════════╗
echo ║      PROJECT ZENITH  ⬡  STARTUP      ║
echo ╚══════════════════════════════════════╝
echo.

where node >nul 2>&1
if errorlevel 1 (
    echo ERROR: Node.js not found. Download from https://nodejs.org
    pause
    exit /b 1
)

cd /d "%~dp0server"

if not exist "node_modules" (
    echo Installing dependencies...
    npm install
)

echo.
echo Starting Zenith...
echo.
node server.js
pause
