@echo off
cd /d "%~dp0app"
where node >nul 2>nul
if errorlevel 1 (
  echo 未找到 Node.js，请先安装：https://nodejs.org/
  pause
  exit /b 1
)
node server.mjs --open
pause
