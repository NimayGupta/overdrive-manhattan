# Dead Air

A small single-player prototype of a persistent city. You are helping Mira, a midnight radio host, trace a broadcast that cut out while someone was still on the line.

## Play

- Double-click **Dead Air.html** to play immediately offline. To play with the local model on this PC, double-click **Play Dead Air with Qwen.cmd**. Keep its console open while you play.
- Use WASD or the arrow keys and press E at a marker. You can also click a location marker to walk there and interact.
- Visit the radio booth, choose what to do with the first broadcast, then select **End Night 01**. Reload the same page if you want to verify that Mira remembers what you did.
- Return to the booth and ask about the recorder. Race Vale to the archive for the original, or let the timer expire and play the replacement quest. **Test interference** lets a reviewer trigger the same world event right away.
- The file and localhost versions use separate browser saves. Use **New run** to clear the current version’s save.

## What the demo proves

Mira remembers a durable player choice. Vale’s competing objective can move the actual recorder, making the old quest impossible. Mira then picks a new objective from available places and interactions. The quest log records the reason for the change. You can bypass local inference and play all routes with the simulation policy.

Local mode uses Qwen2.5-0.5B-Instruct Q4_K_M on the CPU through llama.cpp. The model selects a route from two engine-checked alternatives after interference and receives the saved memory as context. The first offer has one valid route. The game owns item ownership, deadlines and quest state. Dialogue and action verbs are authored. This slice uses a simulated rival and one event-driven scenario.

## Setup on another Windows PC

The HTML file works by itself. For Qwen mode, place the Python and CMD launchers next to the HTML and install Python 3. You can pass an explicit CPU build of [llama.cpp](https://github.com/ggml-org/llama.cpp/releases) and the [official Qwen GGUF](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF) to the Python launcher.

```powershell
python "Run Dead Air with Qwen.py" --runtime "C:/path/llama-server.exe" --model "C:/path/qwen2.5-0.5b-instruct-q4_k_m.gguf"
```

Use the Windows x64 CPU build on a standard x64 PC. The model download is about 469 MiB. Both local services bind to loopback. The footer reports whether a route came from Qwen or the simulation. If the model does not start or respond in time, play continues through the simulation.
