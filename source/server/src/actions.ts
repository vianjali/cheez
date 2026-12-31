import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { desc, eq } from "drizzle-orm";
import * as schema from "./schema";
import {
  applyMove,
  findLegalMove,
  inCheck,
  initialState,
  outcome,
  toSan,
  type Color,
  type GameState,
} from "./chess";

const colorSchema = z.enum(["w", "b"]);
const pieceSchema = z.object({
  t: z.enum(["p", "n", "b", "r", "q", "k"]),
  c: colorSchema,
});
const stateSchema = z.object({
  board: z.array(pieceSchema.nullable()),
  turn: colorSchema,
  castling: z.object({
    wK: z.boolean(),
    wQ: z.boolean(),
    bK: z.boolean(),
    bQ: z.boolean(),
  }),
  ep: z.number().int().nullable(),
  halfmove: z.number().int(),
  fullmove: z.number().int(),
});

const roomView = z.object({
  code: z.string(),
  status: z.enum(["waiting", "playing", "finished"]),
  state: stateSchema,
  history: z.array(z.string()),
  lastMove: z.object({ from: z.number(), to: z.number() }).nullable(),
  whiteName: z.string().nullable(),
  blackName: z.string().nullable(),
  yourColor: colorSchema.nullable(),
  result: z.string().nullable(),
  drawOffer: colorSchema.nullable(),
  rematchOffer: colorSchema.nullable(),
  check: z.boolean(),
  messages: z.array(
    z.object({
      id: z.number(),
      senderColor: colorSchema,
      senderName: z.string(),
      text: z.string(),
      createdAt: z.number(),
    }),
  ),
});
type RoomView = z.infer<typeof roomView>;
type Room = typeof schema.rooms.$inferSelect;

const nameField = z.string().trim().min(1, "Enter your name").max(24);
const tokenField = z.string().min(8).max(80);
const codeField = z.string().trim().toUpperCase().length(6);

function seatOf(room: Room, token: string): Color | null {
  if (room.whiteToken && room.whiteToken === token) return "w";
  if (room.blackToken && room.blackToken === token) return "b";
  return null;
}

async function view(ctx: Ctx, room: Room, token: string): Promise<RoomView> {
  const state = JSON.parse(room.state) as GameState;
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.roomMessages)
    .where(eq(schema.roomMessages.roomId, room.id))
    .orderBy(desc(schema.roomMessages.id))
    .limit(100);
  const messages = rows
    .reverse()
    .map((m) => ({
      id: m.id,
      senderColor: m.senderColor,
      senderName: m.senderName,
      text: m.text,
      createdAt: m.createdAt.getTime(),
    }));
  return {
    code: room.code,
    status: room.status,
    state,
    history: JSON.parse(room.history) as string[],
    lastMove: room.lastMove ? (JSON.parse(room.lastMove) as { from: number; to: number }) : null,
    whiteName: room.whiteName,
    blackName: room.blackName,
    yourColor: seatOf(room, token),
    result: room.result,
    drawOffer: room.drawOffer,
    rematchOffer: room.rematchOffer,
    check: room.status === "playing" && inCheck(state, state.turn),
    messages,
  };
}

async function loadRoom(ctx: Ctx, code: string): Promise<Room> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.rooms).where(eq(schema.rooms.code, code)).limit(1);
  const room = rows[0];
  if (!room) throw new Error("No room found with this code. Check the code and try again.");
  return room;
}

async function save(ctx: Ctx, room: Room, patch: Partial<Room>): Promise<Room> {
  const db = ctx.db<typeof schema>();
  const updated = { ...room, ...patch, updatedAt: new Date() };
  await db
    .update(schema.rooms)
    .set({ ...patch, updatedAt: updated.updatedAt })
    .where(eq(schema.rooms.id, room.id));
  ctx.invalidateQueries();
  return updated;
}

function requireSeat(room: Room, token: string): Color {
  const seat = seatOf(room, token);
  if (!seat) throw new Error("You are not a player in this room.");
  return seat;
}

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function newCode(): string {
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return code;
}

