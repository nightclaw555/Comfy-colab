@echo off
chcp 65001 > nul
title Manga Dataset Cleaner (Local RTX 3080)
echo ====================================================================
echo   Starting Manga Dataset Cleaner Web UI (Port 8195)
echo ====================================================================
echo.

set "ROOT_DIR=%~dp0"
cd /d "%ROOT_DIR%"

set "PY_EXE=C:\Users\Administrator\comfyui-flux2-dashboard\.venv\Scripts\python.exe"
if not exist "%PY_EXE%" (
    echo [ERROR] Python virtualenv not found at:
    echo   %PY_EXE%
    pause
    exit /b 1
)

echo Opening http://127.0.0.1:8195 in browser...
start "" "http://127.0.0.1:8195"

"%PY_EXE%" -m uvicorn manga_cleaner.server:app --host 127.0.0.1 --port 8195
pause
