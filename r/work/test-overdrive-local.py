import http.client
import json
from pathlib import Path
import runpy
import subprocess
import sys
import time

root = Path(__file__).resolve().parents[1]
fixtures = json.loads((root / "work" / "overdrive-fixtures.json").read_text())
launcher = root / "outputs" / "Run Dead Air with Qwen.py"
bridge = runpy.run_path(str(launcher))
start_model = bridge["start_model"]
start_model.__globals__["MODEL_PORT"] = 18767
runtime = root / "work" / "qwen" / "runtime" / "llama-server.exe"
model = root / "work" / "qwen" / "model.gguf"
if "--4b" in sys.argv:
    model = model.with_name("qwen35-4b.gguf")
worker = start_model(runtime, model)
server = subprocess.Popen([sys.executable, str(launcher), "--no-browser",
                           "--overdrive", "--port", "18766", "--model-port", "18767", "--model", str(model)])
try:
    for _ in range(80):
        connection = http.client.HTTPConnection("127.0.0.1", 18766, timeout=0.3)
        try:
            connection.request("GET", "/")
            response = connection.getresponse()
            if response.status == 200:
                assert b"OVER" in response.read()
                break
        except OSError:
            time.sleep(0.15)
        finally:
            connection.close()
    else:
        raise RuntimeError("Overdrive server did not start")
    for fixture in fixtures:
        start = time.perf_counter()
        connection = http.client.HTTPConnection("127.0.0.1", 18766, timeout=12)
        try:
            connection.request("POST", "/decision", json.dumps(fixture["input"]),
                               {"Content-Type": "application/json"})
            response = connection.getresponse()
            result = json.loads(response.read())
            assert response.status == 200, result
            if fixture["expected"] in {"convoy", "run"} and "--4b" not in sys.argv:
                assert result["option"] == fixture["expected"], result
            else:
                assert result["option"] in fixture["input"]["allowed"], result
            print(f"PASS real Qwen: {fixture['input']['memory']} -> {result['option']} ({time.perf_counter()-start:.2f}s)", flush=True)
        finally:
            connection.close()
    if "--4b" in sys.argv:
        stats = subprocess.run(
            ["powershell", "-NoProfile", "-Command",
             f"(Get-Process -Id {worker.pid}).WorkingSet64"],
            capture_output=True, text=True, check=True
        ) if worker else None
        if stats:
            print(f"CPU model working set after inference: {int(stats.stdout.strip()) / 2**30:.2f} GiB", flush=True)
    if "--browser" in sys.argv:
        subprocess.run(["node.exe", str(root / "work" / "play-overdrive.cjs")], check=True)
finally:
    server.terminate()
    server.wait(timeout=5)
    if worker:
        worker.terminate()
        worker.wait(timeout=5)
