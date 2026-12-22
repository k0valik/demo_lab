// Per-match tracked stack selections, stored locally as a small JSON map keyed by the demo's content
// id. Demos do not say who queued together, so this is the friend's explicit picker choice; the
// Overview party button can suggest a starting point but never writes here on its own.
const fs = require('fs');
const path = require('path');

function participantIds(participants) {
  return new Set((participants || []).map(p => (typeof p === 'string' ? p : p?.steamid)).filter(Boolean));
}

function normalizeStack(players, participants) {
  const valid = participants ? participantIds(participants) : null;
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(players) ? players : []) {
    const id = String(raw || '');
    if (!id || seen.has(id) || (valid && !valid.has(id))) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function effectiveStack(saved, participants, defaultPlayer) {
  const savedIds = normalizeStack(saved, participants);
  if (savedIds.length) return { players: savedIds, source: 'saved' };
  if (defaultPlayer && participantIds(participants).has(defaultPlayer)) return { players: [defaultPlayer], source: 'default' };
  return { players: [], source: 'none' };
}

class MatchStacks {
  constructor(dir) {
    this.file = path.join(dir, 'match-stacks.json');
    this.data = {};
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) this.data = parsed;
    } catch {}
  }

  get(demoId, participants) {
    if (!demoId || !this.data[demoId]) return [];
    return normalizeStack(this.data[demoId], participants);
  }

  set(demoId, players, participants) {
    if (!demoId) throw new Error('A demo id is required to save a stack.');
    const normalized = normalizeStack(players, participants);
    if (normalized.length) this.data[demoId] = normalized;
    else delete this.data[demoId];
    this.save();
    return normalized;
  }

  all() {
    return { ...this.data };
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2));
  }
}

module.exports = { MatchStacks, normalizeStack, effectiveStack };
