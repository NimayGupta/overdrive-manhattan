# Qwen Local AI Setup Guide (`QWEN_SETUP.md`)

This repo excludes `r/work/qwen/` (the `llama-server` runtime and `.gguf` weights) because the model files exceed GitHub's 100 MB per-file limit (`qwen35-4b.gguf` ≈ 2.6 GB, `model.gguf` ≈ 469 MB).

Without `r/work/qwen/`, **both games still run completely** using built-in **Sim Minds**. Follow the steps below to enable live local **Qwen 3.5 4B** (recommended) or **Qwen 2.5 0.5B** NPC dialogue, inner monologues, rumors, and autonomous actions.

> **Instructions for an AI Agent (e.g., Antigravity):**
> If a user asks you to enable Qwen AI after cloning this repo, execute Steps 1–4 below relative to the repo root. Do **not** modify `Run Dead Air with Qwen.py` unless the upstream runtime CLI flags changed. Verify Step 5 returns `{"ok": true, "ready": true}` before telling the user it is ready.

---

## Required Directory Layout

`r/outputs/Run Dead Air with Qwen.py` expects this exact layout relative to the repo root:

```text
r/
└── work/
    └── qwen/
        ├── runtime/
        │   └── llama-server.exe     # plus its companion .dll files from the zip
        ├── qwen35-4b.gguf           # ~2.6 GB (used by "Play Overdrive Manhattan (Qwen 4B).cmd")
        └── model.gguf               # ~469 MB (optional lightweight fallback for 0.5B launchers)
```

*(On macOS/Linux, pass `--runtime /path/to/llama-server --model /path/to/model.gguf` directly to `Run Dead Air with Qwen.py`.)*

---

## Step 1 — Create the Target Folder

```powershell
New-Item -ItemType Directory -Force -Path "r\work\qwen\runtime" | Out-Null
```

## Step 2 — Download `llama.cpp` Runtime (`llama-server.exe`)

1. Open or query the latest release of [`ggml-org/llama.cpp`](https://github.com/ggml-org/llama.cpp/releases).
2. Download the Windows x64 archive matching your hardware:
   - **No dedicated GPU / Intel Graphics:** `llama-<tag>-bin-win-cpu-x64.zip` *(or `win-vulkan-x64.zip` if Vulkan drivers are installed)*
   - **NVIDIA GPU:** `llama-<tag>-bin-win-cuda-*-x64.zip`
3. Extract the zip contents straight into `r\work\qwen\runtime\` so that **`r\work\qwen\runtime\llama-server.exe`** exists directly inside `runtime\` (not nested inside an extra subfolder).

Quick check:
```powershell
Test-Path "r\work\qwen\runtime\llama-server.exe"
```

## Step 3 — Download a Qwen GGUF Model

Pick **one** (or both):

### Option A — Recommended: `Qwen3.5-4B` (Q4_K_M, ~2.6 GB)
- Save as **`r\work\qwen\qwen35-4b.gguf`**.
- Download a `Q4_K_M` GGUF build of `Qwen3.5-4B-Instruct` (or `Qwen2.5-3B/4B-Instruct` Q4_K_M) from Hugging Face (e.g., search `Qwen3.5-4B Q4_K_M GGUF` on Hugging Face — `bartowski` or `Qwen` official repos).
- Must be a valid single-file `.gguf` model compatible with `llama-server.exe`.

### Option B — Lightweight CPU Fallback: `Qwen2.5-0.5B-Instruct` (Q4_K_M, ~469 MB)
- Save as **`r\work\qwen\model.gguf`**.
- Much faster on older laptops/CPUs (lower dialogue quality than 4B).
- Source: `Qwen/Qwen2.5-0.5B-Instruct-GGUF` on Hugging Face (`qwen2.5-0.5b-instruct-q4_k_m.gguf`).

Example PowerShell download (replace `<URL>` with the exact Hugging Face `resolve/main/...` GGUF URL):
```powershell
Invoke-WebRequest -Uri "<URL>" -OutFile "r\work\qwen\qwen35-4b.gguf"
```

*(Minimum recommended RAM: 8 GB free for 4B, 2 GB free for 0.5B.)*

## Step 4 — Launch Game + Local Qwen Backend

### Manhattan Edition (Three.js + Real NYC)
Double-click or run:
```bat
r\outputs\Play Overdrive Manhattan (Qwen 4B).cmd
```

Or run manually in two terminals:
```powershell
# Terminal 1 — Qwen 4B AI backend (:8766 -> llama-server :18769)
python "r\outputs\Run Dead Air with Qwen.py" --overdrive --port 8766 --model-port 18769 --model "r\work\qwen\qwen35-4b.gguf"

# Terminal 2 — Manhattan web & proxy server (:8770)
node "r\manhattan\server.mjs" 8770 8766
```
Then open **`http://127.0.0.1:8770/`**.

### Single-File WebGL2 Edition
```bat
r\outputs\Play Overdrive with Qwen 4B.cmd
```
*(Or `Play Overdrive with Qwen.cmd` for the lightweight `model.gguf` 0.5B model.)*

## Step 5 — Verify Backend Health

```powershell
Invoke-RestMethod "http://127.0.0.1:8766/health"
```
Expected response once the model finishes loading (~5–20 seconds):
```json
{ "ok": true, "model": "Qwen3.5 4B", "ready": true }
```
The top-right HUD badge inside Manhattan will automatically flip from **`Sim Minds`** to **`Qwen3.5 4B`**.

## Endpoints Served by `Run Dead Air with Qwen.py`

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/health` | Readiness & active model name |
| `POST` | `/agent-mind` | Autonomous NPC route choice, mood, inner thought, and street bark |
| `POST` | `/chat` | Live in-character dialogue with `trust`/`heat`/`ego`/`paranoia`/`grudge` deltas & tool actions |
| `POST` | `/decision` | Strategic rival decision |

## Troubleshooting
- **`/health` returns `503` on Manhattan (`:8770`):** Qwen backend (`:8766`) isn't running yet — start Terminal 1 above or wait 10–20s for model load.
- **Model crashes on load:** Make sure `llama-server.exe` and its DLLs match your CPU/GPU architecture and aren't nested inside an extra subfolder under `r\work\qwen\runtime\`.
- **Port already in use:** Change `--port` / `--model-port` in the command line and pass the matching Qwen port as the 2nd arg to `server.mjs`.
