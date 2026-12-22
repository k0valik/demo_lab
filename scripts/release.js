// Tags the current commit as v<version> and pushes the tag. The Release GitHub Actions workflow on
// k0valik/demo_lab builds the Windows installer, verifies the pinned binaries, attests the build,
// and publishes the GitHub Release that installed copies auto-update from.
//
//   1. raise "version" in package.json (e.g. 1.0.0 → 1.1.0), commit and push main
//   2. pnpm run release
//
// This does not build or upload anything locally; the release is built from the tagged commit on a
// GitHub-hosted Windows runner. Prefer a dry run first: Actions → Release → Run workflow.
const { execFileSync } = require('child_process');
const path = require('path');
const { REPO } = require('../src/lib/updater');

const root = path.join(__dirname, '..');
const { version } = require('../package.json');
const tag = `v${version}`;
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', ...opts });
const fail = msg => {
  console.error(msg);
  process.exit(1);
};

try {
  if (run('git', ['status', '--porcelain']).trim()) fail('Commit your changes first; the tag must point at committed code.');
  const head = run('git', ['rev-parse', 'HEAD']).trim();
  const remoteMain = run('git', ['ls-remote', 'origin', 'refs/heads/main']).split(/\s+/)[0];
  if (head !== remoteMain) fail('Push main first; the tag must point at a commit GitHub already has.');
  const existing = run('git', ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`]).trim();
  if (existing) fail(`Tag ${tag} already exists on origin. Raise "version" in package.json first.`);
  run('git', ['tag', tag], { stdio: 'inherit' });
  run('git', ['push', 'origin', tag], { stdio: 'inherit' });
  console.log(`Pushed ${tag}. The Release workflow on ${REPO} will build and publish it (or use Actions → Release for a dry run).`);
} catch (e) {
  fail(e.message);
}
