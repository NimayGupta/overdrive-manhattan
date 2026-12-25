import http.client
import os
from pathlib import Path
import subprocess
import sys
import time

root = Path(__file__).resolve().parents[1]
env = dict(os.environ, DEAD_AIR_PORT="18765")
server = subprocess.Popen([sys.executable, str(root / "outputs" / "Run Dead Air with Qwen.py"),
                           "--no-browser", "--port", "18765", "--model-port", "18761"])
try:
    for _ in range(100):
        connection = http.client.HTTPConnection("127.0.0.1", 18765, timeout=0.3)
        try:
            connection.request("GET", "/")
            if connection.getresponse().status == 200:
                break
        except OSError:
            time.sleep(0.25)
        finally:
            connection.close()
    else:
        raise RuntimeError("Game server did not start")
    subprocess.run(["node.exe", str(root / "work" / "play-dead-air.cjs")], env=env, check=True)
finally:
    server.terminate()
    server.wait(timeout=5)
