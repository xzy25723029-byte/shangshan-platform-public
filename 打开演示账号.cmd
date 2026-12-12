@echo off
setlocal
cd /d "%~dp0" || exit /b 1
set "DEMO_URL=http://127.0.0.1:4173"

curl.exe --noproxy "*" --silent --fail --max-time 3 "%DEMO_URL%/src/api/mock.js" 2>nul | findstr /L /C:"export const demoAccounts" >nul 2>&1
if not errorlevel 1 (
  start "" "%DEMO_URL%/#/login"
  exit /b 0
)

set "VITE_USE_MOCK=true"
call npm.cmd run dev -- --host 127.0.0.1 --port 4173 --strictPort --open /#/login
if errorlevel 1 pause
