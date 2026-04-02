@echo off
set "SCRIPT_DIR=%~dp0"
if /I "%SCRIPT_DIR:~0,4%"=="\\?\" set "SCRIPT_DIR=%SCRIPT_DIR:~4%"
cd /d "%SCRIPT_DIR%" || (
  echo Failed to switch to the project directory.
  exit /b 1
)
set "PATH=C:\Program Files\nodejs;%PATH%"
npm run dev