export const Actions = {
  createRoom: defineAction({
    description: "Creates a new multiplayer chess room and returns its 6-letter join code.",
    request: z.object({
      name: nameField,
      token: tokenField,
      color: z.enum(["w", "b", "random"]),
    }),
    response: roomView,
    async handler(ctx, args): Promise<RoomView> {
      const db = ctx.db<typeof schema>();
      const color: Color =
        args.color === "random" ? (Math.random() < 0.5 ? "w" : "b") : args.color;
      for (let attempt = 0; attempt < 8; attempt++) {
        const code = newCode();
        const existing = await db
          .select({ id: schema.rooms.id })
          .from(schema.rooms)
          .where(eq(schema.rooms.code, code))
          .limit(1);
        if (existing.length > 0) continue;
        const [room] = await db
          .insert(schema.rooms)
          .values({
            code,
            state: JSON.stringify(initialState()),
            history: "[]",
            whiteName: color === "w" ? args.name : null,
            blackName: color === "b" ? args.name : null,
            whiteToken: color === "w" ? args.token : null,
            blackToken: color === "b" ? args.token : null,
            status: "waiting",
          })
          .returning();
        if (!room) throw new Error("Could not create the room, please try again.");
        ctx.invalidateQueries();
        return view(ctx, room, args.token);
      }
      throw new Error("Could not create the room, please try again.");
    },
  }),

  joinRoom: defineAction({
    description: "Joins an existing chess room by its 6-letter code, taking the empty seat.",
    request: z.object({ code: codeField, name: nameField, token: tokenField }),
    response: roomView,
    async handler(ctx, args): Promise<RoomView> {
      const room = await loadRoom(ctx, args.code);
      if (seatOf(room, args.token)) return view(ctx, room, args.token);
      if (!room.whiteToken) {
        const updated = await save(ctx, room, {
          whiteName: args.name,
          whiteToken: args.token,
          status: room.blackToken ? "playing" : "waiting",
        });
        return view(ctx, updated, args.token);
      }
      if (!room.blackToken) {
        const updated = await save(ctx, room, {
          blackName: args.name,
          blackToken: args.token,
          status: room.whiteToken ? "playing" : "waiting",
        });
        return view(ctx, updated, args.token);
      }
      throw new Error("This room is full — two players are already playing.");
    },
  }),

  getRoom: defineAction({
    description: "Returns the current state of a chess room for a player or spectator.",
    request: z.object({ code: codeField, token: tokenField }),
    response: roomView,
    async handler(ctx, args): Promise<RoomView> {
      return view(ctx, await loadRoom(ctx, args.code), args.token);
    },
  }),

  makeMove: defineAction({
    description: "Plays a chess move in a room after validating it against the full rules.",
    request: z.object({
      code: codeField,
      token: tokenField,
      from: z.number().int().min(0).max(63),
      to: z.number().int().min(0).max(63),
      promotion: z.enum(["q", "r", "b", "n"]).optional(),
    }),
    response: roomView,
    async handler(ctx, args): Promise<RoomView> {
      const room = await loadRoom(ctx, args.code);
      const seat = requireSeat(room, args.token);
      if (room.status === "waiting") throw new Error("The second player has not joined yet.");
      if (room.status === "finished") throw new Error("The game is already over.");
      const state = JSON.parse(room.state) as GameState;
      if (state.turn !== seat) throw new Error("It is the other player's turn.");
      const move = findLegalMove(state, args.from, args.to, args.promotion);
      if (!move) throw new Error("That move is not legal.");
      const san = toSan(state, move);
      const { state: next } = applyMove(state, move);
      const history = [...(JSON.parse(room.history) as string[]), san];
      const oc = outcome(next);
      let status: Room["status"] = "playing";
      let result: string | null = null;
      if (oc.kind === "checkmate") {
        status = "finished";
        result = oc.winner === "w" ? "White wins — Checkmate!" : "Black wins — Checkmate!";
      } else if (oc.kind === "stalemate") {
        status = "finished";
        result = "Draw — Stalemate, no legal moves left.";
      } else if (oc.kind === "draw") {
        status = "finished";
        result = `Draw — ${oc.reason}.`;
      }
      const updated = await save(ctx, room, {
        state: JSON.stringify(next),
        history: JSON.stringify(history),
        lastMove: JSON.stringify({ from: args.from, to: args.to }),
        status,
        result,
        drawOffer: null,
      });
      return view(ctx, updated, args.token);
    },
  }),

  resign: defineAction({
    description: "Resigns the game in a room; the other player wins.",
    request: z.object({ code: codeField, token: tokenField }),
    response: roomView,
    async handler(ctx, args): Promise<RoomView> {
      const room = await loadRoom(ctx, args.code);
      const seat = requireSeat(room, args.token);
      if (room.status !== "playing") throw new Error("The game is not in progress.");
      const winnerName = seat === "w" ? room.blackName : room.whiteName;
      const updated = await save(ctx, room, {
        status: "finished",
        result: `${winnerName ?? "The other player"} wins — the opponent resigned.`,
        drawOffer: null,
      });
      return view(ctx, updated, args.token);
    },
  }),

  offerDraw: defineAction({
    description: "Offers a draw to the opponent in a room.",
    request: z.object({ code: codeField, token: tokenField }),
    response: roomView,
    async handler(ctx, args): Promise<RoomView> {
      const room = await loadRoom(ctx, args.code);
      const seat = requireSeat(room, args.token);
      if (room.status !== "playing") throw new Error("The game is not in progress.");
      return view(ctx, await save(ctx, room, { drawOffer: seat }), args.token);
    },
  }),

  respondDraw: defineAction({
    description: "Accepts or declines the opponent's draw offer in a room.",
    request: z.object({ code: codeField, token: tokenField, accept: z.boolean() }),
    response: roomView,
    async handler(ctx, args): Promise<RoomView> {
      const room = await loadRoom(ctx, args.code);
      const seat = requireSeat(room, args.token);
      if (!room.drawOffer || room.drawOffer === seat) {
        throw new Error("There is no pending draw offer.");
      }
      const updated = args.accept
        ? await save(ctx, room, {
            status: "finished",
            result: "Draw — both players agreed.",
            drawOffer: null,
          })
        : await save(ctx, room, { drawOffer: null });
      return view(ctx, updated, args.token);
    },
  }),

  rematch: defineAction({
    description: "Asks for a rematch after a finished game; when both agree, colors swap and a new game starts.",
    request: z.object({ code: codeField, token: tokenField }),
    response: roomView,
    async handler(ctx, args): Promise<RoomView> {
      const room = await loadRoom(ctx, args.code);
      const seat = requireSeat(room, args.token);
      if (room.status !== "finished") throw new Error("Let this game finish first.");
      if (room.rematchOffer && room.rematchOffer !== seat) {
        const updated = await save(ctx, room, {
          state: JSON.stringify(initialState()),
          history: "[]",
          lastMove: null,
          whiteName: room.blackName,
          blackName: room.whiteName,
          whiteToken: room.blackToken,
          blackToken: room.whiteToken,
          status: "playing",
          result: null,
          drawOffer: null,
          rematchOffer: null,
        });
        return view(ctx, updated, args.token);
      }
      return view(ctx, await save(ctx, room, { rematchOffer: seat }), args.token);
    },
  }),

  sendChatMessage: defineAction({
    description: "Sends a text chat message to the other player in a chess room.",
    request: z.object({
      code: codeField,
      token: tokenField,
      text: z.string().trim().min(1, "Type a message first").max(300),
    }),
    response: roomView,
    async handler(ctx, args): Promise<RoomView> {
      const room = await loadRoom(ctx, args.code);
      const seat = requireSeat(room, args.token);
      const senderName =
        (seat === "w" ? room.whiteName : room.blackName) ?? "Player";
      const db = ctx.db<typeof schema>();
      await db.insert(schema.roomMessages).values({
        roomId: room.id,
        senderColor: seat,
        senderName,
        text: args.text,
      });
      ctx.invalidateQueries();
      return view(ctx, room, args.token);
    },
  }),
} satisfies ActionsModule;
