@echo off
chcp 65001 >nul
title Clear Local ComfyUI (FLUX/Qwen 2.1) & Ollama VRAM Cache

echo ====================================================================
echo   Clear Local ComfyUI (FLUX / Qwen 2.1) ^& Ollama VRAM Cache
echo ====================================================================
echo.

where nvidia-smi >nul 2>&1
if %errorlevel%==0 (
    echo [Before] GPU VRAM Status:
    nvidia-smi --query-gpu=name,memory.used,memory.total,memory.free --format=csv,noheader
    echo.
)

powershell -NoProfile -Command "$comfyOk = $false; $ollamaOk = $false; try { $body = (@{ unload_models = $true; free_memory = $true } | ConvertTo-Json -Compress); Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:8188/free' -ContentType 'application/json' -Body $body -TimeoutSec 10 | Out-Null; Write-Host '[OK] ComfyUI (8188): unloaded FLUX/Qwen 2.1 models & cache' -ForegroundColor Green; $comfyOk = $true } catch { Write-Host '[SKIP] ComfyUI (8188) not running or unreachable' -ForegroundColor Yellow }; try { $ps = Invoke-RestMethod -Method Get -Uri 'http://127.0.0.1:11434/api/ps' -TimeoutSec 5; $ollamaOk = $true; $models = @($ps.models); if ($models.Count -eq 0) { Write-Host '[OK] Ollama (11434): no models loaded in VRAM' -ForegroundColor Green } else { foreach ($m in $models) { $name = if ($m.name) { $m.name } else { $m.model }; if (-not $name) { continue }; $unloaded = $false; try { $gBody = (@{ model = $name; prompt = ''; keep_alive = 0 } | ConvertTo-Json -Compress); Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:11434/api/generate' -ContentType 'application/json' -Body $gBody -TimeoutSec 10 | Out-Null; $unloaded = $true } catch { try { $eBody = (@{ model = $name; input = ''; keep_alive = 0 } | ConvertTo-Json -Compress); Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:11434/api/embed' -ContentType 'application/json' -Body $eBody -TimeoutSec 10 | Out-Null; $unloaded = $true } catch {} }; if ($unloaded) { Write-Host ('[OK] Ollama (11434): unloaded ' + $name) -ForegroundColor Green } else { Write-Host ('[WARN] Ollama (11434): failed to unload ' + $name) -ForegroundColor Red } } } } catch { Write-Host '[SKIP] Ollama (11434) not running or unreachable' -ForegroundColor Yellow }; if (-not $comfyOk -and -not $ollamaOk) { exit 1 }"
set "REQ_STATUS=%errorlevel%"

timeout /t 1 /nobreak >nul
echo.

where nvidia-smi >nul 2>&1
if %errorlevel%==0 (
    echo [After] GPU VRAM Status:
    nvidia-smi --query-gpu=name,memory.used,memory.total,memory.free --format=csv,noheader
    echo.
)

if not "%REQ_STATUS%"=="0" (
    echo Neither ComfyUI (8188) nor Ollama (11434) responded.
)

echo Closing in 5 seconds (press any key to close now)...
timeout /t 5 >nul
exit /b %REQ_STATUS%
