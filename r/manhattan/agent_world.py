"""Overdrive: Manhattan Edition — Live Multi-Agent DQN Citizen-World Service.

Adapted directly from bestcoder99/Deep-Q-Network (agents.py / "Agent World"):
  - Exact 4 -> 32 -> 32 -> 4 ReLU Deep Q-Network with target network & replay buffer
  - Exact survival state vector: [money, food, energy, health]
  - Exact action space: ["rest", "work", "buy_food", "ally"]
  - Exact city economy mechanics: shared foodAvailability market, P2P trades,
    interaction trust scores (agentsInteracted), and mutual alliances (alliesList)
  - Zero PyTorch dependency: runs in pure Python + NumPy (~15 ms startup warm-train!)

Serves HTTP JSON on 127.0.0.1:8768 (proxied by server.mjs / server.py):
  GET  /health-world   -> simulation telemetry & DQN training metrics
  GET  /world-state    -> live stats + Q-values + assigned Manhattan venue for active citizens
  GET  /agent/<id>     -> deep inspection record for one citizen
  POST /world-action   -> player intervention (tip, feed, befriend, boost_food, reset)
"""
from __future__ import annotations

import argparse
import collections
import http.server
import json
import math
import os
import random
import threading
import time
import urllib.parse

import numpy as np

ROOT = os.path.dirname(os.path.abspath(__file__))
VENUES_PATH = os.path.join(ROOT, "assets", "data", "venues_manhattan.json")

ACTIONS = ["rest", "work", "buy_food", "ally"]
ACTION_LABELS = {
    "rest": "RESTING",
    "work": "WORKING",
    "buy_food": "BUYING FOOD",
    "ally": "ALLYING",
}

FIRST_NAMES = [
    "Maya", "Liam", "Sofia", "Noah", "Chloe", "Mateo", "Zoe", "Ethan",
    "Priya", "Lucas", "Aria", "Leo", "Nadia", "Caleb", "Elena", "Owen",
    "Tessa", "Julian", "Hana", "Devon", "Mila", "Omar", "Clara", "Isaac",
    "Ruby", "Eli", "Naomi", "Sam", "Kira", "Miles", "Anya", "Dylan",
    "Lila", "Tariq", "Grace", "Ben", "Iris", "Nico", "Eva", "Marco",
    "Sora", "Jack", "Leila", "Finn", "Tara", "Gabe", "Rosa", "Max",
]
LAST_NAMES = [
    "Rivera", "Chen", "Patel", "Brooks", "Kim", "Diaz", "Hayes", "Rossi",
    "Foster", "Singh", "Reed", "Park", "Cruz", "Bennett", "Shah", "Cohen",
    "Price", "Ng", "Santos", "Ward", "Lopez", "Gray", "Lin", "Ellis",
    "Morgan", "Vega", "Cho", "Grant", "Ali", "Ford", "Kwan", "West",
]
JOBS = [
    ("Bank Teller", "bank"),
    ("Barista", "cafe"),
    ("Grocery Clerk", "grocery"),
    ("Bodega Owner", "bodega"),
    ("Software Dev", "office"),
    ("Architect", "office"),
    ("Financial Analyst", "office"),
    ("Line Cook", "diner"),
    ("Pizza Chef", "pizza"),
    ("Baker", "bakery"),
    ("Pharmacist", "pharmacy"),
    ("Bike Courier", "bodega"),
    ("Designer", "office"),
    ("Receptionist", "hotel"),
    ("Trader", "bank"),
    ("Reporter", "office"),
]
OUTFIT_COLORS = [
    "#38bdf8", "#34d399", "#fbbf24", "#fb7185", "#a78bfa",
    "#2dd4bf", "#f97316", "#60a5fa", "#4ade80", "#f472b6",
]

# Times Square origin fallback venues in case venues_manhattan.json hasn't been generated yet
FALLBACK_VENUES = [
    {"id": "fb-bank", "name": "Free City Bank", "type": "bank", "x": 80.0, "z": -50.0, "sidewalkX": 80.0, "sidewalkZ": -50.0},
    {"id": "fb-groc", "name": "Midtown Market Grocery", "type": "grocery", "x": 67.0, "z": 100.0, "sidewalkX": 67.0, "sidewalkZ": 100.0},
    {"id": "fb-bodega", "name": "45th St Corner Bodega", "type": "bodega", "x": -96.0, "z": 22.0, "sidewalkX": -96.0, "sidewalkZ": 22.0},
    {"id": "fb-cafe", "name": "Bluebird Coffee", "type": "cafe", "x": -46.0, "z": -100.0, "sidewalkX": -46.0, "sidewalkZ": -100.0},
    {"id": "fb-office", "name": "One Astor Office Tower", "type": "office", "x": -118.0, "z": 72.0, "sidewalkX": -118.0, "sidewalkZ": 72.0},
    {"id": "fb-park", "name": "Duffy Square Plaza", "type": "park", "x": 38.0, "z": -116.0, "sidewalkX": 38.0, "sidewalkZ": -116.0},
    {"id": "fb-pizza", "name": "Broadway Dollar Slice", "type": "pizza", "x": -58.0, "z": 127.0, "sidewalkX": -58.0, "sidewalkZ": 127.0},
    {"id": "fb-diner", "name": "Starlight Diner 24H", "type": "diner", "x": 54.0, "z": 194.0, "sidewalkX": 54.0, "sidewalkZ": 194.0},
]

