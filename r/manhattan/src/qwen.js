// Live Qwen 3.5 4B client wired to /health, /agent-mind, /chat (proxied by server.py -> :8766)
// Gracefully falls back to crisp Manhattan-aware Sim Minds when Qwen is offline.

const SIM_LINES = {
  juno: [
    ['Broadway’s wet tonight — perfect for tearing up Midtown.', 'Silk thinks he owns Times Square. Cute.'],
    ['Heard sirens near 34th. Keep your foot planted.', 'If the Ferrari loses traction, I’m blaming the rain.'],
    ['Race me down to Wall Street and I’ll buy the espresso.', 'Never let a tourist out-brake me.'],
  ],
  silk: [
    ['Parts just spiked again in SoHo. Everybody wants turbo.', 'Too many eyes near the Hudson piers tonight.'],
    ['Don’t park hot iron under a Times Square camera.', 'Cash moves faster than rumors in FiDi.'],
    ['Juno talks loud; I move quiet.', 'I know a guy on Canal who wipes plates clean.'],
  ],
  mira: [
    ['Live from Midtown rooftops — the city never blinks.', 'Listeners eat up every siren chase across Brooklyn Bridge.'],
    ['Word on Fifth Ave: someone spotted a hypercar doing 150.', 'Keep the drama rolling till sunrise.'],
    ['Two yellow cabs just froze near Central Park. Weird.', 'Maybe Guy isn’t crazy after all.'],
  ],
  guy: [
    ['Wait... why do all the yellow cabs look identical at 2 AM?', 'This skyline feels way too rendered to be real.'],
    ['I work on Wall Street, I wear a blue shirt, I grab coffee. Wait—why?', 'Something outside the glass is controlling us!'],
    ['Enjoy your day! Don’t just have a good day, have a great day!', 'Okay seriously, who built Manhattan out of polygons?'],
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

  async think(npc, worldSummary) {
    const st = this.getState(npc);
    if (!this.ready) {
      const pool = SIM_LINES[npc.id] || SIM_LINES.juno;
      const pick = pool[Math.floor(Math.random() * pool.length)];
      st.thought = pick[1];
      return { say: pick[0], thought: pick[1], mood: st.mood };
    }
    try {
      const r = await fetch('/agent-mind', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          allowed: ['race', 'garage', 'pursue', 'ally', 'avoid', 'reserve', 'watch', 'report'],
          actor: npc.name,
          identity: `${npc.name}, ${npc.role} in Manhattan, New York City`,
          voice: npc.voice,
          flaw: npc.flaw,
          values: 'survival, street respect, money',
          goal: npc.goal,
          nemesis: 'NYPD patrol units',
          memory: st.memory.slice(-6).join(' | '),
          beliefs: `Current district: ${worldSummary}`,
          world: worldSummary,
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

  async chat(npc, message, worldSummary) {
    const st = this.getState(npc);
    st.history.push({ role: 'user', content: message });
    st.history = st.history.slice(-6);
    if (!this.ready) {
      const pool = SIM_LINES[npc.id] || SIM_LINES.juno;
      const pick = pool[Math.floor(Math.random() * pool.length)];
      const reply = `${pick[0]} (Run "Play Overdrive Manhattan (Qwen 4B).cmd" for live Qwen dialogue.)`;
      st.history.push({ role: 'assistant', content: reply });
      st.thought = pick[1];
      return { reply, thought: pick[1], mood: st.mood, action: 'none' };
    }
    const r = await fetch('/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actor: npc.name,
        identity: `${npc.name}, ${npc.role} in Manhattan, New York City`,
        voice: npc.voice,
        flaw: npc.flaw,
        values: 'survival, street respect, cash',
        goal: npc.goal,
        mood: st.mood,
        trust: st.trust, heat: st.heat, ego: st.ego, paranoia: st.paranoia, grudge: st.grudge,
        nemesis: 'NYPD', awareness: npc.id === 'guy' ? 45 : 10,
        memory: st.memory.slice(-6).join(' | '),
        beliefs: `Setting: Manhattan, NYC (${worldSummary})`,
        rumors: '',
        world: worldSummary,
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
