# Games (games-hub)

All the family's games on one address, `https://games.bubas.cc`: a tile for each game, and every game kept on
the device for playing offline. No ads. Installed on a phone, it is one icon for all of them.

## How it works

- **One address.** Each game lives under its own path: `/snake/`, `/roll/`, `/lavka/`, `/fruit/`, `/pipes/`, `/hop/`, `/blocks/`, `/buttons/`, `/pile/`, `/snip/`, `/warp/`, `/kingdoms/`, `/bounce/`, `/sort/`, `/slide/`, `/sling/`. The
  hub's server passes `/<id>/…` to the game's own server as `/…` (WebSockets too: snake's rooms) — the games are not
  copied here and are released on their own, as before. Their files are all relative, so a game does not know it is
  inside the hub; on its own subdomain it works as it always did. Lavka (not ready), Fruit
  Defense, Warp and Two Kingdoms are hidden: no tile, not kept offline, but still behind their paths.
- **Offline.** A service worker and the data on the device belong to an address, so only on one address can the hub
  keep every game: on its first visit it registers each game's own worker (`<id>/sw.js`, scope `<id>/`), which
  downloads that game's files exactly as a visit to the game would. Each time the hub is opened it asks every game's
  worker for a new version, so updates come down while the hub is open; the game shows its own update button. The
  hub's own worker (`public/sw.js`) keeps only the hub's files and lets everything else pass.
- **Back to the hub.** Each game shows a button (a link to `../`) when its page is not at the root of the address.
- **Saves** stay in each game's own keys (`zmeigrad*`, `roll.*`, `lavka-*`, `fruit.*`, `pipes.*`, `hop.*`, `blocks.*`, `buttons.*`, `pile.*`, `snip.*`, `warp.*`, `kingdoms.*`, `bounce.*`, `sort.*`, `slide.*`, `sling.*`): no clash on one
  address. Saves made on a game's subdomain stay there — the hub starts each game afresh.
- Music is cached by each game when a track is first played, as before: offline before that, a game plays silent.

## Layout

- `public/` — the hub's page, served as it is (no build step):
  - `games.js` — the games in the order of the tiles; `games/<id>.png` — their tile pictures (each game's
    `icon-512`, made 256 px); `game.<id>` in `lang/<code>.js` — their names, from each game's manifest;
  - `client.js` — the home screen (the game played last is the big card on top, `hub.last`; the others are tiles)
    and keeping the games on the device; `font/` — Nunito 800 (see `CREDITS.md`); `lang.js` and `lang/<code>.js` — 13 languages;
  - `version.js`, `sw.js` — the version and the offline cache (`tools/release.mjs` writes both);
  - `kit/` — the shell from [game-kit](https://github.com/zxibizz/game-kit). **Not edited here**: change it in
    game-kit and run `tools/kit-sync.mjs`.
- `art/icon.svg` — the hub's icon (four tiles; the picture inside the middle 80 % for maskable icons); the files in
  `public/icons/` are rendered from it (512, 192, 180, 64 px).
- `server/server.js` — Node 22 without dependencies: the page (`kit-server.js`) and the proxy to the games, named in
  `HUB_GAMES="snake=http://snake-game.snake-game.svc:8080 roll=http://…"`; nothing else is passed on.
- `test/` — `node --test test/*.test.js`; `kit.test.js` comes from game-kit, `hub.test.js` checks the proxy and the
  list of games.

## A new game

1. The game: every file relative (no `/` at the start of a path, WebSockets next to the page), and the button back
   to the hub — see any of the games (`btnHub`).
2. Here: its id in `public/games.js`, `public/games/<id>.png`, `game.<id>` in every `public/lang/<code>.js`, then
   `node tools/release.mjs --assets` and a new version.
3. In the cluster (`my-homelab`, `k8s/apps/games-hub/`): the game in `HUB_GAMES`, and the network policies — the hub
   may reach the game, the game lets the hub in.

## Develop

```sh
HUB_GAMES="snake=http://127.0.0.1:8081" npm start   # http://localhost:8080, a game's server on 8081
node --test test/*.test.js
node tools/release.mjs --assets   # after adding or removing a file in public/
```

## Release

Every change in `public/` needs a new version, or devices stay on the old one:

```sh
node tools/release.mjs X.Y.Z   # version.js, sw.js, package.json and the offline file list
git commit -am "release: X.Y.Z" && git tag vX.Y.Z && git push origin main vX.Y.Z
```

The tag builds `ghcr.io/zxibizz/games-hub:X.Y.Z` (GitHub Actions, after the tests).

## game-kit

`kit.lock.json` records the version of game-kit and the hashes of its files. To move to another version:

```sh
node tools/kit-sync.mjs ../game-kit --ref vX.Y.Z
node --test test/*.test.js && node tools/release.mjs <next version>
```