# Named AI protagonists synced with src/config.js NPC_CAST
NAMED_CAST = [
    {"id": "juno", "name": "Juno", "job": "Street Racer & Courier", "color": "#ff5ca8", "anchor": (50.0, -66.0), "strategy": "adaptive"},
    {"id": "silk", "name": "Silk", "job": "Parts Broker & Fixer", "color": "#c084fc", "anchor": (-58.0, 66.0), "strategy": "adaptive"},
    {"id": "mira", "name": "Mira", "job": "Radio DJ — Morrow FM", "color": "#ffba5c", "anchor": (-76.0, -133.0), "strategy": "adaptive"},
    {"id": "guy", "name": "Guy", "job": "Bank Teller (Waking Up)", "color": "#5ef2df", "anchor": (-2140.0, 5600.0), "strategy": "adaptive"},
]


class NumpyDQN:
    """Exact 4 -> 32 -> 32 -> 4 ReLU MLP matching bestcoder99/Deep-Q-Network with Adam."""

    def __init__(self, in_dim: int = 4, h1: int = 32, h2: int = 32, out_dim: int = 4, seed: int = 42, lr: float = 0.0025):
        rng = np.random.default_rng(seed)
        self.lr = lr
        self.beta1 = 0.9
        self.beta2 = 0.999
        self.eps = 1e-8
        self.t = 0
        self.params = {
            "W1": (rng.standard_normal((in_dim, h1)) * math.sqrt(2.0 / in_dim)).astype(np.float32),
            "b1": np.zeros((h1,), dtype=np.float32),
            "W2": (rng.standard_normal((h1, h2)) * math.sqrt(2.0 / h1)).astype(np.float32),
            "b2": np.zeros((h2,), dtype=np.float32),
            "W3": (rng.standard_normal((h2, out_dim)) * math.sqrt(2.0 / h2)).astype(np.float32),
            "b3": np.zeros((out_dim,), dtype=np.float32),
        }
        self.m = {k: np.zeros_like(v) for k, v in self.params.items()}
        self.v = {k: np.zeros_like(v) for k, v in self.params.items()}

    def copy_from(self, other: "NumpyDQN") -> None:
        for k in self.params:
            self.params[k] = other.params[k].copy()

    def forward(self, x: np.ndarray) -> np.ndarray:
        h1 = np.maximum(0.0, x @ self.params["W1"] + self.params["b1"])
        h2 = np.maximum(0.0, h1 @ self.params["W2"] + self.params["b2"])
        return h2 @ self.params["W3"] + self.params["b3"]

    def train_step(self, states: np.ndarray, actions: np.ndarray, targets: np.ndarray) -> float:
        p = self.params
        n = states.shape[0]
        # Forward with cached activations
        z1 = states @ p["W1"] + p["b1"]
        a1 = np.maximum(0.0, z1)
        z2 = a1 @ p["W2"] + p["b2"]
        a2 = np.maximum(0.0, z2)
        q = a2 @ p["W3"] + p["b3"]

        idx = np.arange(n)
        diff = q[idx, actions] - targets
        loss = float(np.mean(diff * diff))

        dq = np.zeros_like(q)
        dq[idx, actions] = (2.0 / n) * diff

        gW3 = a2.T @ dq
        gb3 = dq.sum(axis=0)
        da2 = dq @ p["W3"].T
        dz2 = da2 * (z2 > 0)
        gW2 = a1.T @ dz2
        gb2 = dz2.sum(axis=0)
        da1 = dz2 @ p["W2"].T
        dz1 = da1 * (z1 > 0)
        gW1 = states.T @ dz1
        gb1 = dz1.sum(axis=0)

        grads = {"W1": gW1, "b1": gb1, "W2": gW2, "b2": gb2, "W3": gW3, "b3": gb3}
        self.t += 1
        b1, b2 = self.beta1, self.beta2
        lr_t = self.lr * math.sqrt(1.0 - b2 ** self.t) / (1.0 - b1 ** self.t)
        for k, g in grads.items():
            # Gradient clip for rock-solid live stability
            g = np.clip(g, -5.0, 5.0)
            self.m[k] = b1 * self.m[k] + (1.0 - b1) * g
            self.v[k] = b2 * self.v[k] + (1.0 - b2) * (g * g)
            self.params[k] -= lr_t * self.m[k] / (np.sqrt(self.v[k]) + self.eps)
        return loss


