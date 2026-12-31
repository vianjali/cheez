// Pure chess engine shared by server (authoritative validation) and client
// (legal-move hints + computer opponent). Square index: rank * 8 + file,
// rank 0 = rank 1 (White home), file 0 = a-file.

export type Color = "w" | "b";
export type PieceType = "p" | "n" | "b" | "r" | "q" | "k";
export interface Piece {
  t: PieceType;
  c: Color;
}
export interface Castling {
  wK: boolean;
  wQ: boolean;
  bK: boolean;
  bQ: boolean;
}
export interface GameState {
  board: (Piece | null)[];
  turn: Color;
  castling: Castling;
  ep: number | null; // en-passant target square
  halfmove: number;
  fullmove: number;
}
export interface Move {
  from: number;
  to: number;
  promotion?: PieceType;
  capture?: boolean;
  castle?: "K" | "Q";
  epCapture?: boolean;
  double?: boolean;
}

export const other = (c: Color): Color => (c === "w" ? "b" : "w");
export const fileOf = (sq: number) => sq % 8;
export const rankOf = (sq: number) => Math.floor(sq / 8);
export const sqName = (sq: number) => "abcdefgh"[fileOf(sq)] + String(rankOf(sq) + 1);
const onBoard = (f: number, r: number) => f >= 0 && f < 8 && r >= 0 && r < 8;
const idx = (f: number, r: number) => r * 8 + f;

export function initialState(): GameState {
  const board: (Piece | null)[] = Array.from({ length: 64 }, () => null);
  const back: PieceType[] = ["r", "n", "b", "q", "k", "b", "n", "r"];
  for (let f = 0; f < 8; f++) {
    board[idx(f, 0)] = { t: back[f] as PieceType, c: "w" };
    board[idx(f, 1)] = { t: "p", c: "w" };
    board[idx(f, 6)] = { t: "p", c: "b" };
    board[idx(f, 7)] = { t: back[f] as PieceType, c: "b" };
  }
  return {
    board,
    turn: "w",
    castling: { wK: true, wQ: true, bK: true, bQ: true },
    ep: null,
    halfmove: 0,
    fullmove: 1,
  };
}

export function cloneState(s: GameState): GameState {
  return {
    board: s.board.map((p) => (p ? { ...p } : null)),
    turn: s.turn,
    castling: { ...s.castling },
    ep: s.ep,
    halfmove: s.halfmove,
    fullmove: s.fullmove,
  };
}

export function kingSquare(board: (Piece | null)[], color: Color): number {
  for (let i = 0; i < 64; i++) {
    const p = board[i];
    if (p && p.t === "k" && p.c === color) return i;
  }
  return -1;
}

export function isAttacked(board: (Piece | null)[], sq: number, by: Color): boolean {
  const f = fileOf(sq);
  const r = rankOf(sq);
  // Pawns
  const pr = by === "w" ? r - 1 : r + 1;
  for (const df of [-1, 1]) {
    if (onBoard(f + df, pr)) {
      const p = board[idx(f + df, pr)];
      if (p && p.c === by && p.t === "p") return true;
    }
  }
  // Knights
  for (const [df, dr] of [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]] as const) {
    if (onBoard(f + df, r + dr)) {
      const p = board[idx(f + df, r + dr)];
      if (p && p.c === by && p.t === "n") return true;
    }
  }
  // King
  for (let df = -1; df <= 1; df++) {
    for (let dr = -1; dr <= 1; dr++) {
      if (!df && !dr) continue;
      if (onBoard(f + df, r + dr)) {
        const p = board[idx(f + df, r + dr)];
        if (p && p.c === by && p.t === "k") return true;
      }
    }
  }
  // Sliders
  const rays: [number, number, PieceType[]][] = [
    [1, 0, ["r", "q"]], [-1, 0, ["r", "q"]], [0, 1, ["r", "q"]], [0, -1, ["r", "q"]],
    [1, 1, ["b", "q"]], [1, -1, ["b", "q"]], [-1, 1, ["b", "q"]], [-1, -1, ["b", "q"]],
  ];
  for (const [df, dr, types] of rays) {
    let nf = f + df;
    let nr = r + dr;
    while (onBoard(nf, nr)) {
      const p = board[idx(nf, nr)];
      if (p) {
        if (p.c === by && types.includes(p.t)) return true;
        break;
      }
      nf += df;
      nr += dr;
    }
  }
  return false;
}

export const inCheck = (s: GameState, color: Color) =>
  isAttacked(s.board, kingSquare(s.board, color), other(color));

