@echo off
REM One-click starter for rclone-dashboard (Windows)
REM Usage: double-click, or: start-dashboard.bat [port] [watchdog:1] [authUser] [authPass]

SETLOCAL ENABLEDELAYEDEXPANSION
set PORT=%1
if "%PORT%"=="" set PORT=3002
set WATCHDOG=%2
set AUTH_USER=%3
set AUTH_PASS=%4

set PS_ARGS=-Port %PORT%
if "%WATCHDOG%"=="1" set PS_ARGS=%PS_ARGS% -Watchdog
if not "%AUTH_USER%"=="" set PS_ARGS=%PS_ARGS% -AuthUser "%AUTH_USER%"
if not "%AUTH_PASS%"=="" set PS_ARGS=%PS_ARGS% -AuthPass "%AUTH_PASS%"

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-dashboard.ps1" %PS_ARGS%

ENDLOCAL
