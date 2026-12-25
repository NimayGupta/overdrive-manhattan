const assert = require('node:assert/strict');
const fs = require('node:fs');
const { Module } = require('node:module');
const path = require('node:path');

const filename = path.resolve(__dirname, '../outputs/Dead Air.html');
const script = fs.readFileSync(filename, 'utf8').match(/<script>([\s\S]+)<\/script>/)[1];
const engine = new Module(filename);
engine._compile(script, filename);
const {fresh, chooseNightOne, advance, applyRoute, interfere, collect, finish, decision, parseDecision} = engine.exports;

for (const [choice, route, place] of [['copy','roof','arcade'],['protect','kiosk','tea']]) {
  let s = fresh();
  assert.equal(advance(s), false);
  assert.equal(chooseNightOne(s, choice), true);
  s = JSON.parse(JSON.stringify(s));
  assert.equal(advance(s), true);
  assert.equal(decision(s).recommendation, 'archive');
  assert.equal(applyRoute(s, 'roof', 'simulation'), false);
  assert.equal(applyRoute(s, 'archive', 'simulation'), true);
  assert.equal(interfere(s), true);
  assert.equal(interfere(s), false);
  assert.equal(collect(s, 'archive'), false);
  assert.equal(applyRoute(s, 'archive', 'Qwen'), false);
  const input = decision(s);
  assert.equal(input.recommendation, route);
  assert.equal(parseDecision('archive', input.allowed), null);
  assert.equal(parseDecision(' '+route+'\n', input.allowed), route);
  assert.equal(applyRoute(s, route, 'Qwen'), true);
  assert.equal(collect(s, place, 'promise'), true);
  assert.equal(collect(s, place, 'promise'), false);
  assert.equal(finish(s), true);
  assert.equal(finish(s), false);
  assert.equal(s.owner, route==='roof'?'vale':'mira');
  assert.equal(s.quest.changed,true);
}
const direct = fresh();
chooseNightOne(direct,'copy');
advance(direct);
applyRoute(direct,'archive','simulation');
assert.equal(collect(direct,'archive'),true);
assert.equal(interfere(direct),false);
assert.equal(finish(direct),true);
assert.equal(direct.owner,'mira');
console.log('PASS: save round-trip, three completion routes, interference, stale proposal and duplicate-action rejection');
