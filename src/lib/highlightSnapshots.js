// Raw player-state snapshots at the ticks just before each kill. The highlight candidate layer reads
// these alongside core/events/moves, so scoring/weight changes never need another parser pass. The
// cache version follows the candidate schema: bumping highlightCandidates.VERSION invalidates old
// snapshot rows with the same fields.
const parser = require('./parserAdapter');
const { VERSION, snapshotTicks, SNAPSHOT_PROPS } = require('./highlightCandidates');

const SNAPSHOT_VERSION = VERSION;

function extractSnapshots(file, core, adapter = parser) {
  const ticks = snapshotTicks(core);
  const rows = ticks.length ? adapter.parseTicks(file, SNAPSHOT_PROPS, ticks) : [];
  return { version: SNAPSHOT_VERSION, ticks, rows };
}

module.exports = { SNAPSHOT_VERSION, extractSnapshots };
