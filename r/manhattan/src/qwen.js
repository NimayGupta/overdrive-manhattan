// Live Qwen 3.5 4B client wired to /health, /agent-mind, /chat (proxied by server.py -> :8766)
// Gracefully falls back to crisp Manhattan-aware Sim Minds when Qwen is offline.

const SIM_LINES = {
  juno: [
    ['Sunny Broadway traffic is wide open — grab a coffee and let’s run 42nd!', 'Need to hit Midtown Market after my shift before food stock dips.'],
    ['Heard the bodega on 45th dropped prices again. Good day for a fast errand.', 'If my energy drops below 30 I’m recharging at Bryant Park.'],
    ['Race me down to Wall Street and I’ll buy the dollar slice.', 'Always check who your allies are before taking a risky shift.'],
  ],
  silk: [
    ['Everyone’s rushing into One Astor offices before lunch. Demand is humming.', 'My DQN Q-values favor working right now — cash buffer matters.'],
    ['Don’t ignore the grocery supply. When food stock drops, peer trades spike.', 'Keep your circle tight: two solid allies beat ten strangers.'],
    ['Juno talks loud; I watch the neighborhood economy.', 'Bluebird Coffee is where half the block links up.'],
  ],
  mira: [
    ['Good morning Free City! Sunshine on Fifth Ave, bodegas busy, cabs rolling.', 'Listeners love watching citizens sprint between offices and diners.'],
    ['Breaking rumor: someone tipped a teller at Free City Bank ten bucks!', 'Maybe Guy is right about this skyline feeling strangely alive.'],
    ['Headlines at noon: coffee demand hits a record near Times Square.', 'Keep the drama sunny till sunset.'],
  ],
  guy: [
    ['Wait... don’t just have a good day, have a GREAT day! Need my coffee first!', 'Why do I know my exact energy level and cash balance at all times?'],
    ['I work at Free City Bank, I grab groceries, I rest in the park — wait, is that a neural net deciding?', 'Something bright and amazing is happening in Manhattan today!'],
    ['Look at that blue sky and all these stores! Hey, want to be allies?', 'Wait... why can I see tiny labels above every coffee shop?'],
  ],
};

export class QwenClient {
  constructor() {
    this.ready = false;
    this.model = 'Sim Minds (Offline)';
    this.states = {};
  }

  async checkHealth() {
    try {
      const r = await fetch('/health', { cache: 'no-store' });
      if (!r.ok) {
        this.ready = false;
        this.model = 'Sim Minds (Start Qwen 4B cmd)';
        return false;
      }
      const j = await r.json();
      this.ready = !!j.ready;
      this.model = j.model ? `${j.model}${j.ready ? '' : ' (loading)'}` : 'Sim Minds';
      return this.ready;
    } catch {
      this.ready = false;
      this.model = 'Sim Minds (Offline)';
      return false;
    }
  }

  getState(npc) {
    if (!this.states[npc.id]) {
      this.states[npc.id] = {
        mood: 'confident', trust: 0, heat: 0, ego: 1, paranoia: 0, grudge: 0,
        thought: '', memory: [], history: [],
      };
    }
    return this.states[npc.id];
  }

  _formatDqnContext(dqn) {
    if (!dqn) return '';
    const q = dqn.qValues
      ? `Q(rest=${dqn.qValues.rest}, work=${dqn.qValues.work}, buy_food=${dqn.qValues.buy_food}, ally=${dqn.qValues.ally})`
      : '';
    const allies = Array.isArray(dqn.allies) && dqn.allies.length ? dqn.allies.join(', ') : 'none yet';
    return `Live DQN state: job=${dqn.job || 'citizen'}, money=$${dqn.money}, food=${dqn.food}/12, energy=${dqn.energy}/100, health=${dqn.health}/10, chosen_action=${dqn.action} (${dqn.statusText || ''}), allies=[${allies}] ${q}`;
  }

