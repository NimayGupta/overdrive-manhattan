"""Serve Dead Air / Overdrive and proxy bounded decisions, inner monologues, and live NPC chat to a local llama-server."""

import argparse
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
import time
import webbrowser


GAME = Path(__file__).with_name("Dead Air.html")
ROUTES = {"archive", "roof", "kiosk"}
AGENT_ROUTES = {
    "race", "arena", "garage", "repair", "pursue", "recover", "ally", "support", "avoid",
    "reserve", "inspect", "backup", "tune", "report", "enter", "watch",
}
MOODS = ("confident", "wary", "furious", "grateful", "hyped", "scheming", "calm", "awakened", "paranoid")
CHAT_ACTIONS = ("none", "ally", "pursue", "truce", "race", "backup", "tip", "frame_police", "wire_cash", "drop_car", "rumor", "pink_slip", "awaken")
MODEL_PORT = 18760
OVERDRIVE = False
MODEL_LABEL = "Qwen2.5 0.5B"


def _call_llama(messages, grammar=None, temperature=0.0, max_tokens=24, timeout=12.0):
    payload = {
        "model": "qwen-local",
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
        "chat_template_kwargs": {"enable_thinking": False},
    }
    if grammar:
        payload["grammar"] = grammar
    connection = HTTPConnection("127.0.0.1", MODEL_PORT, timeout=timeout)
    try:
        connection.request(
            "POST",
            "/v1/chat/completions",
            json.dumps(payload).encode("utf-8"),
            {"Content-Type": "application/json"},
        )
        response = connection.getresponse()
        if response.status != 200:
            raise OSError(f"Local inference returned HTTP {response.status}")
        raw = json.loads(response.read())
        return raw["choices"][0]["message"]["content"].strip()
    finally:
        connection.close()


def _gbnf_enum(values):
    return " | ".join(json.dumps(v) for v in values)


def _gbnf_json_enum(values):
    """GBNF rule emitting quoted JSON string literals like "reserve"."""
    return " | ".join(json.dumps(json.dumps(v)) for v in values)


def choose_route(data, autonomous=False):
    allowed = data["allowed"]
    recommended = data.get("recommendation")
    routes = AGENT_ROUTES if autonomous else {"convoy", "run", "reclaim"} if OVERDRIVE else ROUTES
    if (
        not isinstance(allowed, list)
        or not allowed
        or any(not isinstance(item, str) or item not in routes for item in allowed)
        or (not autonomous and recommended not in allowed)
    ):
        raise ValueError("Invalid routes")
    fields = ("actor", "identity", "values", "goal", "memory", "beliefs", "world") if autonomous else ("memory", "world")
    if any(not isinstance(data.get(k), str) or len(data[k]) > 600 for k in fields):
        raise ValueError("Invalid decision context")
    instructions = (
        "You play Juno, a street racing rival. A gift of the core earns the convoy job unless "
        "the player attacked you. If the player took the core, challenge them to run. If you "
        "already claimed the core first, a challenge to win it back is called reclaim."
        if OVERDRIVE else
        "You play Mira, a midnight radio host. Recover the missing broadcast. "
        "Respect the player's earlier choice and the current owner. "
        "The roof captures an echo quietly. A kiosk trade preserves the original. "
    )
    if autonomous:
        prompt = (
            f"You are {data['actor']}, {data['identity']}. "
            "Decide what you will physically do now. Choose pursue or avoid if the player attacked you. "
            "If they earned your trust and ally is available, consider driving beside them. "
            "If your car is missing and you did not see the thief, recover means search without accusing anyone. "
            "If the Comet is unavailable, get a spare or report it. If you have a car, enter the race. "
            f"Values: {data['values']}. Goal: {data['goal']}\n"
            f"Personal observations: {data['memory']}\nOwn beliefs: {data['beliefs']}\n"
            f"Current situation: {data['world']}\n"
            f"Choose one exact action ID from: {', '.join(allowed)}"
        )
    else:
        prompt = (
            instructions + " "
            "Pick one route. Reply with the exact route ID only.\n"
            f"Memory: {data['memory']}\nWorld: {data['world']}\n"
            f"Allowed routes: {', '.join(allowed)}\n"
            f"Tentative preference: {recommended}"
        )
    result = _call_llama(
        [{"role": "user", "content": prompt}],
        grammar="root ::= " + _gbnf_enum(allowed),
        temperature=0,
        max_tokens=12,
        timeout=10.8 if OVERDRIVE else 2.65,
    )
    if result not in allowed:
        raise ValueError("Model proposed an unavailable route")
    return result


