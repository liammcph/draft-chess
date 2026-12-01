// All SQL lives here. Every game action is written in the same transaction
// as the game snapshot, so the stored log and the stored state never diverge.
import { RULES, RULES_VERSION, RULES_HASH, BOARD_FILES, BOARD_RANKS } from '../shared/config.js';

const j = (v) => (v === undefined ? null : JSON.stringify(v));
const ts = (ms) => (ms ? new Date(ms).toISOString() : null);
const resultText = (r) => (!r ? null : r.winner === 'w' ? 'white' : r.winner === 'b' ? 'black' : 'draw');

export function createStore(db) {
  function gameParams(room) {
    return [
      room.id, room.status, room.state.phase,
      room.seats.w?.guestId ?? null, room.seats.b?.guestId ?? null,
      room.seats.w?.name ?? null, room.seats.b?.name ?? null,
      room.state.draft?.first ?? null,
      resultText(room.result), room.result?.reason ?? null,
      j(room.state.startLayout ?? null), j(room.doc()), room.seq, room.state.ply ?? 0,
      ts(room.seatedAt), ts(room.playStartedAt), ts(room.endedAt), ts(room.lastActionAt),
    ];
  }

  const UPDATE_GAME = `UPDATE games SET status=$2, phase=$3, white_guest_id=$4, black_guest_id=$5,
      white_name=$6, black_name=$7, first_drafter=$8, result=$9, result_reason=$10,
      start_layout=$11::jsonb, doc=$12::jsonb, seq=$13, ply=$14, seated_at=$15, play_started_at=$16,
      ended_at=$17, last_action_at=$18, updated_at=now() WHERE id=$1`;

  async function insertActions(q, room, rows) {
    for (const r of rows) {
      await q.query(
        `INSERT INTO game_actions (game_id, seq, action_id, guest_id, color, phase, type, ply, piece, cost,
           from_sq, to_sq, squares, promotion, captured, notation, data, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,$18)`,
        [
          room.id, r.seq, r.actionId, r.guestId ?? null, r.color ?? null, r.phase ?? null, r.type,
          r.ply ?? null, r.piece ?? null, r.cost ?? null, r.from ?? null, r.to ?? null,
          r.squares ?? null, r.promo ?? null, r.captured ?? null, r.notation ?? null,
          j(r.data ?? null), r.at,
        ],
      );
    }
  }

  return {
    db,

    async createGuest({ id, tokenHash, name, userAgent }) {
      await db.query(
        `INSERT INTO guests (id, token_hash, name, user_agent) VALUES ($1,$2,$3,$4)`,
        [id, tokenHash, name, userAgent ?? null],
      );
    },
    async getGuest(id) {
      const { rows } = await db.query(`SELECT * FROM guests WHERE id=$1`, [id]);
      return rows[0] ?? null;
    },
    async touchGuest(id, name) {
      if (name) await db.query(`UPDATE guests SET last_seen_at=now(), name=$2 WHERE id=$1`, [id, name]);
      else await db.query(`UPDATE guests SET last_seen_at=now() WHERE id=$1`, [id]);
    },

    /** Insert a new game with its first log rows (optionally saving another game in the same transaction). */
    async insertGame(room, rows, alsoSave = null) {
      await db.tx(async (q) => {
        await q.query(
          `INSERT INTO games (id, rules_version, rules_hash, rules_config, mode, source, status, phase,
             creator_guest_id, rematch_of, initial_layout, doc, created_at, last_action_at)
           VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13,$13)`,
          [
            room.id, RULES_VERSION, RULES_HASH, j({ RULES, BOARD_FILES, BOARD_RANKS }), room.mode, room.source,
            room.status, room.state.phase, room.creatorId ?? null, room.rematchOf ?? null,
            j(room.initialLayout), j(room.doc()), ts(room.createdAt),
          ],
        );
        await q.query(UPDATE_GAME, gameParams(room));
        await insertActions(q, room, rows);
        if (alsoSave) await q.query(UPDATE_GAME, gameParams(alsoSave));
      });
    },

    /** Persist new log rows + the updated snapshot atomically. */
    async saveGame(room, rows) {
      await db.tx(async (q) => {
        await insertActions(q, room, rows);
        await q.query(UPDATE_GAME, gameParams(room));
      });
    },

    async loadGame(id) {
      const { rows } = await db.query(`SELECT * FROM games WHERE id=$1`, [id]);
      if (!rows[0]) return null;
      const acts = await db.query(`SELECT * FROM game_actions WHERE game_id=$1 ORDER BY seq`, [id]);
      return { game: rows[0], actions: acts.rows };
    },

    async gamesForGuest(guestId, limit = 12) {
      const { rows } = await db.query(
        `SELECT id, mode, status, phase, result, result_reason, white_guest_id, black_guest_id,
                white_name, black_name, ply, created_at, updated_at
           FROM games WHERE white_guest_id=$1 OR black_guest_id=$1
           ORDER BY updated_at DESC LIMIT $2`,
        [guestId, limit],
      );
      return rows;
    },

    /** Ids of unfinished games nobody has touched for a long time. */
    async staleGameIds(staleHours, inviteHours) {
      const { rows } = await db.query(
        `SELECT id FROM games
          WHERE (status = 'active' AND last_action_at < now() - make_interval(hours => $1::int))
             OR (status = 'waiting' AND created_at < now() - make_interval(hours => $2::int))
          ORDER BY last_action_at LIMIT 200`,
        [staleHours, inviteHours],
      );
      return rows.map((r) => r.id);
    },

    async insertPresence(gameId, guestId, color, event) {
      await db.query(
        `INSERT INTO presence_events (game_id, guest_id, color, event) VALUES ($1,$2,$3,$4)`,
        [gameId, guestId, color, event],
      );
    },

    async upsertFeedback({ gameId, guestId, rating, comment }) {
      await db.query(
        `INSERT INTO feedback (game_id, guest_id, rating, comment, rules_version) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (game_id, guest_id) DO UPDATE SET rating=EXCLUDED.rating, comment=EXCLUDED.comment, created_at=now()`,
        [gameId, guestId, rating, comment, RULES_VERSION],
      );
    },

    // ----------------------------------------------------------- export ---
    async exportGames(filter = {}) {
      const { where, params } = gameFilter(filter);
      const { rows } = await db.query(`SELECT * FROM games ${where} ORDER BY created_at`, params);
      return rows;
    },
    async exportActions(filter = {}) {
      const { where, params } = gameFilter(filter, 'g.');
      const { rows } = await db.query(
        `SELECT a.*, g.rules_version, g.mode FROM game_actions a JOIN games g ON g.id = a.game_id
           ${where} ORDER BY g.created_at, a.game_id, a.seq`,
        params,
      );
      return rows;
    },
    async exportFeedback(filter = {}) {
      const { where, params } = gameFilter(filter, 'g.');
      const { rows } = await db.query(
        `SELECT f.*, g.mode FROM feedback f LEFT JOIN games g ON g.id = f.game_id ${where} ORDER BY f.created_at`,
        params,
      );
      return rows;
    },
    async exportPresence(filter = {}) {
      const { where, params } = gameFilter(filter, 'g.');
      const { rows } = await db.query(
        `SELECT p.* FROM presence_events p JOIN games g ON g.id = p.game_id ${where} ORDER BY p.id`,
        params,
      );
      return rows;
    },
    async rulesVersions() {
      const { rows } = await db.query(
        `SELECT rules_version, rules_hash, COUNT(*)::int AS games, MIN(created_at) AS first_game, MAX(created_at) AS last_game
           FROM games GROUP BY rules_version, rules_hash ORDER BY MIN(created_at)`,
      );
      return rows;
    },
  };
}

function gameFilter(filter, prefix = '') {
  const conds = [];
  const params = [];
  if (filter.rules) {
    params.push(filter.rules);
    conds.push(`${prefix}rules_version = $${params.length}`);
  }
  if (filter.hash) {
    params.push(filter.hash);
    conds.push(`${prefix}rules_hash = $${params.length}`);
  }
  if (filter.mode) {
    params.push(filter.mode);
    conds.push(`${prefix}mode = $${params.length}`);
  }
  if (filter.since) {
    params.push(filter.since);
    conds.push(`${prefix}created_at >= $${params.length}`);
  }
  if (filter.until) {
    params.push(filter.until);
    conds.push(`${prefix}created_at < $${params.length}`);
  }
  return { where: conds.length ? 'WHERE ' + conds.join(' AND ') : '', params };
}