def norm_state(money: float, food: float, energy: float, health: float) -> np.ndarray:
    """Normalize [money, food, energy, health] smoothly to [0..1]-ish for stable ReLU gradients."""
    return np.array([
        min(money, 120.0) / 60.0,
        min(food, 12.0) / 10.0,
        min(energy, 100.0) / 100.0,
        min(health, 10.0) / 10.0,
    ], dtype=np.float32)


def evaluate_state_buckets(money: float, food: float, energy: float, health: float) -> tuple[str, str, str, str]:
    """Discrete state evaluation preserved from dqn_agents_ref.py."""
    m = "low_money" if money < 15 else ("medium_money" if money < 30 else "high_money")
    f = "low_food" if food < 3 else ("medium_food" if food < 7 else "high_food")
    e = "low_energy" if energy < 30 else ("medium_energy" if energy < 70 else "high_energy")
    h = "low_health" if health < 3 else ("medium_health" if health < 7 else "high_health")
    return m, f, e, h


def load_venues() -> list[dict]:
    if os.path.isfile(VENUES_PATH):
        try:
            with open(VENUES_PATH, "r", encoding="utf-8") as f:
                data = json.load(f)
            venues = data.get("venues") or []
            if venues:
                return venues
        except Exception as exc:
            print(f"[agent_world] warn: could not read venues_manhattan.json ({exc}), using fallbacks")
    return list(FALLBACK_VENUES)


def pick_nearby_venue(venues: list[dict], types: tuple[str, ...], ax: float, az: float, max_radius: float, rng: random.Random) -> dict:
    pool = [v for v in venues if v.get("type") in types and (v["x"] - ax) ** 2 + (v["z"] - az) ** 2 <= max_radius ** 2]
    if not pool:
        pool = [v for v in venues if v.get("type") in types]
    if not pool:
        pool = venues
    return rng.choice(pool)