function pseudoMoves(s: GameState, color: Color): Move[] {
  const moves: Move[] = [];
  const board = s.board;
  for (let sq = 0; sq < 64; sq++) {
    const p = board[sq];
    if (!p || p.c !== color) continue;
    const f = fileOf(sq);
    const r = rankOf(sq);
    if (p.t === "p") {
      const dir = color === "w" ? 1 : -1;
      const startRank = color === "w" ? 1 : 6;
      const promoRank = color === "w" ? 7 : 0;
      const push = (to: number, extra: Partial<Move> = {}) => {
        if (rankOf(to) === promoRank) {
          for (const promotion of ["q", "r", "b", "n"] as PieceType[]) {
            moves.push({ from: sq, to, promotion, ...extra });
          }
        } else {
          moves.push({ from: sq, to, ...extra });
        }
      };
      if (onBoard(f, r + dir) && !board[idx(f, r + dir)]) {
        push(idx(f, r + dir));
        if (r === startRank && !board[idx(f, r + 2 * dir)]) {
          moves.push({ from: sq, to: idx(f, r + 2 * dir), double: true });
        }
      }
      for (const df of [-1, 1]) {
        const nf = f + df;
        const nr = r + dir;
        if (!onBoard(nf, nr)) continue;
        const to = idx(nf, nr);
        const target = board[to];
        if (target && target.c !== color) push(to, { capture: true });
        else if (!target && s.ep === to) moves.push({ from: sq, to, capture: true, epCapture: true });
      }
    } else if (p.t === "n" || p.t === "k") {
      const deltas =
        p.t === "n"
          ? ([[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]] as const)
          : ([[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const);
      for (const [df, dr] of deltas) {
        const nf = f + df;
        const nr = r + dr;
        if (!onBoard(nf, nr)) continue;
        const to = idx(nf, nr);
        const target = board[to];
        if (!target) moves.push({ from: sq, to });
        else if (target.c !== color) moves.push({ from: sq, to, capture: true });
      }
      if (p.t === "k") {
        const home = color === "w" ? 0 : 7;
        const enemy = other(color);
        const rights = color === "w" ? [s.castling.wK, s.castling.wQ] : [s.castling.bK, s.castling.bQ];
        if (sq === idx(4, home) && !isAttacked(board, sq, enemy)) {
          // Kingside
          if (
            rights[0] &&
            !board[idx(5, home)] && !board[idx(6, home)] &&
            board[idx(7, home)]?.t === "r" && board[idx(7, home)]?.c === color &&
            !isAttacked(board, idx(5, home), enemy) && !isAttacked(board, idx(6, home), enemy)
          ) {
            moves.push({ from: sq, to: idx(6, home), castle: "K" });
          }
          // Queenside
          if (
            rights[1] &&
            !board[idx(3, home)] && !board[idx(2, home)] && !board[idx(1, home)] &&
            board[idx(0, home)]?.t === "r" && board[idx(0, home)]?.c === color &&
            !isAttacked(board, idx(3, home), enemy) && !isAttacked(board, idx(2, home), enemy)
          ) {
            moves.push({ from: sq, to: idx(2, home), castle: "Q" });
          }
        }
      }
    } else {
      const dirs: [number, number][] =
        p.t === "b"
          ? [[1, 1], [1, -1], [-1, 1], [-1, -1]]
          : p.t === "r"
            ? [[1, 0], [-1, 0], [0, 1], [0, -1]]
            : [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
      for (const [df, dr] of dirs) {
        let nf = f + df;
        let nr = r + dr;
        while (onBoard(nf, nr)) {
          const to = idx(nf, nr);
          const target = board[to];
          if (!target) moves.push({ from: sq, to });
          else {
            if (target.c !== color) moves.push({ from: sq, to, capture: true });
            break;
          }
          nf += df;
          nr += dr;
        }
      }
    }
  }
  return moves;
}

/** Apply a move assumed pseudo-legal; returns the new state and captured piece. */
export function applyMove(s: GameState, m: Move): { state: GameState; captured: Piece | null } {
  const next = cloneState(s);
  const piece = next.board[m.from] as Piece;
  let captured: Piece | null = next.board[m.to] ?? null;
  if (m.epCapture) {
    const capSq = idx(fileOf(m.to), rankOf(m.from));
    captured = next.board[capSq] ?? null;
    next.board[capSq] = null;
  }
  next.board[m.to] = m.promotion ? { t: m.promotion, c: piece.c } : piece;
  next.board[m.from] = null;
  if (m.castle) {
    const home = piece.c === "w" ? 0 : 7;
    if (m.castle === "K") {
      next.board[idx(5, home)] = next.board[idx(7, home)] ?? null;
      next.board[idx(7, home)] = null;
    } else {
      next.board[idx(3, home)] = next.board[idx(0, home)] ?? null;
      next.board[idx(0, home)] = null;
    }
  }
  // Castling rights
  if (piece.t === "k") {
    if (piece.c === "w") { next.castling.wK = false; next.castling.wQ = false; }
    else { next.castling.bK = false; next.castling.bQ = false; }
  }
  const rookHomes: [number, keyof Castling][] = [
    [idx(0, 0), "wQ"], [idx(7, 0), "wK"], [idx(0, 7), "bQ"], [idx(7, 7), "bK"],
  ];
  for (const [sq, key] of rookHomes) {
    if (m.from === sq || m.to === sq) next.castling[key] = false;
  }
  next.ep = m.double ? idx(fileOf(m.from), (rankOf(m.from) + rankOf(m.to)) / 2) : null;
  next.halfmove = piece.t === "p" || captured ? 0 : s.halfmove + 1;
  if (s.turn === "b") next.fullmove = s.fullmove + 1;
  next.turn = other(s.turn);
  return { state: next, captured };
}

export function legalMoves(s: GameState, color: Color = s.turn): Move[] {
  return pseudoMoves(s, color).filter((m) => {
    const { state } = applyMove({ ...s, turn: color }, m);
    return !isAttacked(state.board, kingSquare(state.board, color), other(color));
  });
}

export function findLegalMove(
  s: GameState,
  from: number,
  to: number,
  promotion?: PieceType,
): Move | null {
  const candidates = legalMoves(s).filter((m) => m.from === from && m.to === to);
  if (candidates.length === 0) return null;
  if (candidates[0]?.promotion) {
    return candidates.find((m) => m.promotion === (promotion ?? "q")) ?? null;
  }
  return candidates[0] ?? null;
}

export type GameOutcome =
  | { kind: "playing"; check: boolean }
  | { kind: "checkmate"; winner: Color }
  | { kind: "stalemate" }
  | { kind: "draw"; reason: string };

export function outcome(s: GameState): GameOutcome {
  const moves = legalMoves(s);
  const check = inCheck(s, s.turn);
  if (moves.length === 0) {
    return check ? { kind: "checkmate", winner: other(s.turn) } : { kind: "stalemate" };
  }
  if (s.halfmove >= 100) return { kind: "draw", reason: "50-move rule" };
  const pieces = s.board.filter(Boolean) as Piece[];
  const nonKing = pieces.filter((p) => p.t !== "k");
  if (
    nonKing.length === 0 ||
    (nonKing.length === 1 && (nonKing[0]?.t === "b" || nonKing[0]?.t === "n"))
  ) {
    return { kind: "draw", reason: "Insufficient material to checkmate" };
  }
  return { kind: "playing", check };
}

const PIECE_LETTER: Record<PieceType, string> = { p: "", n: "N", b: "B", r: "R", q: "Q", k: "K" };

export function toSan(s: GameState, m: Move): string {
  let san: string;
  if (m.castle === "K") san = "O-O";
  else if (m.castle === "Q") san = "O-O-O";
  else {
    const piece = s.board[m.from] as Piece;
    if (piece.t === "p") {
      san = m.capture ? "abcdefgh"[fileOf(m.from)] + "x" + sqName(m.to) : sqName(m.to);
      if (m.promotion) san += "=" + PIECE_LETTER[m.promotion];
    } else {
      // Disambiguation
      const others = legalMoves(s).filter(
        (o) => o.to === m.to && o.from !== m.from && s.board[o.from]?.t === piece.t,
      );
      let dis = "";
      if (others.length > 0) {
        const sameFile = others.some((o) => fileOf(o.from) === fileOf(m.from));
        const sameRank = others.some((o) => rankOf(o.from) === rankOf(m.from));
        if (!sameFile) dis = "abcdefgh"[fileOf(m.from)] as string;
        else if (!sameRank) dis = String(rankOf(m.from) + 1);
        else dis = sqName(m.from);
      }
      san = PIECE_LETTER[piece.t] + dis + (m.capture ? "x" : "") + sqName(m.to);
    }
  }
  const { state } = applyMove(s, m);
  const oc = outcome(state);
  if (oc.kind === "checkmate") san += "#";
  else if (inCheck(state, state.turn)) san += "+";
  return san;
}

export const PIECE_VALUES: Record<PieceType, number> = {
  p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000,
};

/** Captured pieces by each side, derived from the board (promotions may skew counts slightly). */
export function capturedBy(board: (Piece | null)[], color: Color): PieceType[] {
  const start: Record<PieceType, number> = { p: 8, n: 2, b: 2, r: 2, q: 1, k: 1 };
  const present: Record<PieceType, number> = { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 };
  for (const p of board) if (p && p.c === other(color)) present[p.t]++;
  const out: PieceType[] = [];
  (Object.keys(start) as PieceType[]).forEach((t) => {
    for (let i = present[t]; i < start[t]; i++) out.push(t);
  });
  return out.sort((a, b) => PIECE_VALUES[b] - PIECE_VALUES[a]);
}
