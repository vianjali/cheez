import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const rooms = sqliteTable("rooms", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  code: text("code").notNull().unique(),
  // JSON GameState + SAN history, validated by the shared chess engine.
  state: text("state").notNull(),
  history: text("history").notNull().default("[]"),
  lastMove: text("last_move"),
  whiteName: text("white_name"),
  blackName: text("black_name"),
  whiteToken: text("white_token"),
  blackToken: text("black_token"),
  status: text("status", { enum: ["waiting", "playing", "finished"] })
    .notNull()
    .default("waiting"),
  result: text("result"),
  drawOffer: text("draw_offer", { enum: ["w", "b"] }),
  rematchOffer: text("rematch_offer", { enum: ["w", "b"] }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// In-room text chat between the two seated players.
export const roomMessages = sqliteTable("room_messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  roomId: integer("room_id").notNull(),
  senderColor: text("sender_color", { enum: ["w", "b"] }).notNull(),
  senderName: text("sender_name").notNull(),
  text: text("text").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
