@echo off
chcp 65001 >nul
title Promot Agent
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Install Node 22 or newer.
  pause
  exit /b 1
)
node "program\start.mjs"
if errorlevel 1 pause
