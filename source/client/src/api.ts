// Free peer-to-peer multiplayer (PeerJS / WebRTC) — no backend server.
// Create Room registers peer id chessz-vianjali-<code> on free PeerJS broker
// (signalling only). Host browser is authoritative, validates moves with shared
// chess engine, pushes room view to guest. Join connects directly to host.
// Host must keep tab open. Guest can re-join same code/browser to reclaim seat.
import {
  applyMove, findLegalMove, inCheck, initialState, outcome, toSan,
  type Color, type GameState,
} from "../../server/src/chess";

export type RoomView = {
  code: string; status: "waiting" | "playing" | "finished"; state: GameState;
  history: string[]; lastMove: { from: number; to: number } | null;
  whiteName: string | null; blackName: string | null; yourColor: Color | null;
  result: string | null; drawOffer: Color | null; rematchOffer: Color | null;
  check: boolean;
  messages: { id: number; senderColor: Color; senderName: string; text: string; createdAt: number }[];
};
type InternalRoom = Omit<RoomView, "yourColor" | "check"> & {
  whiteToken: string | null; blackToken: string | null; nextMessageId: number;
};
type ActionName = "joinRoom"|"getRoom"|"makeMove"|"resign"|"offerDraw"|"respondDraw"|"rematch"|"sendChatMessage";
type WireRequest = { kind: "request"; id: string; action: ActionName; args: Record<string, unknown> };
type WireResponse = { kind: "response"; id: string; ok: boolean; room?: RoomView; error?: string };
type WirePush = { kind: "push"; room: RoomView };

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export function newCode(): string {
  let code = "";
  for (let i = 0; i < 6; i++) code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return code;
}
export function createRoomState(args: { code: string; name: string; token: string; color: "w"|"b"|"random" }): InternalRoom {
  const color: Color = args.color === "random" ? (Math.random() < 0.5 ? "w" : "b") : args.color;
  return {
    code: args.code, status: "waiting", state: initialState(), history: [], lastMove: null,
    whiteName: color === "w" ? args.name : null, blackName: color === "b" ? args.name : null,
    whiteToken: color === "w" ? args.token : null, blackToken: color === "b" ? args.token : null,
    result: null, drawOffer: null, rematchOffer: null, messages: [], nextMessageId: 1,
  };
}
function seatOf(room: InternalRoom, token: string): Color | null {
  if (room.whiteToken && room.whiteToken === token) return "w";
  if (room.blackToken && room.blackToken === token) return "b";
  return null;
}
export function roomView(room: InternalRoom, token: string): RoomView {
  const { whiteToken: _wt, blackToken: _bt, nextMessageId: _n, ...rest } = room;
  return {
    ...rest,
    state: JSON.parse(JSON.stringify(room.state)) as GameState,
    history: [...room.history], messages: room.messages.map((m) => ({ ...m })),
    yourColor: seatOf(room, token),
    check: room.status === "playing" && inCheck(room.state, room.state.turn),
  };
}
function requireSeat(room: InternalRoom, token: string): Color {
  const seat = seatOf(room, token);
  if (!seat) throw new Error("You are not a player in this room.");
  return seat;
}
/** Applies one room action exactly like the old server actions. Mutates room. */
export function applyRoomAction(room: InternalRoom, action: ActionName, args: Record<string, unknown>): void {
  const token = String(args.token ?? "");
  switch (action) {
    case "joinRoom": {
      const name = String(args.name ?? "").trim().slice(0, 24);
      if (!name) throw new Error("Enter your name");
      if (seatOf(room, token)) return;
      if (!room.whiteToken) { room.whiteName = name; room.whiteToken = token; room.status = room.blackToken ? "playing" : "waiting"; return; }
      if (!room.blackToken) { room.blackName = name; room.blackToken = token; room.status = room.whiteToken ? "playing" : "waiting"; return; }
      throw new Error("This room is full — two players are already playing.");
    }
    case "getRoom": return;
    case "makeMove": {
      const seat = requireSeat(room, token);
      if (room.status === "waiting") throw new Error("The second player has not joined yet.");
      if (room.status === "finished") throw new Error("The game is already over.");
      if (room.state.turn !== seat) throw new Error("It is the other player's turn.");
      const from = Number(args.from), to = Number(args.to);
      const move = findLegalMove(room.state, from, to, args.promotion as "q"|"r"|"b"|"n"|undefined);
      if (!move) throw new Error("That move is not legal.");
      const san = toSan(room.state, move);
      const { state: next } = applyMove(room.state, move);
      room.state = next; room.history = [...room.history, san];
      room.lastMove = { from, to }; room.drawOffer = null;
      const oc = outcome(next);
      if (oc.kind === "checkmate") { room.status = "finished"; room.result = oc.winner === "w" ? "White wins — Checkmate!" : "Black wins — Checkmate!"; }
      else if (oc.kind === "stalemate") { room.status = "finished"; room.result = "Draw — Stalemate, no legal moves left."; }
      else if (oc.kind === "draw") { room.status = "finished"; room.result = `Draw — ${oc.reason}.`; }
      return;
    }
    case "resign": {
      const seat = requireSeat(room, token);
      if (room.status !== "playing") throw new Error("The game is not in progress.");
      const winnerName = seat === "w" ? room.blackName : room.whiteName;
      room.status = "finished";
      room.result = `${winnerName ?? "The other player"} wins — the opponent resigned.`;
      room.drawOffer = null; return;
    }
    case "offerDraw": {
      const seat = requireSeat(room, token);
      if (room.status !== "playing") throw new Error("The game is not in progress.");
      room.drawOffer = seat; return;
    }
    case "respondDraw": {
      const seat = requireSeat(room, token);
      if (!room.drawOffer || room.drawOffer === seat) throw new Error("There is no pending draw offer.");
      if (args.accept) { room.status = "finished"; room.result = "Draw — both players agreed."; }
      room.drawOffer = null; return;
    }
    case "rematch": {
      const seat = requireSeat(room, token);
      if (room.status !== "finished") throw new Error("Let this game finish first.");
      if (room.rematchOffer && room.rematchOffer !== seat) {
        room.state = initialState(); room.history = []; room.lastMove = null;
        [room.whiteName, room.blackName] = [room.blackName, room.whiteName];
        [room.whiteToken, room.blackToken] = [room.blackToken, room.whiteToken];
        room.status = "playing"; room.result = null; room.drawOffer = null; room.rematchOffer = null;
      } else room.rematchOffer = seat;
      return;
    }
    case "sendChatMessage": {
      const seat = requireSeat(room, token);
      const text = String(args.text ?? "").trim().slice(0, 300);
      if (!text) throw new Error("Type a message first");
      room.messages = [...room.messages.slice(-99), {
        id: room.nextMessageId++, senderColor: seat,
        senderName: (seat === "w" ? room.whiteName : room.blackName) ?? "Player",
        text, createdAt: Date.now(),
      }];
      return;
    }
  }
}

