@echo off
title Comfy-colab Studio (Tailscale HTTPS)
cd /d "%~dp0webapp"

echo [1/2] Waiting for Tailscale and ensuring Serve forwards HTTPS -^> http://127.0.0.1:3005 ...
timeout /t 5 /nobreak >nul
if exist "C:\Program Files\Tailscale\tailscale.exe" (
    "C:\Program Files\Tailscale\tailscale.exe" serve --bg http://127.0.0.1:3005
    echo.
    "C:\Program Files\Tailscale\tailscale.exe" serve status
) else (
    echo [WARN] Tailscale not found at C:\Program Files\Tailscale\tailscale.exe
)

echo.
echo [2/2] Starting Next.js Production Server on port 3005 ...
npm run start
pause