def _clean_line(text, limit=140):
    val = str(text or "").strip().rstrip(",; ")
    return val[:limit]


def agent_mind(data):
    allowed = data.get("allowed")
    if not isinstance(allowed, list) or not allowed or any(a not in AGENT_ROUTES for a in allowed):
        raise ValueError("Invalid allowed actions")
    actor = str(data.get("actor", "Rival"))[:40]
    identity = str(data.get("identity", ""))[:180]
    voice = str(data.get("voice", "sharp, street-smart"))[:180]
    flaw = str(data.get("flaw", "stubborn"))[:100]
    values = str(data.get("values", ""))[:160]
    goal = str(data.get("goal", ""))[:180]
    nemesis = int(data.get("nemesis", 0))
    memory = str(data.get("memory", "Nothing yet."))[:400]
    beliefs = str(data.get("beliefs", ""))[:300]
    world = str(data.get("world", ""))[:400]
    system = (
        f"You are {actor}, {identity}. Voice: {voice}. Core flaw: {flaw}. Values: {values}. Goal: {goal}. "
        + (f"You are Nemesis Lv.{nemesis} and hold a bitter grudge after being knocked out before! " if nemesis > 0 else "")
        + "CRITICAL: Never sound like a polite AI assistant! Be flawed, petty, grumpy, dramatic, biased, or delightfully human. "
        "Respond ONLY with JSON: option (one allowed action ID), mood (one emotion), "
        "thought (1 short first-person private thought, under 12 words), "
        "say (1 punchy spoken street line, under 11 words)."
    )
    user = (
        f"What you personally remember: {memory}\n"
        f"What you believe: {beliefs}\n"
        f"Right now: {world}\n"
        f"Allowed action IDs: {', '.join(allowed)}"
    )
    grammar = (
        f'root ::= "{{\\"option\\":" opt ",\\"mood\\":" mood ",\\"thought\\":" shortstr ",\\"say\\":" shortstr "}}"\n'
        f'opt ::= {_gbnf_json_enum(allowed)}\n'
        f'mood ::= {_gbnf_json_enum(MOODS)}\n'
        'shortstr ::= "\\"" [a-zA-Z] [a-zA-Z0-9 ,.!?\':\\-()$/]{8,92} "\\""\n'
    )
    raw = _call_llama(
        [{"role": "system", "content": system}, {"role": "user", "content": user}],
        grammar=grammar,
        temperature=0.68,
        max_tokens=115,
        timeout=24.0,
    )
    parsed = json.loads(raw)
    if parsed.get("option") not in allowed:
        raise ValueError("Invalid option in agent_mind")
    if parsed.get("mood") not in MOODS:
        parsed["mood"] = "calm"
    return {
        "option": parsed["option"],
        "mood": parsed["mood"],
        "thought": _clean_line(parsed.get("thought"), 130),
        "say": _clean_line(parsed.get("say"), 130),
        "model": MODEL_LABEL,
    }