class ManhattanAgentWorld:
    def __init__(self, num_agents: int = 120):
        self.lock = threading.RLock()
        self.rng = random.Random(2026)
        self.venues = load_venues()
        self.model = NumpyDQN(4, 32, 32, 4, seed=42, lr=0.0025)
        self.target_model = NumpyDQN(4, 32, 32, 4, seed=42, lr=0.0025)
        self.target_model.copy_from(self.model)
        self.replay = collections.deque(maxlen=8000)
        self.batch_size = 64
        self.gamma = 0.90
        self.target_update_freq = 80
        self.training_steps = 0
        self.last_loss = 0.0
        self.epsilon = 0.08

        self.num_agents = num_agents
        self.tick_count = 0
        self.sim_day = 1
        self.food_availability = 240
        self.num_trades = 0
        self.num_known_trades = 0
        self.agents: list[dict] = []
        self.agent_by_id: dict[str, dict] = {}
        self.last_step_at = time.time()

        self._init_agents()
        self._warm_start_dqn()

    def _init_agents(self) -> None:
        self.agents = []
        self.agent_by_id = {}
        self.tick_count = 0
        self.sim_day = 1
        self.food_availability = 260
        self.num_trades = 0
        self.num_known_trades = 0
        rng = self.rng

        used_names = {c["name"] for c in NAMED_CAST}

        for i in range(self.num_agents):
            if i < len(NAMED_CAST):
                c = NAMED_CAST[i]
                aid = c["id"]
                name = c["name"]
                job = c["job"]
                color = c["color"]
                ax, az = c["anchor"]
                strategy = c["strategy"]
                is_named = True
                work_types = ("bank",) if aid == "guy" else ("office", "bank", "hotel")
                radius = 320.0
            else:
                aid = f"cit_{i - len(NAMED_CAST):03d}"
                for _ in range(12):
                    fn = rng.choice(FIRST_NAMES)
                    ln = rng.choice(LAST_NAMES)
                    name = f"{fn} {ln}"
                    if name not in used_names:
                        used_names.add(name)
                        break
                job, jtype = rng.choice(JOBS)
                color = OUTFIT_COLORS[i % len(OUTFIT_COLORS)]
                # Put first 36 visible citizens clustered right around Times Square / Midtown!
                if i < 36:
                    ax, az = rng.uniform(-220, 220), rng.uniform(-220, 220)
                    radius = 290.0
                elif i < 48:
                    # Wall St / FiDi crew around Guy
                    ax, az = -2140.0 + rng.uniform(-220, 220), 5600.0 + rng.uniform(-220, 220)
                    radius = 320.0
                else:
                    ax, az = rng.uniform(-1600, 1400), rng.uniform(-1600, 3200)
                    radius = 450.0
                # Mix strategies inspired by dqn_agents_ref.py (majority adaptive DQN!)
                strategy = "adaptive" if rng.random() < 0.80 else rng.choice(("worker", "survivalist", "risk-taker"))
                is_named = False
                work_types = (jtype, "office", "bank")

            home_v = pick_nearby_venue(self.venues, ("apartment", "park", "hotel"), ax, az, radius, rng)
            work_v = pick_nearby_venue(self.venues, work_types, ax, az, radius, rng)
            food_v = pick_nearby_venue(self.venues, ("grocery", "bodega", "cafe", "pizza", "diner", "bakery"), ax, az, radius, rng)
            rest_v = pick_nearby_venue(self.venues, ("park", "cafe", "apartment"), ax, az, radius, rng)

            start_money = round(rng.uniform(14.0, 58.0), 1)
            start_food = round(rng.uniform(2.0, 8.5), 1)
            start_energy = round(rng.uniform(35.0, 95.0), 1)
            start_health = round(rng.uniform(5.5, 9.8), 1)
            start_action = "work" if i % 3 == 0 else ("buy_food" if i % 3 == 1 else "rest")
            v_map = {"work": work_v, "buy_food": food_v, "rest": rest_v, "ally": food_v}
            tv = v_map[start_action]

            a = {
                "idx": i,
                "id": aid,
                "name": name,
                "isNamed": is_named,
                "visible": i < 40,  # 4 named + 36 visible walking citizens!
                "job": job,
                "color": color,
                "strategy": strategy,
                "money": start_money,
                "food": start_food,
                "energy": start_energy,
                "health": start_health,
                "alive": True,
                "action": start_action,
                "qValues": {"rest": 0.0, "work": 0.0, "buy_food": 0.0, "ally": 0.0},
                "interacted": {},
                "allies": [],
                "homeVenue": home_v,
                "workVenue": work_v,
                "foodVenue": food_v,
                "restVenue": rest_v,
                "targetVenue": tv,
                "statusText": self._describe_action(start_action, tv["name"]),
                "recent": [],
                "modelIndex": i % 16,
            }
            self.agents.append(a)
            self.agent_by_id[aid] = a

    def _describe_action(self, action: str, venue_name: str) -> str:
        if action == "work":
            return f"Working shift at {venue_name}"
        if action == "buy_food":
            return f"Getting food at {venue_name}"
        if action == "rest":
            return f"Recharging at {venue_name}"
        return f"Meeting allies near {venue_name}"

    def _compute_reward(self, action: str, m_s: str, f_s: str, e_s: str, h_s: str, succeeded: bool, num_allies: int, num_interacted: int) -> float:
        """Reward shaping faithful to dqn_agents_ref.py, balanced so citizens form thriving Manhattan life."""
        r = 0.0
        if not succeeded:
            r -= 14.0
        if action == "rest":
            r += {"low_energy": 34, "medium_energy": 4, "high_energy": -14}[e_s]
            r += {"low_health": 22, "medium_health": -4, "high_health": -12}[h_s]
            r += {"low_food": -8, "medium_food": 4, "high_food": 4}[f_s]
            r += {"low_money": -4, "medium_money": 3, "high_money": 6}[m_s]
        elif action == "work":
            r += {"low_money": 26, "medium_money": 12, "high_money": 4}[m_s]
            r += {"low_energy": -24, "medium_energy": 6, "high_energy": 14}[e_s]
            r += {"low_food": -10, "medium_food": 5, "high_food": 10}[f_s]
            r += {"low_health": -14, "medium_health": 8, "high_health": 12}[h_s]
        elif action == "buy_food":
            r += {"low_food": 34, "medium_food": 0, "high_food": -26}[f_s]
            r += {"low_money": -12, "medium_money": 8, "high_money": 12}[m_s]
            r += {"low_energy": -12, "medium_energy": 0, "high_energy": -2}[e_s]
            r += {"low_health": 8, "medium_health": 4, "high_health": -2}[h_s]
        elif action == "ally":
            r += {"low_money": -16, "medium_money": 4, "high_money": 14}[m_s]
            r += {"low_energy": -22, "medium_energy": 4, "high_energy": 14}[e_s]
            r += {"low_food": -8, "medium_food": 4, "high_food": 10}[f_s]
            r += {"low_health": -10, "medium_health": 6, "high_health": 10}[h_s]
            if num_allies < 6 and num_interacted >= 1:
                r += 10.0
            elif num_allies >= 6:
                r += 4.0
        return r

    def _warm_start_dqn(self) -> None:
        """Fast synthetic experience pre-training (~0.15s) so Q-values are smart on frame 1."""
        rng = np.random.default_rng(7)
        for _ in range(900):
            money = float(rng.uniform(0, 80))
            food = float(rng.uniform(0, 10))
            energy = float(rng.uniform(5, 100))
            health = float(rng.uniform(1, 10))
            act_idx = int(rng.integers(0, 4))
            act = ACTIONS[act_idx]
            m_s, f_s, e_s, h_s = evaluate_state_buckets(money, food, energy, health)
            nm, nf, ne, nh = money, food, energy, health
            ok = False
            if act == "rest" and food >= 0.8:
                nf = max(0.0, food - 0.8)
                ne = min(100.0, energy + 24.0)
                nh = min(10.0, health + 1.1)
                ok = True
            elif act == "work" and health > 1.0 and energy > 12.0 and food >= 0.7:
                nm = min(200.0, money + 14.0)
                nf = max(0.0, food - 0.7)
                ne = max(0.0, energy - 12.0)
                nh = max(0.5, health - 0.3)
                ok = True
            elif act == "buy_food" and money >= 9.0:
                nm = money - 9.0
                nf = min(12.0, food + 4.5)
                ne = max(0.0, energy - 6.0)
                ok = True
            elif act == "ally" and money >= 12.0 and energy > 22.0 and food >= 1.0:
                nm = money - 6.0
                ne = energy - 16.0
                ok = True
            rew = self._compute_reward(act, m_s, f_s, e_s, h_s, ok, int(rng.integers(0, 4)), 3)
            self.replay.append((
                norm_state(money, food, energy, health),
                act_idx,
                rew,
                norm_state(nm, nf, ne, nh),
                0.0,
            ))

        # Mini-batch SGD warm-up (200 steps)
        for step in range(220):
            self._train_from_replay()
            if (step + 1) % self.target_update_freq == 0:
                self.target_model.copy_from(self.model)

        # Evaluate initial Q-values for all citizens
        states = np.stack([norm_state(a["money"], a["food"], a["energy"], a["health"]) for a in self.agents])
        qs = self.model.forward(states)
        for a, q in zip(self.agents, qs):
            a["qValues"] = {ACTIONS[k]: round(float(q[k]), 2) for k in range(4)}

    def _train_from_replay(self) -> None:
        if len(self.replay) < self.batch_size:
            return
        batch = self.rng.sample(self.replay, self.batch_size)
        states = np.stack([b[0] for b in batch])
        actions = np.array([b[1] for b in batch], dtype=np.int64)
        rewards = np.array([b[2] for b in batch], dtype=np.float32)
        next_states = np.stack([b[3] for b in batch])
        dones = np.array([b[4] for b in batch], dtype=np.float32)

        next_q = self.target_model.forward(next_states)
        max_next_q = np.max(next_q, axis=1)
        targets = rewards + self.gamma * max_next_q * (1.0 - dones)
        self.last_loss = self.model.train_step(states, actions, targets)
        self.training_steps += 1
        if self.training_steps % self.target_update_freq == 0:
            self.target_model.copy_from(self.model)

    def _choose_action(self, a: dict, q_vec: np.ndarray) -> tuple[int, str]:
        strat = a["strategy"]
        if strat == "worker":
            if (a["energy"] < 20 or a["health"] < 2.5) and a["food"] >= 1:
                return 0, "rest"
            if a["food"] < 1.5 and a["money"] >= 9:
                return 2, "buy_food"
            return 1, "work"
        if strat == "survivalist":
            if (a["energy"] < 48 or a["health"] < 5.0) and a["food"] >= 1:
                return 0, "rest"
            if a["food"] < 3.8 and a["money"] >= 9:
                return 2, "buy_food"
            return 1, "work"
        if strat == "risk-taker":
            if a["money"] >= 14 and a["energy"] > 35 and self.rng.random() < 0.25:
                return 3, "ally"
            if a["energy"] < 10 and a["food"] >= 1:
                return 0, "rest"
            if a["food"] < 1.0 and a["money"] >= 9:
                return 2, "buy_food"
            return 1, "work"

        # Default: live DQN adaptive policy (epsilon-greedy)
        if self.rng.random() < self.epsilon:
            idx = self.rng.randint(0, 3)
        else:
            idx = int(np.argmax(q_vec))
        return idx, ACTIONS[idx]

    def step_world(self) -> None:
        with self.lock:
            self.tick_count += 1
            if self.tick_count % 6 == 0:
                self.sim_day += 1
                self.food_availability = min(400, self.food_availability + 95)

            # Batch-evaluate Q-values for all agents (ultra fast in numpy!)
            states = np.stack([norm_state(a["money"], a["food"], a["energy"], a["health"]) for a in self.agents])
            q_all = self.model.forward(states)

            # Advance a subset of 20 citizens per tick so visible agents transition smoothly every ~12-18s
            # while always keeping the 4 named AI stars fresh.
            for idx, a in enumerate(self.agents):
                a["qValues"] = {ACTIONS[k]: round(float(q_all[idx, k]), 2) for k in range(4)}
                if not a["alive"]:
                    # Gentle Free-City respawn so the neighborhood never becomes empty
                    if self.rng.random() < 0.15:
                        a["alive"] = True
                        a["money"] = 22.0
                        a["food"] = 4.0
                        a["energy"] = 65.0
                        a["health"] = 7.5
                    continue

                if not (idx < 4 or ((idx + self.tick_count) % 3 == 0)):
                    continue

                old_vec = states[idx]
                m_s, f_s, e_s, h_s = evaluate_state_buckets(a["money"], a["food"], a["energy"], a["health"])
                act_idx, act = self._choose_action(a, q_all[idx])
                succeeded = False

                if act == "rest":
                    if a["food"] >= 0.7:
                        a["food"] = max(0.0, a["food"] - 0.7)
                        a["energy"] = min(100.0, a["energy"] + 22.0)
                        a["health"] = min(10.0, a["health"] + 0.9)
                        succeeded = True
                    else:
                        a["health"] = max(1.0, a["health"] - 0.4)
                    tv = a["restVenue"]

                elif act == "work":
                    if a["health"] > 1.0 and a["energy"] > 12.0 and a["food"] >= 0.7:
                        pay = 12.0 + (4.0 if a["job"] in ("Financial Analyst", "Trader", "Architect", "Software Dev") else 0.0)
                        a["money"] = min(500.0, a["money"] + pay)
                        a["food"] = max(0.0, a["food"] - 0.7)
                        a["energy"] = max(0.0, a["energy"] - 11.5)
                        a["health"] = max(1.0, a["health"] - 0.25)
                        succeeded = True
                    else:
                        a["energy"] = max(0.0, a["energy"] - 4.0)
                    tv = a["workVenue"]

                elif act == "buy_food":
                    if a["money"] >= 9.0:
                        if self.food_availability >= 4:
                            a["money"] -= 9.0
                            a["food"] = min(12.0, a["food"] + 4.4)
                            a["energy"] = max(0.0, a["energy"] - 5.0)
                            self.food_availability -= 4
                            succeeded = True
                        else:
                            # Peer-to-peer food trade from dqn_agents_ref.py
                            partner = next(
                                (p for p in self.agents if p["idx"] != idx and p["alive"] and p["food"] >= 6.0),
                                None,
                            )
                            if partner and a["money"] >= 12.0:
                                a["money"] -= 12.0
                                a["food"] = min(12.0, a["food"] + 2.5)
                                partner["money"] = min(500.0, partner["money"] + 12.0)
                                partner["food"] = max(0.0, partner["food"] - 2.5)
                                pid = partner["id"]
                                known = pid in a["interacted"]
                                a["interacted"][pid] = round(a["interacted"].get(pid, 0.0) + 1.0, 1)
                                partner["interacted"][a["id"]] = round(partner["interacted"].get(a["id"], 0.0) + 0.5, 1)
                                self.num_trades += 1
                                if known:
                                    self.num_known_trades += 1
                                succeeded = True
                    tv = a["foodVenue"]

                else:  # ally
                    other = self.agents[self.rng.randint(0, self.num_agents - 1)]
                    if other["idx"] != idx and a["money"] >= 6.0 and a["energy"] > 18.0:
                        a["money"] -= 6.0
                        a["energy"] = max(0.0, a["energy"] - 14.0)
                        oid = other["id"]
                        a["interacted"][oid] = round(a["interacted"].get(oid, 0.0) + 1.2, 1)
                        other["interacted"][a["id"]] = round(other["interacted"].get(a["id"], 0.0) + 1.2, 1)
                        if oid not in a["allies"] and len(a["allies"]) < 8:
                            a["allies"].append(oid)
                        if a["id"] not in other["allies"] and len(other["allies"]) < 8:
                            other["allies"].append(a["id"])
                        succeeded = True
                    tv = a["foodVenue"] if self.rng.random() < 0.6 else a["restVenue"]

                # Gentle Free-City baseline rounding & keep simulation vibrant
                a["money"] = round(max(0.0, a["money"]), 1)
                a["food"] = round(max(0.0, min(12.0, a["food"])), 1)
                a["energy"] = round(max(0.0, min(100.0, a["energy"])), 1)
                a["health"] = round(max(0.5, min(10.0, a["health"])), 1)

                a["action"] = act
                a["targetVenue"] = tv
                a["statusText"] = self._describe_action(act, tv["name"])
                a["recent"].append({"t": self.tick_count, "a": act, "ok": succeeded, "v": tv["name"]})
                if len(a["recent"]) > 6:
                    a["recent"].pop(0)

                rew = self._compute_reward(act, m_s, f_s, e_s, h_s, succeeded, len(a["allies"]), len(a["interacted"]))
                new_vec = norm_state(a["money"], a["food"], a["energy"], a["health"])
                self.replay.append((old_vec, act_idx, rew, new_vec, 0.0))

            # Run 2 live DQN replay gradient updates per simulation tick
            self._train_from_replay()
            self._train_from_replay()
            self.last_step_at = time.time()

    def apply_player_action(self, body: dict) -> dict:
        action = str(body.get("action") or "").lower()
        agent_id = str(body.get("agentId") or "")
        amount = float(body.get("amount") or 10.0)
        with self.lock:
            if action == "reset":
                self._init_agents()
                self._warm_start_dqn()
                return {"ok": True, "message": "City economy reset."}
            if action == "restock_food":
                self.food_availability = min(500, self.food_availability + 120)
                return {"ok": True, "foodStock": self.food_availability}

            a = self.agent_by_id.get(agent_id)
            if not a:
                return {"ok": False, "error": f"unknown agentId: {agent_id}"}

            old_vec = norm_state(a["money"], a["food"], a["energy"], a["health"])
            if action == "tip":
                a["money"] = round(min(500.0, a["money"] + max(1.0, min(100.0, amount))), 1)
                a["health"] = round(min(10.0, a["health"] + 0.5), 1)
                msg = f"Tipped {a['name']} ${int(amount)}!"
                act_idx = 1
                rew = 18.0
            elif action == "feed":
                a["food"] = round(min(12.0, a["food"] + 4.0), 1)
                a["energy"] = round(min(100.0, a["energy"] + 18.0), 1)
                a["health"] = round(min(10.0, a["health"] + 1.0), 1)
                msg = f"Bought food for {a['name']}!"
                act_idx = 2
                rew = 22.0
            elif action == "befriend":
                if "player" not in a["allies"]:
                    a["allies"].append("player")
                a["energy"] = round(min(100.0, a["energy"] + 10.0), 1)
                msg = f"You and {a['name']} are now allies!"
                act_idx = 3
                rew = 20.0
            else:
                return {"ok": False, "error": f"unsupported action: {action}"}

            new_vec = norm_state(a["money"], a["food"], a["energy"], a["health"])
            self.replay.append((old_vec, act_idx, rew, new_vec, 0.0))
            self._train_from_replay()
            q = self.model.forward(new_vec[None, :])[0]
            a["qValues"] = {ACTIONS[k]: round(float(q[k]), 2) for k in range(4)}
            return {"ok": True, "message": msg, "agent": self._serialize_agent(a)}

    def _serialize_agent(self, a: dict, full: bool = False) -> dict:
        tv = a["targetVenue"]
        ally_names = [
            "You" if aid == "player" else (self.agent_by_id[aid]["name"] if aid in self.agent_by_id else aid)
            for aid in a["allies"][:6]
        ]
        out = {
            "id": a["id"],
            "name": a["name"],
            "isNamed": a["isNamed"],
            "job": a["job"],
            "color": a["color"],
            "strategy": a["strategy"],
            "money": a["money"],
            "food": a["food"],
            "energy": a["energy"],
            "health": a["health"],
            "alive": a["alive"],
            "action": a["action"],
            "actionLabel": ACTION_LABELS.get(a["action"], a["action"].upper()),
            "qValues": a["qValues"],
            "statusText": a["statusText"],
            "targetVenue": {
                "id": tv["id"],
                "name": tv["name"],
                "type": tv["type"],
                "x": tv.get("sidewalkX", tv["x"]),
                "z": tv.get("sidewalkZ", tv["z"]),
            },
            "allies": ally_names,
            "allyCount": len(a["allies"]),
            "modelIndex": a["modelIndex"],
        }
        if full:
            out["recent"] = a["recent"]
            out["interactedCount"] = len(a["interacted"])
        return out

    def get_summary(self) -> dict:
        with self.lock:
            alive = sum(1 for a in self.agents if a["alive"])
            avg_money = sum(a["money"] for a in self.agents) / max(1, alive)
            total_allies = sum(len(a["allies"]) for a in self.agents) // 2
            action_counts = {act: 0 for act in ACTIONS}
            for a in self.agents:
                if a["alive"]:
                    action_counts[a["action"]] = action_counts.get(a["action"], 0) + 1
            return {
                "ok": True,
                "ready": True,
                "engine": "numpy-dqn-4-32-32-4",
                "source": "bestcoder99/Deep-Q-Network",
                "tick": self.tick_count,
                "day": self.sim_day,
                "totalAgents": self.num_agents,
                "alive": alive,
                "avgMoney": round(avg_money, 1),
                "foodStock": int(self.food_availability),
                "totalTrades": self.num_trades,
                "knownTrades": self.num_known_trades,
                "totalAllies": total_allies,
                "trainingSteps": self.training_steps,
                "loss": round(self.last_loss, 3),
                "actionCounts": action_counts,
                "venueCount": len(self.venues),
            }

    def get_world_state(self) -> dict:
        with self.lock:
            visible = [self._serialize_agent(a) for a in self.agents if a["visible"]]
            return {**self.get_summary(), "agents": visible}

    def get_agent(self, agent_id: str) -> dict | None:
        with self.lock:
            a = self.agent_by_id.get(agent_id)
            return self._serialize_agent(a, full=True) if a else None


