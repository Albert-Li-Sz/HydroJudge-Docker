'use strict';

// Check the image's configuration preparation against the official --judge
// installer defaults. Real cgroup/file-limit behavior is tested separately in Linux.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createRequire } = require('node:module');

const requireJudge = createRequire('/opt/hydrojudge/package.json');
const yaml = requireJudge('js-yaml');

async function main() {
  const dir = fs.mkdtempSync('/tmp/hydrojudge-policy-');
  const input = path.join(dir, 'judge.yaml');
  const base = { hosts: { main: { server_url: 'https://hydro-validation.invalid/', uname: 'judge', password: 'temporary-local-validation' } } };
  function prepare(extra = {}, valid = true) {
    fs.writeFileSync(input, yaml.dump({ ...base, ...extra }), { mode: 0o600 });
    const child = spawnSync(process.execPath, ['/opt/hydrojudge/runtime/prepare-config.cjs'], {
      env: { ...process.env, CONFIG_FILE: input }, encoding: 'utf8',
    });
    if (!valid) {
      assert.notEqual(child.status, 0, `Invalid rate ${String(extra.rate)} was accepted`);
      assert.match(child.stderr, /rate must be a finite positive number/);
      return;
    }
    assert.equal(child.status, 0, child.stderr);
    return yaml.load(fs.readFileSync('/run/hydrojudge/judge.yaml', 'utf8'));
  }
  try {
    const defaults = prepare();
    assert.equal(defaults.stdio_size, '256m');
    assert.equal(defaults.rerun, 2);
    assert.equal(fs.existsSync('/run/hydrojudge/output-limit'), false);
    console.log('PASS: official installer defaults: stdio_size=256m, rerun=2');
    for (const rate of [0, -1, NaN, Infinity, '1']) prepare({ rate }, false);
    assert.equal(prepare({ rate: 0.75 }).rate, 0.75);
    prepare();
    console.log('PASS: invalid rates rejected; positive fractional calibration retained');

    const custom = prepare({ stdio_size: '16m', rerun: 0 });
    assert.equal(custom.stdio_size, '16m');
    assert.equal(custom.rerun, 0);
    console.log('PASS: explicit stdio_size/rerun overrides preserved');
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
