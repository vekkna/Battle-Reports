@echo off
title Battle Report Editor
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo The editor needs Node.js, which was not found. Install it from https://nodejs.org and try again.
  pause
  exit /b 1
)
node editor\server.js %*
if errorlevel 1 pause
