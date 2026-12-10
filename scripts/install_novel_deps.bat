@echo off
chcp 65001 > nul
echo ====================================================================
echo   Installing Novel Director Dependencies into Local .venv
echo ====================================================================
echo.

set "VENV_PY=C:\Users\Administrator\comfyui-flux2-dashboard\.venv\Scripts\python.exe"

if not exist "%VENV_PY%" (
    echo [ERROR] Python virtualenv not found at:
    echo   %VENV_PY%
    echo Please update VENV_PY in this script to point to your Python 3.11+ executable.
    pause
    exit /b 1
)

echo [1/1] Installing pymupdf, requests, and pillow...
"%VENV_PY%" -m pip install -U pymupdf requests pillow

echo.
echo ====================================================================
echo   Novel Director dependency installation finished!
echo ====================================================================
pause
