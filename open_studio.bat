@echo off
title ComfyUI Studio Launcher
set "ROOT_DIR=%~dp0"

netstat -ano | findstr ":3005 " | findstr "LISTENING" >nul 2>&1
if errorlevel 1 (
    echo Starting ComfyUI Studio server on http://localhost:3005 ...
    wscript.exe "%ROOT_DIR%start_studio_background.vbs"
    timeout /t 3 /nobreak >nul
)

start "" "http://localhost:3005"
exit /b 0
