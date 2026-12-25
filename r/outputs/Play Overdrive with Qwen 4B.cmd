@echo off
set "MODEL=%~dp0..\work\qwen\qwen35-4b.gguf"
if not exist "%MODEL%" (
  echo The local Qwen 4B model is missing. Use Play Overdrive with Qwen.cmd instead.
  pause
  exit /b 1
)
python "%~dp0Run Dead Air with Qwen.py" --overdrive --port 8766 --model-port 18769 --model "%MODEL%"
if errorlevel 1 pause
