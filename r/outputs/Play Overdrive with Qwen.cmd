@echo off
python "%~dp0Run Dead Air with Qwen.py" --overdrive --port 8766 --model-port 18764
if errorlevel 1 pause
