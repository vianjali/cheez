import {
  applyMove,
  inCheck,
  legalMoves,
  PIECE_VALUES,
  type GameState,
  type Move,
  type PieceType,
} from "../../server/src/chess";

// Small alpha-beta engine for the "Play vs Computer" mode.
const PST: Record<PieceType, number[]> = {
  p: [
    0, 0, 0, 0, 0, 0, 0, 0,
    5, 10, 10, -20, -20, 10, 10, 5,
    5, -5, -10, 0, 0, -10, -5, 5,
    0, 0, 0, 20, 20, 0, 0, 0,
    5, 5, 10, 25, 25, 10, 5, 5,
    10, 10, 20, 30, 30, 20, 10, 10,
    50, 50, 50, 50, 50, 50, 50, 50,
    0, 0, 0, 0, 0, 0, 0, 0,
  ],
  n: [
    -50, -40, -30, -30, -30, -30, -40, -50,
    -40, -20, 0, 5, 5, 0, -20, -40,
    -30, 5, 10, 15, 15, 10, 5, -30,
    -30, 0, 15, 20, 20, 15, 0, -30,
    -30, 5, 15, 20, 20, 15, 5, -30,
    -30, 0, 10, 15, 15, 10, 0, -30,
    -40, -20, 0, 0, 0, 0, -20, -40,
    -50, -40, -30, -30, -30, -30, -40, -50,
  ],
  b: [
    -20, -10, -10, -10, -10, -10, -10, -20,
    -10, 5, 0, 0, 0, 0, 5, -10,
    -10, 10, 10, 10, 10, 10, 10, -10,
    -10, 0, 10, 10, 10, 10, 0, -10,
    -10, 5, 5, 10, 10, 5, 5, -10,
    -10, 0, 5, 10, 10, 5, 0, -10,
    -10, 0, 0, 0, 0, 0, 0, -10,
    -20, -10, -10, -10, -10, -10, -10, -20,
  ],
  r: [
    0, 0, 5, 10, 10, 5, 0, 0,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    5, 10, 10, 10, 10, 10, 10, 5,
    0, 0, 5, 10, 10, 5, 0, 0,
  ],
  q: [
    -20, -10, -10, -5, -5, -10, -10, -20,
    -10, 0, 6, 0, 0, 6, 0, -10,
    -10, 5, 5, 5, 5, 5, 5, -10,
    0, 0, 5, 5, 5, 5, 0, -5,
    -5, 0, 5, 5, 5, 5, 0, -5,
    -10, 0, 5, 5, 5, 5, 0, -10,
    -10, 0, 0, 0, 0, 0, 0, -10,
    -20, -10, -10, -5, -5, -10, -10, -20,
  ],
  k: [
    20, 30, 10, 0, 0, 10, 30, 20,
    20, 20, 0, 0, 0, 0, 20, 20,
    -10, -20, -20, -20, -20, -20, -20, -10,
    -20, -30, -30, -40, -40, -30, -30, -20,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
  ],
};

function evaluate(s: GameState): number {
  let score = 0;
  for (let sq = 0; sq < 64; sq++) {
    const p = s.board[sq];
    if (!p) continue;
    const pstSq = p.c === "w" ? sq : (7 - Math.floor(sq / 8)) * 8 + (sq % 8);
    const value = PIECE_VALUES[p.t] + (PST[p.t][pstSq] ?? 0);
    score += p.c === "w" ? value : -value;
  }
  return s.turn === "w" ? score : -score;
}

function search(s: GameState, depth: number, alpha: number, beta: number): number {
  if (depth === 0) return evaluate(s);
  const legal = legalMoves(s);
  if (legal.length === 0) {
    return inCheck(s, s.turn) ? -100000 - depth : 0;
  }
  if (s.halfmove >= 100) return 0;
  const moves = legal.sort(
    (a, b) =>
      (b.capture ? PIECE_VALUES[s.board[b.to]?.t ?? "p"] : 0) -
      (a.capture ? PIECE_VALUES[s.board[a.to]?.t ?? "p"] : 0),
  );
  let best = -Infinity;
  for (const move of moves) {
    const { state } = applyMove(s, move);
    const score = -search(state, depth - 1, -beta, -alpha);
    if (score > best) best = score;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

export type Difficulty = "easy" | "medium" | "hard";

export function bestMove(s: GameState, difficulty: Difficulty): Move | null {
  const moves = legalMoves(s);
  if (moves.length === 0) return null;
  if (difficulty === "easy" && Math.random() < 0.45) {
    return moves[Math.floor(Math.random() * moves.length)] ?? null;
  }
  const depth = difficulty === "easy" ? 1 : difficulty === "medium" ? 2 : 3;
  let bestScore = -Infinity;
  let best: Move[] = [];
  for (const move of moves) {
    const { state } = applyMove(s, move);
    const score = -search(state, depth - 1, -Infinity, Infinity);
    if (score > bestScore + 1) {
      bestScore = score;
      best = [move];
    } else if (Math.abs(score - bestScore) <= 1) {
      best.push(move);
    }
  }
  return best[Math.floor(Math.random() * best.length)] ?? null;
}