  async think(npc, worldSummary, dqnState = null) {
    const st = this.getState(npc);
    if (!this.ready) {
      const pool = SIM_LINES[npc.id] || SIM_LINES.juno;
      const pick = pool[Math.floor(Math.random() * pool.length)];
      const liveHint = dqnState ? `${dqnState.statusText}. ($${Math.round(dqnState.money)} · Food ${Math.round(dqnState.food)} · Energy ${Math.round(dqnState.energy)}%)` : pick[1];
      st.thought = liveHint;
      return { say: pick[0], thought: liveHint, mood: st.mood };
    }
    const dqnLine = this._formatDqnContext(dqnState);
    try {
      const r = await fetch('/agent-mind', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          allowed: ['rest', 'work', 'buy_food', 'ally', 'race', 'watch', 'report'],
          actor: npc.name,
          identity: `${npc.name}, ${npc.role} living in bright sunny Manhattan ("Free City")`,
          voice: npc.voice,
          flaw: npc.flaw,
          values: 'thriving in the neighborhood, friendship, coffee, money, survival',
          goal: npc.goal,
          nemesis: 'running out of cash or groceries',
          memory: st.memory.slice(-6).join(' | '),
          beliefs: `Current district: ${worldSummary}. ${dqnLine}`,
          world: `${worldSummary}. ${dqnLine}`,
          sequence: st.memory.length,
        }),
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      st.mood = j.mood || st.mood;
      st.thought = j.thought || '';
      if (j.say) st.memory.push(j.say);
      return { say: j.say || '', thought: j.thought || '', mood: st.mood };
    } catch {
      return null;
    }
  }

  async chat(npc, message, worldSummary, dqnState = null) {
    const st = this.getState(npc);
    st.history.push({ role: 'user', content: message });
    st.history = st.history.slice(-6);
    const dqnLine = this._formatDqnContext(dqnState);
    if (!this.ready) {
      const pool = SIM_LINES[npc.id] || SIM_LINES.juno;
      const pick = pool[Math.floor(Math.random() * pool.length)];
      const statsNote = dqnState
        ? ` Right now I'm ${dqnState.statusText.toLowerCase()} (cash $${Math.round(dqnState.money)}, food ${Math.round(dqnState.food)}, energy ${Math.round(dqnState.energy)}%, allies: ${dqnState.allyCount || 0}).`
        : '';
      const reply = `${pick[0]}${statsNote} (Run "Play Overdrive Manhattan (Qwen 4B).cmd" for live Qwen dialogue.)`;
      st.history.push({ role: 'assistant', content: reply });
      st.thought = pick[1];
      return { reply, thought: pick[1], mood: st.mood, action: 'none' };
    }
    const r = await fetch('/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actor: npc.name,
        identity: `${npc.name}, ${npc.role} in sunny Manhattan ("Free City")`,
        voice: npc.voice,
        flaw: npc.flaw,
        values: 'community, cash, food, energy, friendship',
        goal: npc.goal,
        mood: st.mood,
        trust: st.trust, heat: st.heat, ego: st.ego, paranoia: st.paranoia, grudge: st.grudge,
        nemesis: 'empty pockets', awareness: npc.id === 'guy' ? 55 : 15,
        memory: st.memory.slice(-6).join(' | '),
        beliefs: `Setting: Bright sunny Manhattan neighborhood (${worldSummary}). ${dqnLine}`,
        rumors: '',
        world: `${worldSummary}. ${dqnLine}`,
        message,
        history: st.history.slice(-4),
      }),
    });
    if (!r.ok) throw new Error('Chat HTTP ' + r.status);
    const j = await r.json();
    st.mood = j.mood || st.mood;
    st.thought = j.thought || '';
    st.trust = Math.max(-5, Math.min(5, st.trust + (j.trust || 0)));
    st.heat = Math.max(-5, Math.min(5, st.heat + (j.heat || 0)));
    st.memory.push(`Player said "${message.slice(0, 60)}"; replied "${(j.reply || '').slice(0, 80)}"`);
    st.history.push({ role: 'assistant', content: j.reply || '' });
    return { reply: j.reply || '...', thought: j.thought || '', mood: st.mood, action: j.action || 'none' };
  }
}