WORLD: ManhattanAgentWorld | None = None


class AgentWorldHandler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"

    def _send_json(self, code: int, payload: dict) -> None:
        data = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self) -> None:
        self._send_json(204, {})

    def do_GET(self) -> None:
        clean = urllib.parse.urlparse(self.path).path
        if WORLD is None:
            self._send_json(503, {"ok": False, "ready": False})
            return
        if clean == "/health-world":
            self._send_json(200, WORLD.get_summary())
            return
        if clean == "/world-state":
            self._send_json(200, WORLD.get_world_state())
            return
        if clean.startswith("/agent/"):
            aid = urllib.parse.unquote(clean[len("/agent/"):])
            rec = WORLD.get_agent(aid)
            if rec:
                self._send_json(200, {"ok": True, "agent": rec})
            else:
                self._send_json(404, {"ok": False, "error": "agent not found"})
            return
        self._send_json(404, {"ok": False, "error": "not found"})

    def do_POST(self) -> None:
        clean = urllib.parse.urlparse(self.path).path
        if clean == "/world-action" and WORLD is not None:
            try:
                length = int(self.headers.get("Content-Length", 0))
                raw = self.rfile.read(min(length, 16384)) if length > 0 else b"{}"
                body = json.loads(raw.decode("utf-8"))
            except Exception:
                self._send_json(400, {"ok": False, "error": "invalid json"})
                return
            res = WORLD.apply_player_action(body)
            self._send_json(200 if res.get("ok") else 400, res)
            return
        self._send_json(404, {"ok": False, "error": "not found"})

    def log_message(self, fmt: str, *args) -> None:
        pass


