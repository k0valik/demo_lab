@echo off
cd /d "%~dp0"
where pnpm >nul 2>nul || (
  echo pnpm is not installed. Install Node.js LTS and pnpm from https://pnpm.io, then run this again.
  pause & exit /b 1
)
if not exist node_modules (
  echo Installing dependencies, first launch only...
  call pnpm install || (pause & exit /b 1)
)
rem Electron downloads its own binary the first time, not during pnpm install.
if not exist node_modules\electron\dist\electron.exe (
  echo Downloading Electron, first launch only...
  node node_modules\electron\install.js || (pause & exit /b 1)
)
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