// ------------------------------------------------------------ P2P transport
const peerIdForCode = (code: string) => `chessz-vianjali-${code.toLowerCase()}`;
type DataConnectionLike = {
  open: boolean; peer: string;
  send: (data: unknown) => void; close: () => void;
  on: (event: string, cb: (...a: never[]) => void) => void;
};
type PeerLike = {
  id: string; destroyed: boolean;
  connect: (id: string, opts?: Record<string, unknown>) => DataConnectionLike;
  destroy: () => void; reconnect?: () => void;
  on: (event: string, cb: (...a: never[]) => void) => void;
};
async function loadPeer(id?: string): Promise<PeerLike> {
  const mod = (await import("peerjs")) as unknown as {
    default: new (id?: string, opts?: Record<string, unknown>) => PeerLike;
  };
  // Optional broker override (e.g. self-hosted PeerServer) via
  // localStorage "chessz-peer-config" = {"host":"...","port":443,"path":"/","secure":true}
  let opts: Record<string, unknown> | undefined;
  try {
    const raw = globalThis.localStorage?.getItem("chessz-peer-config");
    if (raw) opts = JSON.parse(raw) as Record<string, unknown>;
  } catch { /* use free public broker */ }
  return id ? new mod.default(id, opts) : new mod.default(undefined, opts);
}
function waitOpen(peer: PeerLike, timeoutMs = 15000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("broker-timeout")), timeoutMs);
    peer.on("open", (() => { clearTimeout(timer); resolve(); }) as never);
    peer.on("error", ((err: unknown) => { clearTimeout(timer); reject(err); }) as never);
  });
}
type Session = {
  role: "host" | "guest"; code: string; token: string; peer: PeerLike;
  room?: InternalRoom;
  guestConns?: Map<string, { conn: DataConnectionLike; token: string }>;
  conn?: DataConnectionLike; latest?: RoomView; disconnected?: boolean;
  pending?: Map<string, { resolve: (r: RoomView) => void; reject: (e: Error) => void }>;
};
let session: Session | null = null;
function closeSession() { try { session?.peer.destroy(); } catch { /* gone */ } session = null; }
function broadcastToGuests() {
  if (!session || session.role !== "host" || !session.room) return;
  for (const { conn, token } of session.guestConns?.values() ?? []) {
    if (conn.open) conn.send({ kind: "push", room: roomView(session.room, token) } satisfies WirePush);
  }
}
async function hostCreate(args: { name: string; token: string; color: "w"|"b"|"random" }): Promise<RoomView> {
  closeSession();
  for (let attempt = 0; attempt < 6; attempt++) {
    const code = newCode();
    const peer = await loadPeer(peerIdForCode(code));
    try { await waitOpen(peer); } catch (e) {
      try { peer.destroy(); } catch { /* noop */ }
      if ((e as { type?: string })?.type === "unavailable-id") continue;
      throw new Error("Could not create the room. Check your internet and try again.");
    }
    const room = createRoomState({ code, ...args });
    const s: Session = { role: "host", code, token: args.token, peer, room, guestConns: new Map() };
    session = s;
    peer.on("connection", ((conn: DataConnectionLike) => {
      conn.on("data", ((data: WireRequest) => {
        if (!data || data.kind !== "request") return;
        const reply = (res: Omit<WireResponse, "kind"|"id">) =>
          conn.send({ kind: "response", id: data.id, ...res } satisfies WireResponse);
        try {
          if (String(data.args.code ?? "").toUpperCase() !== code)
            throw new Error("No room found with this code. Check the code and try again.");
          applyRoomAction(room, data.action, data.args);
          const guestToken = String(data.args.token ?? "");
          s.guestConns?.set(conn.peer, { conn, token: guestToken });
          reply({ ok: true, room: roomView(room, guestToken) });
          broadcastToGuests();
        } catch (e) {
          reply({ ok: false, error: e instanceof Error ? e.message : "Something went wrong." });
        }
      }) as never);
      conn.on("close", (() => { s.guestConns?.delete(conn.peer); }) as never);
    }) as never);
    peer.on("disconnected", (() => { peer.reconnect?.(); }) as never);
    return roomView(room, args.token);
  }
  throw new Error("Could not create the room, please try again.");
}
const LOST = "Connection to the room host was lost. The host must keep the game tab open — re-join with the same code to reconnect.";
function guestRequest(s: Session, action: ActionName, args: Record<string, unknown>, timeoutMs = 15000): Promise<RoomView> {
  return new Promise((resolve, reject) => {
    if (!s.conn || !s.conn.open) { reject(new Error(LOST)); return; }
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const timer = setTimeout(() => {
      s.pending?.delete(id);
      reject(new Error("The room host did not respond. Make sure the host still has the game open, then try again."));
    }, timeoutMs);
    s.pending?.set(id, {
      resolve: (r) => { clearTimeout(timer); resolve(r); },
      reject: (e) => { clearTimeout(timer); reject(e); },
    });
    s.conn.send({ kind: "request", id, action, args } satisfies WireRequest);
  });
}
async function guestJoin(args: { code: string; name: string; token: string }): Promise<RoomView> {
  const code = args.code.trim().toUpperCase();
  if (session?.role === "host" && session.code === code)
    return roomView(session.room as InternalRoom, args.token);
  closeSession();
  const peer = await loadPeer();
  await waitOpen(peer).catch(() => {
    throw new Error("Could not reach the free multiplayer broker. Check your internet and try again.");
  });
  const conn = peer.connect(peerIdForCode(code), { reliable: true });
  const s: Session = { role: "guest", code, token: args.token, peer, conn, pending: new Map() };
  session = s;
  conn.on("data", ((data: WireResponse | WirePush) => {
    if (!data) return;
    if (data.kind === "push") s.latest = data.room;
    else if (data.kind === "response") {
      const p = s.pending?.get(data.id);
      if (data.ok && data.room) { s.latest = data.room; p?.resolve(data.room); }
      else p?.reject(new Error(data.error ?? "Something went wrong."));
      s.pending?.delete(data.id);
    }
  }) as never);
  conn.on("close", (() => { s.disconnected = true; }) as never);
  peer.on("error", ((err: { type?: string }) => {
    if (err?.type === "peer-unavailable") {
      for (const p of s.pending?.values() ?? [])
        p.reject(new Error("No room found with this code. Check the code and try again — the host must have the game open."));
      s.pending?.clear();
    }
  }) as never);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() =>
      reject(new Error("No room found with this code. Check the code and try again — the host must have the game open.")), 15000);
    conn.on("open", (() => { clearTimeout(timer); resolve(); }) as never);
    conn.on("error", (() => { clearTimeout(timer); reject(new Error("Could not connect to that room. Check the code and try again.")); }) as never);
  }).catch((e) => { closeSession(); throw e; });
  try {
    return await guestRequest(s, "joinRoom", { code, name: args.name, token: args.token });
  } catch (e) { closeSession(); throw e; }
}
async function roomAction(action: ActionName, args: Record<string, unknown>): Promise<RoomView> {
  const code = String(args.code ?? "").toUpperCase();
  if (!session || session.code !== code)
    throw new Error("This room session has ended. Go back and create or join a room again.");
  if (session.role === "host") {
    applyRoomAction(session.room as InternalRoom, action, args);
    broadcastToGuests();
    return roomView(session.room as InternalRoom, String(args.token ?? session.token));
  }
  if (action === "getRoom") {
    if (session.disconnected || !session.conn?.open) throw new Error(LOST);
    try { return await guestRequest(session, action, args, 6000); }
    catch { if (session.latest) return session.latest; throw new Error(LOST); }
  }
  return guestRequest(session, action, args);
}
export const api = {
  createRoom: (args: { name: string; token: string; color: "w"|"b"|"random" }) => hostCreate(args),
  joinRoom: (args: { code: string; name: string; token: string }) => guestJoin(args),
  getRoom: (args: { code: string; token: string }) => roomAction("getRoom", { ...args }),
  makeMove: (args: { code: string; token: string; from: number; to: number; promotion?: "q"|"r"|"b"|"n" }) =>
    roomAction("makeMove", { ...args }),
  resign: (args: { code: string; token: string }) => roomAction("resign", { ...args }),
  offerDraw: (args: { code: string; token: string }) => roomAction("offerDraw", { ...args }),
  respondDraw: (args: { code: string; token: string; accept: boolean }) => roomAction("respondDraw", { ...args }),
  rematch: (args: { code: string; token: string }) => roomAction("rematch", { ...args }),
  sendChatMessage: (args: { code: string; token: string; text: string }) => roomAction("sendChatMessage", { ...args }),
};