class ThreadedHTTPServer(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def _sim_loop(interval_s: float) -> None:
    while True:
        time.sleep(interval_s)
        if WORLD is not None:
            try:
                WORLD.step_world()
            except Exception as exc:
                print(f"[agent_world] tick error: {exc}", flush=True)


def main() -> None:
    global WORLD
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8768)
    ap.add_argument("--agents", type=int, default=120)
    ap.add_argument("--tick-secs", type=float, default=2.2)
    args = ap.parse_args()

    t0 = time.time()
    WORLD = ManhattanAgentWorld(num_agents=args.agents)
    # Run a few live steps so alliances & trades exist right when the player loads in
    for _ in range(12):
        WORLD.step_world()
    print(
        f"[agent_world] LIVE at http://{args.host}:{args.port}/ "
        f"({args.agents} DQN citizens, {len(WORLD.venues)} Manhattan venues, "
        f"warm-trained {WORLD.training_steps} steps in {time.time() - t0:.2f}s)",
        flush=True,
    )

    bg = threading.Thread(target=_sim_loop, args=(args.tick_secs,), daemon=True)
    bg.start()

    srv = ThreadedHTTPServer((args.host, args.port), AgentWorldHandler)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n[agent_world] stopped.", flush=True)


if __name__ == "__main__":
    main()
