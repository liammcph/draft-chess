# Draft Chess: rules as implemented (rules version 0.1.0)

Everything tunable lives in [`shared/config.js`](../shared/config.js). The same file drives the server's validation and the browser's move highlighting.

## Board and setup

- The board is **8 files wide (a–h) and 10 ranks long (1–10)**.
- White pawns start on rank 3 and Black pawns on rank 8.
- Kings start on **e2 and e9**, directly behind the e-pawn (so they aren't tucked away on the back rank).
- The rest of ranks 1–2 (White) and 9–10 (Black) start empty: that's where your army goes (15 squares each).
- Everything else is bought in the draft. Pawns and the King are free; you always get 8 pawns and can't buy more.
- No castling. Pawns move one square forward, or two on their first move. En passant works as in normal chess. Pawns promote on the far rank (10 for White, 1 for Black) to any purchasable piece except the Domino.
- Otherwise it's standard chess: check, checkmate and stalemate. Draws are automatic on threefold repetition, 50 moves each with no capture or pawn move, or insufficient material (bare kings, a single Bishop/Knight/Hunter, or only Medusas left). Players can also agree a draw.

## The draft (Draft mode)

- Each player has **100 points**.
- A **coin flip** decides who buys first, recorded per game. It is independent of who plays White.
- Players **alternate**, buying one piece per turn and placing it on any empty square of their own two back ranks. Both players see every placement.
- On your turn you may press **Done buying** instead. A player is finished automatically when they can't afford, or have no room for, any piece. The other player keeps buying alone until they are done too.
- When both are done, White moves first.

**Preset mode:** each player brings an army built in the Army builder (same 100-point limit and back-two-ranks rule). Armies stay hidden until both players are ready, then are revealed together.

## Costs

| Piece | Cost | Piece | Cost |
|---|---|---|---|
| Queen | 23 | Bomber | 7 |
| Rook | 16 | Centurion | 11 |
| Bishop | 8 | Discus | 10 |
| Knight | 7 | Medusa | 22 |
| | | Skirmisher | 3 |
| | | Warden | 10 |
| | | Hunter | 5 |
| | | Domino | 9 |

The variant names are placeholders. Change them in `PIECE_META` in `shared/config.js`.

## The eight new pieces

1. **Bomber (7).** Moves like a rook, 1–3 squares. When it captures, it explodes: the Bomber, the captured piece, **and whatever stands on the next square beyond the target in the direction of travel** are all removed. That includes your own piece on that square. A king that could be blown up (as the target or as the square behind it) is in check. You may not make a capture that would blow up your own king. Thrown discus disks are not destroyed by the blast.
2. **Centurion (11).** Moves and captures like a king. If it **starts its move** on one of the four centre squares (d5, e5, d6, e6), it moves and captures like a queen.
3. **Discus (10).** Steps one square in any direction but can't capture by moving. While holding its disk it may instead **throw** it exactly two squares in any of the 8 directions, flying over the first square (whatever is there). If an enemy piece is on the landing square, it is captured. Throwing onto an empty square is also allowed. The thrower doesn't move. The disk stays on the landing square, and the Discus must **step onto that square to pick it up** before throwing again. Each Discus can only pick up its own disk. Any piece may stand on a disk, which blocks the pick-up. Disks never block movement. If the Discus is captured, its disk disappears. A Discus holding its disk exactly two squares from a king (straight or diagonal) gives check.
4. **Medusa (22).** Moves like a queen but **never captures**. Every enemy piece (not kings) on the 8 squares around it is **frozen** for as long as it stays there: it can't move, capture or throw, **and it doesn't give check**. So freezing the checking piece is a legal way out of check. Two enemy Medusas next to each other freeze each other.
5. **Skirmisher (3).** Moves one square forward or one square backward (never capturing). Captures one square diagonally forward. Always exactly one square: no double step, no en passant and no promotion. Its moves don't reset the 50-move counter (captures do).
6. **Warden (10).** King moves, plus two squares straight up, down, left or right. The middle square must be empty.
7. **Hunter (5).** Moves and captures diagonally up to **2 squares, +1 for each capture it makes**, with no maximum. The board shows its current range.
8. **Domino (9).** Covers two adjacent squares and moves by **tipping over**: one half swings around the other.
   - **Half turn:** it rolls one square along its length. From c4–d4, c4 swings over d4 and lands on e4, so the piece becomes d4–e4. The swing passes over one side: **c5, d5 and e5 must be empty, or c3, d3 and e3** (either side is fine).
   - **Quarter turn:** it turns 90°. From c4–d4, c4 can swing up to d5 (piece becomes d4–d5); the corner square c5 must be empty.
   - From any position it has up to 6 options (each half can swing in 3 ways). It captures an enemy on its landing square only.
   - Capturing **either half** removes the whole Domino.
   - In the draft it is placed horizontally or vertically on two adjacent back-rank squares. It can't be promoted to.

## Abandonment and inactivity

There is **no chess clock**. Instead:

| Situation | What happens |
|---|---|
| A player's last browser tab disconnects | Their seat is held. Reconnecting (refresh, new tab, network back) restores the same seat, draft, board and turn. |
| Disconnected for **90 seconds** | The opponent sees a **Claim win** button. The result is recorded as a win for reason `opponent_disconnected`. |
| Player to act idle for **10 minutes** (even if connected) | The opponent may claim the win, reason `opponent_idle`. The idle player gets a warning at the halfway point. |
| **24 hours** with no action on an unfinished game | Closed automatically with status `abandoned`, reason `inactive`, **no winner**. |
| Invite link nobody joins within **24 hours** | Status `expired`. |

All of these games stay in the database. The admin dashboard leaves wins by abandonment out of balance stats by default, with a toggle to include them. The thresholds are in `TIMERS` in `shared/config.js`.

## Rule decisions

These points were open in the original brief. All were confirmed by the owner on 30 Nov 2026.

| # | Question | Decision | Status | Where to change it |
|---|---|---|---|---|
| 1 | Which square does the king start on? | **e2 / e9**, directly behind the e-pawn, so the king isn't tucked away early | Confirmed | `RULES.kingSquare` |
| 2 | Who drafts first? | **Coin flip** per game (recorded), independent of colour | Confirmed | `RULES.firstDrafter` (`'random'`, `'white'`, `'black'`) |
| 3 | Is the draft open or hidden? | **Open**: placements are visible as they happen. Preset armies stay hidden until both are ready | Confirmed | design change |
| 4 | Bomber blast: what is "the one directly behind"? | The square **beyond the target in the direction the Bomber travelled**. It hits **friendly** pieces too | Confirmed | `RULES.bomberFriendlyFire` |
| 5 | Discus: can it throw at an empty square? | **Yes** (this also works as a "pass" move) | Confirmed | `RULES.discusThrowAtEmpty` |
| 6 | Discus: how does it pick the disk up? | By **stepping onto** the disk's square (automatic) | Confirmed | design change |
| 7 | Medusa: do frozen pieces still give check? | **No**: frozen pieces can't attack, so freezing ends a check | Confirmed | `RULES.frozenPiecesGiveCheck` |
| 8 | Skirmisher: does it get the pawn's 2-square first move? | **No**: it always moves exactly 1 square | Confirmed | `RULES.skirmisherDoubleStep` |
| 9 | Hunter: how much does range grow? | **+1 per capture, no cap** | Confirmed | `RULES.hunterRangePerCapture` |
| 10 | Domino: how exactly does it move? | Half turns **and quarter turns**; swept squares must be empty, as described above | Confirmed | `RULES.dominoQuarterTurns`; sweep rule in `genDomino` in `shared/engine.js` |
| 11 | "Promote to anything": including variants? | Any purchasable piece **except the Domino** (it needs two squares). Promotion is free | Confirmed | `RULES.promotionExcludes` |
| 12 | Preset mode budget | Same **100-point** limit as the draft | Confirmed | `RULES.budget` |
| 13 | Time control | **None**; the abandonment rules above apply instead | Confirmed | `TIMERS` |
| 14 | Pass & play (local) games | **Not recorded**, since one person plays both sides | Confirmed | `public/js/screens/local.js` |
| 15 | Piece names | Bomber, Centurion, Discus, Skirmisher, Warden, Hunter, Domino are working names | Confirmed | `PIECE_META` in `shared/config.js` |
