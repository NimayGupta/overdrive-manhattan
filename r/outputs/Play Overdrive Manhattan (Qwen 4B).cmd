@echo off
setlocal
title Overdrive: Manhattan Edition (Free City + DQN + Qwen 4B)
set "ROOT=%~dp0"
set "MH=%ROOT%..\manhattan"
set "VENV_PY=%MH%\.venv\Scripts\python.exe"
set "MODEL=%ROOT%..\work\qwen\qwen35-4b.gguf"

echo Starting DQN Citizen-World Engine on port 8768...
if exist "%VENV_PY%" (
  start "DQN Citizen World" /min "%VENV_PY%" "%MH%\agent_world.py" --port 8768
) else (
  start "DQN Citizen World" /min python "%MH%\agent_world.py" --port 8768
)

echo Starting Qwen 3.5 4B backend on port 8766 (if available)...
if exist "%MODEL%" (
  start "Qwen 4B Backend" /min python "%ROOT%Run Dead Air with Qwen.py" --overdrive --port 8766 --model-port 18769 --model "%MODEL%"
) else (
  echo [INFO] Qwen 4B model not found at %MODEL% — running in Sim Minds mode.
)

echo Starting Overdrive: Manhattan server on http://127.0.0.1:8770/ ...
where node >nul 2>nul
if %errorlevel%==0 (
  start "Overdrive Server" /min node "%MH%\server.mjs" 8770 8766 8768
) else (
  start "Overdrive Server" /min python "%MH%\server.py" --port 8770 --qwen-url http://127.0.0.1:8766 --dqn-url http://127.0.0.1:8768
)
timeout /t 2 /nobreak >nul
start "" http://127.0.0.1:8770/