def npc_chat(data):
    actor = str(data.get("actor", "Juno"))[:40]
    identity = str(data.get("identity", ""))[:200]
    voice = str(data.get("voice", "witty, streetwise, human"))[:240]
    flaw = str(data.get("flaw", "stubborn"))[:120]
    values = str(data.get("values", ""))[:160]
    goal = str(data.get("goal", ""))[:200]
    mood = str(data.get("mood", "calm"))[:30]
    trust = int(data.get("trust", 0))
    heat = int(data.get("heat", 0))
    ego = int(data.get("ego", 5))
    paranoia = int(data.get("paranoia", 3))
    grudge = int(data.get("grudge", 0))
    nemesis = int(data.get("nemesis", 0))
    awareness = int(data.get("awareness", 0))
    memory = str(data.get("memory", "No history yet."))[:500]
    beliefs = str(data.get("beliefs", ""))[:350]
    rumors = str(data.get("rumors", "None yet."))[:260]
    world = str(data.get("world", ""))[:350]
    player_msg = str(data.get("message", "")).strip()[:280]
    if not player_msg:
        raise ValueError("Empty message")
    history = data.get("history", [])
    messages = [{
        "role": "system",
        "content": (
            f"Roleplay {actor}, {identity}. Voice & style: {voice}. Fatal flaw: {flaw}. "
            f"Values: {values}. Goal: {goal}. Mood: {mood}. "
            f"Trust: {trust}/6. Heat: {heat}/6. Ego: {ego}/10. Paranoia: {paranoia}/10. Grudge: {grudge}/10. "
            + (f"Nemesis Lv.{nemesis} (they knocked you out before!). " if nemesis > 0 else "")
            + (f"Game self-awareness: {awareness}% (when high, you realize you're in a Free-Guy-style video game!). " if actor.lower() == "guy" else "")
            + f"What you witnessed/remember: {memory} "
            f"Your beliefs: {beliefs} City rumors: {rumors} Live state: {world} "
            "Never claim to know facts you didn't witness or hear. "
            "CRITICAL: Never sound like a polite corporate chatbot! Lean hard into your flaw — be petty, proud, suspicious, greedy, dramatic, or absurdly cheerful. "
            "Reply in 1-2 punchy, vivid sentences. "
            "Choose action: none, ally, pursue, truce, race, backup, tip, "
            "frame_police (redirect cops to a rival), wire_cash (send $40), drop_car (spawn tuned ride), "
            "rumor (spread gossip), pink_slip (winner-takes-car race), awaken (realize this is a game). "
            "Return JSON ONLY with: reply, mood, thought, trust (-2..2), heat (-2..2), ego (-2..2), paranoia (-2..2), grudge (-2..2), action."
        ),
    }]
    if isinstance(history, list):
        for turn in history[-4:]:
            if isinstance(turn, dict) and turn.get("role") in ("user", "assistant") and isinstance(turn.get("content"), str):
                messages.append({"role": turn["role"], "content": turn["content"][:220]})
    messages.append({"role": "user", "content": player_msg})

    grammar = (
        'root ::= "{\\"reply\\":" reply ",\\"mood\\":" mood ",\\"thought\\":" thought '
        '",\\"trust\\":" delta ",\\"heat\\":" delta ",\\"ego\\":" delta ",\\"paranoia\\":" delta '
        '",\\"grudge\\":" delta ",\\"action\\":" act "}"\n'
        'reply ::= "\\"" [a-zA-Z] [a-zA-Z0-9 ,.!?\':;\\-()$/]{8,195} "\\""\n'
        'thought ::= "\\"" [a-zA-Z] [a-zA-Z0-9 ,.!?\':\\-()$/]{10,95} "\\""\n'
        f'mood ::= {_gbnf_json_enum(MOODS)}\n'
        'delta ::= "-2" | "-1" | "0" | "1" | "2"\n'
        f'act ::= {_gbnf_json_enum(CHAT_ACTIONS)}\n'
    )
    raw = _call_llama(messages, grammar=grammar, temperature=0.75, max_tokens=205, timeout=45.0)
    parsed = json.loads(raw)
    return {
        "reply": _clean_line(parsed.get("reply"), 240),
        "mood": parsed.get("mood") if parsed.get("mood") in MOODS else "calm",
        "thought": _clean_line(parsed.get("thought"), 130),
        "trust": max(-2, min(2, int(parsed.get("trust", 0)))),
        "heat": max(-2, min(2, int(parsed.get("heat", 0)))),
        "ego": max(-2, min(2, int(parsed.get("ego", 0)))),
        "paranoia": max(-2, min(2, int(parsed.get("paranoia", 0)))),
        "grudge": max(-2, min(2, int(parsed.get("grudge", 0)))),
        "action": parsed.get("action") if parsed.get("action") in CHAT_ACTIONS else "none",
        "model": MODEL_LABEL,
    }


class GameHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        super().log_message(format, *args)

    def send_body(self, status, body, mime):
        try:
            self.send_response(status)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionAbortedError, ConnectionResetError):
            pass

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path in ("/", "/Dead%20Air.html", "/Overdrive.html"):
            self.send_body(200, GAME.read_bytes(), "text/html; charset=utf-8")
        elif path == "/health":
            self.send_body(200, json.dumps({"ok": True, "model": MODEL_LABEL, "ready": model_ready()}).encode(), "application/json")
        elif path == "/favicon.ico":
            self.send_response(204)
            self.end_headers()
        else:
            self.send_error(404)

    def do_POST(self):
        allowed_paths = ("/decision", "/agent-plan", "/agent-mind", "/chat") if OVERDRIVE else ("/decision",)
        if self.path not in allowed_paths:
            self.send_error(404)
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 8192:
                raise ValueError("Invalid request length")
            payload = json.loads(self.rfile.read(size))
            if self.path == "/chat":
                body = json.dumps(npc_chat(payload)).encode("utf-8")
            elif self.path == "/agent-mind":
                body = json.dumps(agent_mind(payload)).encode("utf-8")
            else:
                decision = choose_route(payload, autonomous=self.path == "/agent-plan")
                body = json.dumps({"option": decision, "model": MODEL_LABEL}).encode("utf-8")
        except OSError:
            self.send_body(503, b"{}", "application/json")
            return
        except (ValueError, TypeError, KeyError, IndexError, json.JSONDecodeError) as exc:
            self.send_body(400, json.dumps({"error": str(exc)}).encode("utf-8"), "application/json")
            return
        self.send_body(200, body, "application/json")


def model_ready():
    connection = HTTPConnection("127.0.0.1", MODEL_PORT, timeout=0.5)
    try:
        connection.request("GET", "/health")
        return connection.getresponse().status == 200
    except OSError:
        return False
    finally:
        connection.close()


def start_model(runtime, model):
    if model_ready():
        return None
    if not runtime.is_file() or not model.is_file():
        print("Local model files unavailable. Starting in simulation mode.", flush=True)
        return None
    process = subprocess.Popen(
        [str(runtime), "-m", str(model), "--host", "127.0.0.1", "--port", str(MODEL_PORT),
         "-t", "4", "-c", "2048", "-np", "1", "-ngl", "0", "--reasoning", "off", "--no-webui"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    for _ in range(120):
        if model_ready():
            print(f"Local {MODEL_LABEL} is ready.", flush=True)
            return process
        if process.poll() is not None:
            break
        time.sleep(0.25)
    process.terminate()
    print("Local model did not start. Starting in simulation mode.", flush=True)
    return None


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--model-port", type=int, default=MODEL_PORT)
    pack = GAME.resolve().parents[1] / "work" / "qwen"
    parser.add_argument("--runtime", type=Path, default=pack / "runtime" / "llama-server.exe")
    parser.add_argument("--model", type=Path, default=pack / "model.gguf")
    parser.add_argument("--overdrive", action="store_true", help="Serve Overdrive instead of Dead Air")
    args = parser.parse_args()
    OVERDRIVE = args.overdrive
    if "4b" in args.model.name.lower():
        MODEL_LABEL = "Qwen3.5 4B"
    if OVERDRIVE:
        GAME = GAME.with_name("Overdrive.html")
    MODEL_PORT = args.model_port
    address = ("127.0.0.1", args.port)
    url = f"http://{address[0]}:{address[1]}/"
    with ThreadingHTTPServer(address, GameHandler) as server:
        worker = start_model(args.runtime.resolve(), args.model.resolve())
        try:
            print(f"{GAME.stem} is running at {url}. Press Ctrl+C to stop.", flush=True)
            if not args.no_browser:
                webbrowser.open(url)
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            if worker and worker.poll() is None:
                worker.terminate()
                worker.wait(timeout=5)
