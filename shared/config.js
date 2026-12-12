// ---------------------------------------------------------------------------
// Rules configuration — the single place to tune the game.
//
// Loaded by BOTH the server (authoritative validation) and the browser
// (legal-move highlighting), so a change here applies everywhere on deploy.
//
// When you change anything in RULES, bump RULES_VERSION. Every game stores
// the version AND a hash of the RULES object, so balance data from different
// rule sets can always be told apart (even if you forget to bump the version).
// ---------------------------------------------------------------------------

export const GAME_TITLE = 'Draft Chess';
export const RULES_VERSION = '0.2.0';

export const BOARD_FILES = 8;   // a–h  (board is 8 wide)
export const BOARD_RANKS = 10;  // 1–10 (board is 10 long)

export const RULES = {
  budget: 100,
  // Kings start on the e-file directly behind the pawns (e2 / e9), not tucked into the back rank.
  kingSquare: { w: 'e2', b: 'e9' },
  pawnRank: { w: 3, b: 8 },
  // Pieces are bought into these ranks (the two empty rows behind the pawns).
  deployRanks: { w: [1, 2], b: [9, 10] },
  centerSquares: ['d5', 'e5', 'd6', 'e6'],
  costs: {
    queen: 23,
    rook: 16,
    bishop: 8,
    knight: 7,
    bomber: 7,
    centurion: 11,
    discus: 10,
    medusa: 23,
    skirmisher: 3,
    warden: 10,
    hunter: 5,
  },
  // First drafter: 'random' (coin flip, recorded per game), 'white' or 'black'.
  firstDrafter: 'random',
  bomberRange: 3,
  bomberFriendlyFire: true,       // blast also destroys your own piece behind the target
  discusThrowDistance: 2,
  discusThrowAtEmpty: true,       // may throw onto an empty square (no capture)
  hunterBaseRange: 2,
  hunterRangePerCapture: 1,
  skirmisherDoubleStep: false,
  frozenPiecesGiveCheck: false,   // a piece frozen by Medusa cannot attack, so it cannot give check
  promotionExcludes: [],          // buyable types a pawn may NOT promote to
  fiftyMoveRulePlies: 100,        // automatic draw after 50 moves each with no capture or pawn move
  repetitionLimit: 3,             // automatic draw on threefold repetition
};

// Abandonment / inactivity policy (not part of the rules hash).
export const TIMERS = {
  disconnectClaimSeconds: 90,   // opponent may claim the win after you've been disconnected this long
  idleClaimSeconds: 600,        // ...or after it has been your turn this long with no action
  staleGameHours: 24,           // games with no action for this long are closed as "abandoned"
  inviteExpiryHours: 24,        // unanswered invites expire
};

export const STANDARD_TYPES = ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn'];
export const VARIANT_TYPES = ['bomber', 'centurion', 'discus', 'medusa', 'skirmisher', 'warden', 'hunter'];
export const BUYABLE_TYPES = ['queen', 'rook', 'bishop', 'knight', ...VARIANT_TYPES];
export const PROMOTION_TYPES = BUYABLE_TYPES.filter((t) => !RULES.promotionExcludes.includes(t));

// Display names + one-letter codes used in move notation.
// Letters must be unique: the repetition check builds position keys from them.
// Some ids are old working names kept so stored games and saved armies still
// load: centurion = Werewolf, skirmisher = Goblin, hunter = Vampire.
export const PIECE_META = {
  king: { name: 'King', letter: 'K' },
  queen: { name: 'Queen', letter: 'Q' },
  rook: { name: 'Rook', letter: 'R' },
  bishop: { name: 'Bishop', letter: 'B' },
  knight: { name: 'Knight', letter: 'N' },
  pawn: { name: 'Pawn', letter: 'P' },
  bomber: { name: 'Bomber', letter: 'X' },
  centurion: { name: 'Werewolf', letter: 'L' },
  discus: { name: 'Discus', letter: 'D' },
  medusa: { name: 'Medusa', letter: 'M' },
  skirmisher: { name: 'Goblin', letter: 'G' },
  warden: { name: 'Warden', letter: 'W' },
  hunter: { name: 'Vampire', letter: 'V' },
};

export function pieceCost(type) {
  return RULES.costs[type] ?? 0;
}

// Small stable string hash (FNV-1a, 32-bit) — used for the rules hash and
// repetition detection. Not cryptographic.
export function hashString(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function stableStringify(v) {
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
  }
  return JSON.stringify(v);
}

export const RULES_HASH = hashString(stableStringify({ RULES, BOARD_FILES, BOARD_RANKS }));
