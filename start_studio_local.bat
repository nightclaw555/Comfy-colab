@echo off
title ComfyUI Video Studio (Local PC Mode)
echo ====================================================================
echo   Starting ComfyUI MiniMax-H3 Video Studio (Local PC)
echo ====================================================================
echo.

set "ROOT_DIR=%~dp0"
cd /d "%ROOT_DIR%"

echo [0/3] Stopping any existing server on ports 3005 and 8189...
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":3005 " ^| findstr "LISTENING"') do (
    taskkill /F /PID %%a >nul 2>&1
)
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":8189 " ^| findstr "LISTENING"') do (
    taskkill /F /PID %%a >nul 2>&1
)

echo [1/3] Starting Local Sidecar Agent on port 8189...
set "PY_EXE=python"
if exist "C:\Users\Administrator\comfyui-flux2-dashboard\.venv\Scripts\python.exe" (
    set "PY_EXE=C:\Users\Administrator\comfyui-flux2-dashboard\.venv\Scripts\python.exe"
)
start "Sidecar Agent (Port 8189)" cmd /k ""%PY_EXE%" "%ROOT_DIR%local_sidecar.py" --port 8189"

timeout /t 2 /nobreak >nul

echo [2/3] Starting Studio Web App on port 3005...
cd /d "%ROOT_DIR%webapp"
if not exist ".next\BUILD_ID" (
    echo     Building web app for first-time setup...
    call npm run build
)
start "Studio Web App (Port 3005)" cmd /k "npm run start"

timeout /t 3 /nobreak >nul

echo [3/3] Opening browser at http://localhost:3005 ...
start "" "http://localhost:3005"

echo.
echo ====================================================================
echo  Local Studio started successfully!
echo  - ComfyUI API   : http://127.0.0.1:8188
echo  - Sidecar Agent : http://127.0.0.1:8189
echo  - Web App UI    : http://localhost:3005
echo ====================================================================
echo.
pause