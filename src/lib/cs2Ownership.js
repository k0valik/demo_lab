// Single-owner guard for every HLAE/CS2 lifecycle in the main process. Only one of the recording
// sidecar, Watch/Practice viewer session, training session, scenario recorder or explicit asset
// update may own CS2 at a time; handlers claim before touching the session and release in finally.
// Pure state machine so the transition matrix is testable without Electron or a Windows host.

const OWNER_MODES = Object.freeze([
  'idle',
  'watch',
  'practice',
  'training',
  'scenarioRecord',
  'recording',
  'assetUpdate'
]);
const ACTIVE_MODES = Object.freeze(OWNER_MODES.slice(1));

function normalizeMode(mode) {
  if (!OWNER_MODES.includes(mode)) throw new Error(`Unknown CS2 owner mode "${mode}".`);
  return mode;
}

function ownerConflict(mode, owner) {
  const error = new Error(`${mode} cannot own CS2 while ${owner} owns it.`);
  error.code = 'CS2_OWNER_CONFLICT';
  error.owner = owner;
  error.requested = mode;
  return error;
}

function createCs2Ownership(initial = 'idle') {
  let owner = normalizeMode(initial);
  if (owner !== 'idle') throw new Error('CS2 ownership must start idle.');

  function current() {
    return owner;
  }

  function is(mode) {
    return owner === normalizeMode(mode);
  }

  function isIdle() {
    return owner === 'idle';
  }

  function isBusy() {
    return owner !== 'idle';
  }

  function canClaim(mode) {
    normalizeMode(mode);
    if (mode === 'idle') return false;
    return owner === 'idle';
  }

  function assertCanClaim(mode) {
    normalizeMode(mode);
    if (mode === 'idle' || owner !== 'idle') throw ownerConflict(mode, owner);
    return true;
  }

  function claim(mode) {
    if (mode === 'idle') throw new Error('Cannot claim idle CS2 ownership.');
    assertCanClaim(mode);
    owner = mode;
    return mode;
  }

  function release(mode) {
    if (owner === 'idle') {
      if (mode !== undefined) throw new Error(`Cannot release ${normalizeMode(mode)}; CS2 is idle.`);
      return 'idle';
    }
    if (mode !== undefined && normalizeMode(mode) !== owner) {
      throw new Error(`Cannot release ${mode}; ${owner} owns CS2.`);
    }
    const previous = owner;
    owner = 'idle';
    return previous;
  }

  function assert(mode) {
    const want = normalizeMode(mode);
    if (owner !== want) {
      const error = new Error(`Expected CS2 owner ${want}, but ${owner} owns it.`);
      error.code = 'CS2_OWNER_MISMATCH';
      error.owner = owner;
      error.expected = want;
      throw error;
    }
    return owner;
  }

  function assertIdle() {
    if (owner !== 'idle') {
      const error = new Error(`CS2 is busy with ${owner}.`);
      error.code = 'CS2_OWNER_BUSY';
      error.owner = owner;
      throw error;
    }
    return true;
  }

  return {
    current,
    is,
    isIdle,
    isBusy,
    canClaim,
    assertCanClaim,
    claim,
    release,
    assert,
    assertIdle,
    get mode() {
      return owner;
    }
  };
}

module.exports = { OWNER_MODES, ACTIVE_MODES, createCs2Ownership, normalizeMode };
