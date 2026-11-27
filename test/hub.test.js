// The hub's own checks: the server passes /<id>/… to the game's server (WebSockets too) and keeps the rest; every
// game has its tile picture and its name in every language; the hub's worker keeps away from the games' paths.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { createServer, parseGames } from '../server/server.js';
import { GAMES } from '../public/games.js';
import { GAME_LANGS } from '../public/lang.js';

const ROOT = new URL('..', import.meta.url);
const listen = (s) => new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(s.address().port)));

// a game's server: echoes what it got; /moved redirects; an upgrade on /ws answers 101 and echoes the bytes
let game, hub, base, seen = [];
const sockets = new Set();
before(async () => {
  game = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, host: req.headers.host, fwd: req.headers['x-forwarded-host'], xff: req.headers['x-forwarded-for'] });
      if (req.url === '/moved') { res.writeHead(302, { location: '/there' }); res.end(); return; }
      res.writeHead(200, { 'content-type': 'text/plain', 'x-game': 'yes' });
      res.end(`${req.method} ${req.url} ${body}`);
    });
  });
  game.on('upgrade', (req, socket) => {
    sockets.add(socket);
    seen.push({ upgrade: req.url });
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
    socket.on('data', (d) => socket.write(d));
  });
  const gp = await listen(game);
  const dead = net.createServer(); const dp = await listen(dead); dead.close();   // a port nobody listens on
  hub = createServer({ games: parseGames(`snake=http://127.0.0.1:${gp} roll=http://127.0.0.1:${dp}`) });
  base = `http://127.0.0.1:${await listen(hub)}`;
});
after(() => {
  for (const s of sockets) s.destroy();
  for (const s of [hub, game]) { s.closeAllConnections(); s.close(); }
});

test('HUB_GAMES: id=http://host:port, nothing else', () => {
  const g = parseGames(' snake=http://snake-game.snake-game.svc:8080,roll=http://roll:81/ ');
  assert.deepEqual([...g], [['snake', { host: 'snake-game.snake-game.svc', port: 8080 }], ['roll', { host: 'roll', port: 81 }]]);
  assert.equal(parseGames('').size, 0);
  for (const bad of ['snake', 'snake=https://x', 'Snake=http://x', 'snake=http://x/path']) assert.throws(() => parseGames(bad), bad);
});

test('proxy: /<id>/… goes to the game as /…, with the query and the body', async () => {
  seen = [];
  let r = await fetch(base + '/snake/client.js?v=2');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-game'), 'yes');
  assert.equal(await r.text(), 'GET /client.js?v=2 ');
  r = await fetch(base + '/snake/');
  assert.equal(await r.text(), 'GET / ');
  r = await fetch(base + '/snake/api/telemetry', { method: 'POST', body: '{"a":1}' });
  assert.equal(await r.text(), 'POST /api/telemetry {"a":1}');
  assert.match(seen[0].host, /^127\.0\.0\.1:\d+$/);
  await fetch(base + '/snake/', { headers: { 'x-forwarded-for': '1.2.3.4' } });
  assert.equal(seen.at(-1).xff, '1.2.3.4', 'the player\'s address stays last');
  assert.equal(seen[1].fwd, new URL(base).host);   // the address the player used
});

test('proxy: /<id> gets its slash, a redirect of the game stays inside its path', async () => {
  let r = await fetch(base + '/snake?room=ab', { redirect: 'manual' });
  assert.equal(r.status, 301);
  assert.equal(r.headers.get('location'), '/snake/?room=ab');
  r = await fetch(base + '/snake/moved', { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/snake/there');
});

test('navlog: a posted trace is taken (204), a huge one is dropped, nothing else is posted to the hub', async () => {
  const r = await fetch(base + '/api/navlog', { method: 'POST', body: JSON.stringify({ log: [[1, 'roll', 'tap']] }) });
  assert.equal(r.status, 204);
  await assert.rejects(fetch(base + '/api/navlog', { method: 'POST', body: 'x'.repeat(50000) }).then((x) => { if (x.status !== 204) throw new Error(String(x.status)); throw new Error('taken'); }));
  assert.equal((await fetch(base + '/api/other', { method: 'POST', body: '{}' })).status, 405);
});

test('proxy: a game that does not answer is a 502, not a hang', async () => {
  const r = await fetch(base + '/roll/');
  assert.equal(r.status, 502);
});

test('proxy: everything else is the hub\'s own', async () => {
  seen = [];
  assert.match(await (await fetch(base + '/')).text(), /<ul class="games"/);
  assert.equal((await fetch(base + '/games.js')).status, 200);
  assert.equal((await fetch(base + '/pipes/')).status, 404);   // not in HUB_GAMES
  assert.equal((await fetch(base + '/snakes/x')).status, 404);
  assert.equal((await fetch(base + '/healthz')).status, 200);
  assert.deepEqual(seen, []);
});

test('proxy: a WebSocket on /<id>/ws reaches the game\'s /ws and carries bytes both ways', async () => {
  seen = [];
  const port = Number(new URL(base).port);
  const got = await new Promise((ok, fail) => {
    const s = net.connect(port, '127.0.0.1', () => {
      s.write('GET /snake/ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n');
    });
    let buf = '';
    s.on('data', (d) => {
      buf += d;
      if (buf.includes('\r\n\r\n') && !buf.includes('ping')) s.write('ping');
      if (buf.endsWith('ping')) { s.destroy(); ok(buf); }
    });
    s.on('error', fail);
    setTimeout(() => fail(new Error('no answer: ' + JSON.stringify(buf))), 3000);
  });
  assert.match(got, /^HTTP\/1\.1 101/);
  assert.deepEqual(seen, [{ upgrade: '/ws' }]);
});

test('games: a tile picture and a name in every language for each, the hub\'s worker keeps out of their paths', () => {
  assert.ok(GAMES.length >= 1 && new Set(GAMES).size === GAMES.length);
  const own = fs.readdirSync(new URL('public/', ROOT));
  for (const id of GAMES) {
    assert.match(id, /^[a-z0-9-]+$/);
    assert.ok(fs.existsSync(new URL(`public/games/${id}.png`, ROOT)), `public/games/${id}.png`);
    assert.ok(!own.includes(id), `public/${id} would hide the game`);
    for (const [code, d] of Object.entries(GAME_LANGS)) assert.ok(d[`game.${id}`], `${code}: game.${id}`);
  }
  const pics = fs.readdirSync(new URL('public/games/', ROOT)).map((f) => f.replace(/\.png$/, ''));
  assert.deepEqual(pics.sort(), [...GAMES].sort(), 'public/games/ has a picture of a game that is not in games.js');
  const sw = fs.readFileSync(new URL('public/sw.js', ROOT), 'utf8');
  assert.ok(sw.indexOf('stopImmediatePropagation') < sw.indexOf('importScripts'), 'the guard comes before the kit\'s fetch handler');
});
