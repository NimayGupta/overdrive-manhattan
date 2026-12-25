@echo off
setlocal
title Overdrive: Manhattan Edition (Qwen 3.5 4B)
set "ROOT=%~dp0"
set "MH=%ROOT%..\manhattan"
set "MODEL=%ROOT%..\work\qwen\qwen35-4b.gguf"

echo Starting Qwen 3.5 4B backend on port 8766 (if available)...
if exist "%MODEL%" (
  start "Qwen 4B Backend" /min cmd /c "python ""%ROOT%Run Dead Air with Qwen.py"" --overdrive --port 8766 --model-port 18769 --model ""%MODEL%"""
) else (
  echo [INFO] Qwen 4B model not found at %MODEL% — running in Sim Minds mode.
)

echo Starting Overdrive: Manhattan server on http://127.0.0.1:8770/ ...
start "" http://127.0.0.1:8770/
where node >nul 2>nul
if %errorlevel%==0 (
  node "%MH%\server.mjs" 8770 8766
) else (
  python "%MH%\server.py" --port 8770 --qwen-url http://127.0.0.1:8766
)
