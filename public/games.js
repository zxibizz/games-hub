// The games of the hub, in the order of the home screen. Each id is the game's path on the hub's address (/snake/),
// the name of its tile picture (games/<id>.png, the game's icon-512 made smaller), the key of its upstream on the
// server (HUB_GAMES) and of its name in the hub's words (game.<id> in public/lang/, the game's own name from its
// manifest in that language).
// Lavka is hidden until it is ready (the owner, 2026-11-27): it is still behind /lavka/ (HUB_GAMES) and keeps its words
// (game.lavka); to bring it back, put 'lavka' here and its picture into games/ (its icon-512 made 256 px).
export const GAMES = ['snake', 'roll', 'fruit', 'pipes', 'hop', 'blocks', 'buttons', 'pile', 'snip', 'warp', 'kingdoms', 'bounce', 'sort', 'slide', 'sling', 'stack', 'bubbles', 'slice', 'paint', 'tiles', 'pairs', 'parking'];
