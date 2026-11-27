// The hub's web server: its own page (the static files of public/ and /healthz, server/kit-server.js from game-kit)
// and every game under its path. /<id>/… goes to the game's own server as /… (the game does not know it is inside
// the hub: its files are all relative), WebSockets too (snake's rooms). The games are named in HUB_GAMES:
//   HUB_GAMES="snake=http://snake-game.snake-game.svc:8080 roll=http://roll-game.roll-game.svc:8080"
// Only those ids are passed on; anything else is the hub's.
import http from 'node:http';
import net from 'node:net';
import { pipeline } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { createServer as kitServer, log } from './kit-server.js';

export function parseGames(spec = '') {
  const games = new Map();
  for (const item of spec.split(/[\s,]+/).filter(Boolean)) {
    const m = /^([a-z0-9-]+)=(http:\/\/[^/\s]+)\/?$/.exec(item);
    if (!m) throw new Error(`HUB_GAMES: "${item}" is not id=http://host:port`);
    const u = new URL(m[2]);
    games.set(m[1], { host: u.hostname, port: Number(u.port) || 80 });
  }
  return games;
}

// /snake/a/b?x → { id: 'snake', rest: '/a/b?x' }; /snake → { id: 'snake', rest: null } (it needs the slash)
function route(games, rawUrl) {
  const m = /^\/([a-z0-9-]+)(\/[^?#]*)?(\?[^#]*)?$/.exec(rawUrl || '');
  if (!m || !games.has(m[1])) return null;
  return { id: m[1], rest: m[2] ? m[2] + (m[3] || '') : null, query: m[3] || '' };
}

const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'te', 'trailer', 'upgrade', 'proxy-authorization']);
function forwardHeaders(req, up) {
  const h = {};
  for (const [k, v] of Object.entries(req.headers)) if (!HOP.has(k)) h[k] = v;
  h.host = `${up.host}:${up.port}`;
  // the front proxy (Caddy) has put the player's address last; the hub adds nothing, so the game still finds it there
  h['x-forwarded-for'] = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
  h['x-forwarded-host'] = req.headers.host || '';
  return h;
}

// at most 60 trace lines a minute, whoever sends them
let navlogAt = 0, navlogN = 0;
function navlogOk() {
  const now = Date.now();
  if (now - navlogAt > 60e3) { navlogAt = now; navlogN = 0; }
  return ++navlogN <= 60;
}

export function createServer({ games = new Map(), ...opts } = {}) {
  const kit = kitServer(opts);
  const server = http.createServer((req, res) => {
    // What happened to the history in a game (public/hubnav.js there keeps a short trace, the hub's page posts it):
    // one line in the log, to read with `kubectl logs`. Nothing is stored. Small and seldom, or it is dropped.
    if (req.method === 'POST' && req.url === '/api/navlog') {
      let body = '', over = false;
      req.on('data', (c) => { if (body.length + c.length > 20000) { over = true; req.destroy(); } else body += c; });
      req.on('end', () => {
        if (!over && navlogOk()) log('navlog ' + body.replace(/[\r\n]+/g, ' '));
        res.writeHead(204); res.end();
      });
      return;
    }
    const r = route(games, req.url);
    if (!r) { kit.emit('request', req, res); return; }
    if (r.rest === null) { res.writeHead(301, { location: `/${r.id}/${r.query}` }); res.end(); return; }
    const up = games.get(r.id);
    const p = http.request({ host: up.host, port: up.port, method: req.method, path: r.rest, headers: forwardHeaders(req, up), timeout: 30e3 }, (pr) => {
      const h = {};
      for (const [k, v] of Object.entries(pr.headers)) if (!HOP.has(k)) h[k] = v;
      if (typeof h.location === 'string' && h.location.startsWith('/')) h.location = `/${r.id}${h.location}`;
      res.writeHead(pr.statusCode, h);
      pipeline(pr, res, () => {});   // a game that breaks off midway: the player's response is cut off too, not left open
    });
    p.on('timeout', () => p.destroy(new Error('timeout')));
    p.on('error', (e) => {
      log(`${r.id}: ${req.method} ${r.rest}: ${e.message}`);
      if (!res.headersSent) { res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }); res.end('the game is not answering'); } else res.destroy();
    });
    res.on('close', () => { if (!res.writableFinished) p.destroy(); });   // the player went away
    pipeline(req, p, () => {});
  });
  server.on('upgrade', (req, socket, head) => {
    const r = route(games, req.url);
    if (!r || r.rest === null) { socket.end('HTTP/1.1 404 Not Found\r\n\r\n'); return; }
    const up = games.get(r.id);
    const h = forwardHeaders(req, up);
    h.connection = 'Upgrade'; h.upgrade = req.headers.upgrade;
    const u = net.connect(up.port, up.host, () => {
      u.setTimeout(0);
      u.write(`${req.method} ${r.rest} HTTP/1.1\r\n` + Object.entries(h).map(([k, v]) => `${k}: ${v}`).join('\r\n') + '\r\n\r\n');
      if (head && head.length) u.write(head);
      u.pipe(socket); socket.pipe(u);
    });
    const close = () => { u.destroy(); socket.destroy(); };
    u.setTimeout(10e3, () => { log(`${r.id}: upgrade ${r.rest}: no connection in 10 s`); socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); u.destroy(); });
    u.on('error', (e) => { log(`${r.id}: upgrade ${r.rest}: ${e.message}`); close(); });
    socket.on('error', close);
    u.on('close', () => { if (!socket.writableEnded) socket.destroy(); }); socket.on('close', () => u.destroy());
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const games = parseGames(process.env.HUB_GAMES);
  const PORT = Number(process.env.PORT) || 8080;
  const server = createServer({ games });
  server.listen(PORT, () => log(`hub on :${PORT}, games: ${[...games.keys()].join(' ') || 'none'}`));
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { log(`${sig}, exit`); server.close(); process.exit(0); });
}
