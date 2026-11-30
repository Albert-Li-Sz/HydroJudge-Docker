'use strict';

// A site that keeps rejecting the judge WebSocket handshake (for example after
// its sessions were invalidated) must see at most one attempt per retry delay.
// Unpatched HydroJudge schedules a retry from both 'error' and 'close', so the
// attempts double every round until the process runs out of memory.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const duration = 6000;
const delay = 100; // fast-retry.cjs replaces the production 30 s delay.

async function main() {
  const folder = fs.mkdtempSync('/tmp/hydrojudge-retry-growth-');
  const attempts = [];
  let logins = 0;
  let child;
  const site = http.createServer(async (req, res) => {
    for await (const chunk of req) { /* Drain fixture credentials. */ }
    res.setHeader('Content-Type', 'application/json');
    if (req.url.endsWith('/login')) {
      logins++;
      res.setHeader('Set-Cookie', `sid=fixture-${logins}; Path=/; HttpOnly`);
      return res.end('{}');
    }
    res.end(JSON.stringify(req.headers.cookie ? {} : { url: '/login' }));
  });
  site.on('upgrade', (req, socket) => {
    socket.on('error', () => {}); // A rejected fixture handshake may reset its TCP socket.
    attempts.push(Date.now());
    socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  });
  const sandbox = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(req.url === '/version' ? { buildVersion: 'v1.14.2', copyOutOptional: true }
      : { fixSymlinkEscape: true, runnerConfig: { seccomp: true, cgroupType: 2, cgroupControllers: ['cpu', 'memory', 'pids'] } }));
  });
  try {
    await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve));
    await new Promise((resolve) => sandbox.listen(5050, '127.0.0.1', resolve));
    fs.writeFileSync(path.join(folder, 'input.yaml'), JSON.stringify({ hosts: { main: {
      server_url: `http://127.0.0.1:${site.address().port}/`, uname: 'fixture',
      password: 'temporary-test-password', noStatus: true } } }));
    const prep = spawnSync(process.execPath, ['/opt/hydrojudge/runtime/prepare-config.cjs'], {
      env: { ...process.env, CONFIG_FILE: path.join(folder, 'input.yaml') }, encoding: 'utf8',
    });
    assert.equal(prep.status, 0, prep.stderr);
    child = spawn(process.execPath, ['--require', path.join(__dirname, 'fast-retry.cjs'),
      '/opt/hydrojudge/node_modules/@hydrooj/hydrojudge/bin/hydrojudge.js'], {
      env: { ...process.env, CONFIG_FILE: '/run/hydrojudge/judge.yaml' }, stdio: 'ignore',
    });
    await new Promise((resolve) => setTimeout(resolve, duration));
    assert.ok(attempts.length >= 2, 'The judge did not retry the rejected handshake');
    const gaps = attempts.slice(1).map((time, i) => time - attempts[i]);
    const minGap = Math.min(...gaps);
    assert.ok(minGap >= delay * 0.9, `Concurrent reconnects detected (minimum gap ${minGap} ms)`);
    assert.ok(attempts.length <= duration / delay + 1, `Too many reconnects: ${attempts.length}`);
    assert.ok(logins >= 2, '401 handshakes must trigger a fresh login');
    console.log(JSON.stringify({ passed: true, attempts: attempts.length, minGapMs: minGap, logins }));
  } finally {
    child?.kill('SIGKILL');
    site.closeAllConnections();
    sandbox.closeAllConnections();
    site.close();
    sandbox.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
