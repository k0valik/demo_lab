'use strict';

// Page registry (loaded before app.js; pure, no DOM/state imports).
// Page modules register a name with its render/repaint entrypoints so the shell's applyPageView /
// rerender can dispatch without an if-chain. Definitions are stored per name; a later definition of
// the same name replaces the previous one (classic scripts load after app.js and may re-register a
// page as its code moves into a module). Render/repaint callbacks receive no arguments so they stay
// free to resolve globals at call time (perf.js wraps the global entrypoint names).

const Pages = (() => {
  const registry = new Map();
  const stats = { defines: 0, replaces: 0 };

  function define(name, def) {
    if (typeof name !== 'string' || !name) throw new TypeError('Pages.define(name, def): name must be a non-empty string');
    if (!def || typeof def !== 'object') throw new TypeError(`Pages.define("${name}"): def must be an object`);
    if (typeof def.render !== 'function') throw new TypeError(`Pages.define("${name}"): render must be a function`);
    if (def.repaint !== undefined && typeof def.repaint !== 'function')
      throw new TypeError(`Pages.define("${name}"): repaint must be a function when given`);
    if (def.invalidate !== undefined && typeof def.invalidate !== 'function')
      throw new TypeError(`Pages.define("${name}"): invalidate must be a function when given`);
    if (registry.has(name)) stats.replaces++;
    registry.set(name, def);
    stats.defines++;
    return Pages;
  }

  const has = name => registry.has(name);
  const get = name => registry.get(name) || null;
  const names = () => [...registry.keys()];

  function render(name) {
    const def = registry.get(name);
    return def ? def.render() : undefined;
  }

  function repaint(name) {
    const def = registry.get(name);
    return def && typeof def.repaint === 'function' ? def.repaint() : undefined;
  }

  function invalidate(name) {
    const def = name === undefined ? null : registry.get(name);
    if (name === undefined) return undefined;
    return def && typeof def.invalidate === 'function' ? def.invalidate() : undefined;
  }

  function diagnostics() {
    return { count: registry.size, defines: stats.defines, replaces: stats.replaces, names: names() };
  }

  return { define, has, get, render, repaint, invalidate, names, diagnostics };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { Pages };
