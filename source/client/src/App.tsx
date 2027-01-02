import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  applyMove,
  capturedBy,
  findLegalMove,
  inCheck,
  initialState,
  kingSquare,
  legalMoves,
  other,
  outcome,
  rankOf,
  toSan,
  type Color,
  type GameState,
  type Move,
  type PieceType,
} from "../../server/src/chess";
import { api } from "./api";
import { ChessScene, type ShowcaseAnim } from "./three/Scene";
import { PIECE_INFO } from "./three/pieces";
import { bestMove, type Difficulty } from "./ai";
import {
  formatClock, freshClock, remainingMs, stoppedClock, timeControlLabel,
  TIME_PRESETS, type ClockState, type TimeControl,
} from "./clock";
import { music, sounds } from "./sound";

/**
 * True only in the standalone export build (the downloadable ZIP hosted on
 * GitHub Pages), where there is no server for multiplayer rooms — the room
 * controls are hidden there and vs-Computer + piece showcase remain.
 * The export script flips this to `true` in the packaged copy.
 */
const STANDALONE = false;

// Standalone equivalents of the space SDK helpers (input limits mirror
// the server schemas in ../../server/src/actions.ts).
const FIELDS = {
  createRoom: { name: { maxLength: 24, required: true } },
  joinRoom: { code: { maxLength: 6, required: true } },
  sendChatMessage: { text: { maxLength: 300, required: true } },
} as const;
function SafeAreaTopScrim(_props: { backgroundColor?: string }) {
  return null;
}
type Room = {
  code: string;
  status: "waiting" | "playing" | "finished";
  state: GameState;
  history: string[];
  lastMove: { from: number; to: number } | null;
  whiteName: string | null;
  blackName: string | null;
  yourColor: Color | null;
  result: string | null;
  drawOffer: Color | null;
  rematchOffer: Color | null;
  check: boolean;
  timeControl: TimeControl;
  clock: ClockState;
  messages: {
    id: number;
    senderColor: Color;
    senderName: string;
    text: string;
    createdAt: number;
  }[];
};
type ChatMessage = Room["messages"][number];
type Screen =
  | { kind: "home" }
  | { kind: "room"; code: string }
  | { kind: "computer" }
  | { kind: "showcase" };

type Promo = "q" | "r" | "b" | "n";

const GLYPH: Record<PieceType, string> = {
  k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟",
};
const PIECE_VALUE: Record<PieceType, number> = {
  p: 1, n: 3, b: 3, r: 5, q: 9, k: 0,
};

function playerToken(): string {
  const key = "chess3d-token";
  let token = localStorage.getItem(key);
  if (!token) {
    token = `p-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    localStorage.setItem(key, token);
  }
  return token;
}

const btnGold =
  "rounded-xl bg-gradient-to-b from-[#f0d27a] via-[var(--accent)] to-[#a8842a] px-5 font-semibold text-[var(--on-accent)] shadow-[0_6px_20px_rgba(212,175,55,0.35)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-50";
const btnGhost =
  "rounded-xl border border-[var(--border)] bg-[var(--surface)]/85 px-4 text-[var(--text)] shadow-[0_4px_14px_rgba(0,0,0,0.35)] transition hover:border-[var(--accent)]/70 active:scale-[0.98] disabled:opacity-50";
const inputCls =
  "w-full rounded-xl border border-[var(--border)] bg-[var(--surface)]/85 px-4 text-[var(--text)] shadow-inner placeholder:text-[var(--dim)] outline-none focus:border-[var(--accent)]";

function Segmented<T extends string>({
  label, value, options, onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-sm text-[var(--dim)]">{label}</span>
      <div className="flex flex-1 overflow-hidden rounded-xl border border-[var(--border)]">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={value === o.value}
            onClick={() => onChange(o.value)}
            className={`flex-1 px-2 text-sm transition ${
              value === o.value
                ? "bg-[var(--accent)] font-semibold text-[var(--on-accent)]"
                : "bg-[var(--surface)] text-[var(--text)] hover:bg-[var(--surface)]/70"
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function CapturedRow({ board, color }: { board: GameState["board"]; color: Color }) {
  const captured = capturedBy(board, color);
  if (captured.length === 0) return <span className="text-xs text-[var(--dim)]">—</span>;
  return (
    <span className="text-lg leading-none" aria-label={`${captured.length} pieces captured`}>
      {captured.map((t, i) => (
        <span
          key={i}
          style={{
            color: color === "w" ? "#3a3a44" : "#f2e6cd",
            textShadow: color === "w" ? "0 0 2px #888" : "0 0 2px #000",
          }}
        >
          {GLYPH[t]}
        </span>
      ))}
    </span>
  );
}

/** Material advantage of `color` in pawns (positive = ahead). */
function materialAdvantage(board: GameState["board"], color: Color): number {
  const sum = (c: Color) =>
    capturedBy(board, c).reduce((acc, t) => acc + PIECE_VALUE[t], 0);
  return sum(color) - sum(other(color));
}

function MoveStrip({ history }: { history: string[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollTo({ left: ref.current.scrollWidth });
  }, [history.length]);
  if (history.length === 0) {
    return <p className="text-xs text-[var(--dim)]">Waiting for the first move…</p>;
  }
  const pairs: string[] = [];
  for (let i = 0; i < history.length; i += 2) {
    pairs.push(`${i / 2 + 1}. ${history[i]}${history[i + 1] ? " " + history[i + 1] : ""}`);
  }
  return (
    <div ref={ref} className="thin-scroll flex gap-3 overflow-x-auto whitespace-nowrap text-sm text-[var(--dim)]">
      {pairs.map((p, i) => (
        <span key={i} className={i === pairs.length - 1 ? "font-semibold text-[var(--text)]" : ""}>
          {p}
        </span>
      ))}
    </div>
  );
}

function PromotionPicker({
  color, onPick, onCancel,
}: {
  color: Color;
  onPick: (t: Promo) => void;
  onCancel: () => void;
}) {
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/60 p-6">
      <div className="glass rise-in w-full max-w-xs rounded-2xl p-5 text-center">
        <p className="font-[family-name:var(--font-display)] text-lg">Promote pawn to?</p>
        <div className="mt-4 grid grid-cols-4 gap-2">
          {(["q", "r", "b", "n"] as Promo[]).map((t) => (
            <button
              key={t}
              type="button"
              aria-label={PIECE_INFO[t].name}
              onClick={() => onPick(t)}
              className="rounded-xl border border-[var(--border)] bg-[var(--bg)] py-2 transition hover:border-[var(--accent)]"
            >
              <span
                className="block text-3xl leading-none"
                style={{ color: color === "w" ? "#f2e6cd" : "#55555f" }}
              >
                {GLYPH[t]}
              </span>
              <span className="mt-1 block text-xs">{PIECE_INFO[t].name}</span>
            </button>
          ))}
        </div>
        <button type="button" onClick={onCancel} className={`${btnGhost} mt-4 w-full`}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** Background-music on/off pill, placed inside each screen's controls. */
function MusicButton({
  on, onToggle, className = "",
}: {
  on: boolean;
  onToggle: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={on ? "Turn background music off" : "Turn background music on"}
      aria-pressed={on}
      onClick={onToggle}
      className={`${btnGhost} flex items-center justify-center gap-1.5 text-sm ${className}`}
    >
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M9 18V6l10-2v11"
          stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
        />
        <circle cx="6.5" cy="18" r="2.5" fill="currentColor" />
        <circle cx="16.5" cy="15" r="2.5" fill="currentColor" />
        {!on && <path d="M3 3l18 18" stroke="#e5484d" strokeWidth="2" strokeLinecap="round" />}
      </svg>
      Music {on ? "On" : "Off"}
    </button>
  );
}


/** Re-render ticking "now" while a clock is running (for live countdown). */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

/** One player's chess clock. Red pulse under 30 seconds. */
function ClockBadge({
  clock, color, now, label,
}: {
  clock: ClockState;
  color: Color;
  now: number;
  label?: string;
}) {
  const ms = remainingMs(clock, color, now);
  if (ms === null) return null;
  const running = clock.running === color;
  const low = ms < 30_000;
  return (
    <span
      aria-label={`${label ?? (color === "w" ? "White" : "Black")} clock ${formatClock(ms)}`}
      className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-0.5 font-mono text-base font-bold tabular-nums ${
        low
          ? "animate-pulse border-red-500 bg-red-950/70 text-red-300"
          : running
            ? "border-[var(--accent)] bg-[var(--bg)] text-[var(--accent)]"
            : "border-[var(--border)] bg-[var(--bg)]/60 text-[var(--dim)]"
      }`}
    >
      ⏱ {formatClock(ms)}
    </span>
  );
}

/** Timer presets + increment, chosen before the game starts. */
function TimeControlPicker({
  preset, setPreset, increment, setIncrement,
}: {
  preset: string;
  setPreset: (v: string) => void;
  increment: string;
  setIncrement: (v: string) => void;
}) {
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)]/60 px-3 py-3">
      <p className="text-sm font-semibold">⏰ Timer <span className="font-normal text-[var(--dim)]">(per player)</span></p>
      <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Time control">
        {TIME_PRESETS.map((t) => (
          <button
            key={t.value}
            type="button"
            aria-pressed={preset === t.value}
            onClick={() => setPreset(t.value)}
            className={`rounded-full border px-3 py-1 text-sm transition active:scale-[0.97] ${
              preset === t.value
                ? "border-[var(--accent)] bg-[var(--accent)] font-bold text-[var(--on-accent)]"
                : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--accent)]/70"
            }`}
            style={{ minHeight: "2.25rem" }}
          >
            {t.label}
          </button>
        ))}
      </div>
      {preset !== "none" && (
        <div className="mt-2.5">
          <Segmented
            label="Increment"
            value={increment}
            onChange={setIncrement}
            options={[
              { value: "0", label: "No increment" },
              { value: "2", label: "+2 sec/move" },
              { value: "5", label: "+5 sec/move" },
            ]}
          />
        </div>
      )}
      <p className="mt-2 text-xs text-[var(--dim)]">
        Applies to the room you create and to Play vs Computer. Clock starts when the game starts.
      </p>
    </div>
  );
}

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};

/**
 * PWA install: real "Install App" button when Chrome offers the prompt,
 * short home-screen instructions on iPhone Safari (no prompt there).
 */
function InstallButton() {
  const [deferred, setDeferred] = useState<InstallPromptEvent | null>(
    () =>
      (window as unknown as { __chesszInstallPrompt?: InstallPromptEvent })
        .__chesszInstallPrompt ?? null,
  );
  const [installed, setInstalled] = useState(
    () =>
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as unknown as { standalone?: boolean }).standalone === true,
  );
  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as InstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferred(null);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);
  if (installed) {
    return (
      <p className="text-center text-xs text-[var(--dim)]">✓ CHESSZ app installed on this device</p>
    );
  }
  if (deferred) {
    return (
      <button
        type="button"
        className={`${btnGold} w-full py-1 text-base`}
        onClick={async () => {
          await deferred.prompt();
          const choice = await deferred.userChoice.catch(() => null);
          if (choice?.outcome === "accepted") setInstalled(true);
          setDeferred(null);
        }}
      >
        📲 Install App — Home Screen Shortcut
      </button>
    );
  }
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
  return (
    <p className="rounded-xl border border-[var(--border)] bg-[var(--surface)]/60 px-3 py-2 text-center text-xs text-[var(--dim)]">
      {isIOS
        ? "📲 iPhone par install: Safari me Share ⬆️ dabao → “Add to Home Screen”"
        : "📲 Install: browser menu ⋮ → “Install app” / “Add to Home screen”"}
    </p>
  );
}

const QUICK_PHRASES = [
  "Good move! 👏",
  "Nice! 🔥",
  "Check! 😎",
  "Well played 🤝",
  "Think carefully 🤔",
  "Rematch? ♟️",
];

/** Live text chat with the opponent — sidebar on tablet/desktop, drawer on mobile. */
function ChatPanel({
  messages, myColor, opponentName, canChat, sending, onSend, onClose,
}: {
  messages: ChatMessage[];
  myColor: Color | null;
  opponentName: string | null;
  canChat: boolean;
  sending: boolean;
  onSend: (text: string) => void;
  onClose?: () => void;
}) {
  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages.length]);

  const submit = () => {
    const text = draft.trim();
    if (!text || sending) return;
    onSend(text);
    setDraft("");
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-[var(--border)] px-4 py-2.5">
        <span className="text-base" aria-hidden="true">💬</span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">
            Chat{opponentName ? ` with ${opponentName}` : ""}
          </p>
          <p className="text-xs text-[var(--dim)]">
            {opponentName ? "Text while you play" : "Waiting for your friend to join…"}
          </p>
        </div>
        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${opponentName ? "bg-emerald-400" : "bg-zinc-500"}`} aria-hidden="true" />
        {onClose && (
          <button
            type="button"
            aria-label="Close chat"
            onClick={onClose}
            className="rounded-lg border border-[var(--border)] px-2.5 text-sm"
          >
            ✕
          </button>
        )}
      </div>

      <div ref={scrollRef} className="thin-scroll min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-3" aria-live="polite">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <span className="text-3xl" aria-hidden="true">♟️</span>
            <p className="mt-2 max-w-[220px] text-sm text-[var(--dim)]">
              No messages yet. Say hello to your opponent!
            </p>
          </div>
        ) : (
          messages.map((m) => {
            const mine = myColor !== null && m.senderColor === myColor;
            return (
              <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                <div
                  className={`chat-pop max-w-[82%] rounded-2xl px-3 py-2 ${
                    mine
                      ? "rounded-br-md bg-gradient-to-b from-[#e8c96a] to-[#b8912f] text-[#1a1405]"
                      : "rounded-bl-md border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
                  }`}
                >
                  {!mine && (
                    <p className="text-[11px] font-semibold text-[var(--accent)]">{m.senderName}</p>
                  )}
                  <p className="whitespace-pre-wrap break-words text-sm leading-snug">{m.text}</p>
                  <p className={`mt-0.5 text-right text-[10px] ${mine ? "text-[#1a1405]/60" : "text-[var(--dim)]"}`}>
                    {new Date(m.createdAt).toLocaleTimeString([], {
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </p>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="thin-scroll flex gap-1.5 overflow-x-auto px-3 pb-2">
        {QUICK_PHRASES.map((phrase) => (
          <button
            key={phrase}
            type="button"
            disabled={!canChat || sending}
            onClick={() => onSend(phrase)}
            className="shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)]/80 px-3 py-1 text-xs transition hover:border-[var(--accent)] disabled:opacity-40"
            style={{ minHeight: "2rem" }}
          >
            {phrase}
          </button>
        ))}
      </div>

      <form
        className="flex gap-2 px-3 pb-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <input
          {...FIELDS.sendChatMessage.text}
          aria-label="Type a message"
          className={`${inputCls} flex-1`}
          placeholder={canChat ? "Type a message…" : "Join the game to chat"}
          value={draft}
          disabled={!canChat}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button
          type="submit"
          aria-label="Send message"
          className={`${btnGold} shrink-0 px-4`}
          disabled={!canChat || sending || !draft.trim()}
        >
          Send ➤
        </button>
      </form>
    </div>
  );
}

/** Shared tap-to-move selection logic for both game screens. */
function useSelection(
  state: GameState,
  myColor: Color | null,
  canMove: boolean,
  doMove: (from: number, to: number, promotion?: Promo) => void,
) {
  const [selected, setSelected] = useState<number | null>(null);
  const [pendingPromo, setPendingPromo] = useState<{ from: number; to: number } | null>(null);
  const targets = useMemo(
    () =>
      selected === null
        ? []
        : legalMoves(state).filter((m) => m.from === selected),
    [state, selected],
  );
  const onTap = (sq: number) => {
    if (!canMove || !myColor) return;
    if (selected !== null && targets.some((m) => m.to === sq)) {
      const piece = state.board[selected];
      if (piece?.t === "p" && (rankOf(sq) === 7 || rankOf(sq) === 0)) {
        setPendingPromo({ from: selected, to: sq });
      } else {
        doMove(selected, sq);
        setSelected(null);
      }
      return;
    }
    const piece = state.board[sq];
    if (piece && piece.c === myColor && state.turn === myColor) {
      if (sq === selected) {
        setSelected(null);
        sounds.deselect();
      } else {
        setSelected(sq);
        sounds.select();
      }
    } else {
      if (selected !== null) sounds.illegal();
      setSelected(null);
    }
  };
  return { selected, setSelected, targets, onTap, pendingPromo, setPendingPromo };
}

type GameOutcome = "win" | "lose" | "draw" | null;

/**
 * A different sound for every action, read from the move's notation:
 * queen capture = scary, checkmate = scary finale, plus check, capture,
 * castle, promotion and plain move. Win/lose/draw sting follows the end.
 */
function useMoveSounds(history: string[], finished: boolean, outcome: GameOutcome) {
  const prev = useRef(history.length);
  const prevFinished = useRef(finished);
  useEffect(() => {
    if (history.length > prev.current) {
      const last = history[history.length - 1] ?? "";
      const queenCapture = last.startsWith("Q") && last.includes("x");
      if (last.includes("#")) {
        if (queenCapture) sounds.queenCapture();
        sounds.checkmate();
      } else if (queenCapture) sounds.queenCapture();
      else if (last.includes("=")) sounds.promotion();
      else if (last.startsWith("O-O")) sounds.castle();
      else if (last.includes("x")) sounds.capture();
      else sounds.move();
      if (last.includes("+")) sounds.check();
    } else if (finished && !prevFinished.current && history.length === prev.current) {
      // Resign / agreed draw: no new move, just the ending.
      if (outcome === "win") sounds.win();
      else if (outcome === "lose") sounds.lose();
      else if (outcome === "draw") sounds.draw();
    }
    if (finished && !prevFinished.current && history.length > prev.current) {
      const timer = window.setTimeout(() => {
        if (outcome === "win") sounds.win();
        else if (outcome === "lose") sounds.lose();
        else if (outcome === "draw") sounds.draw();
      }, 1600);
      prev.current = history.length;
      prevFinished.current = finished;
      return () => window.clearTimeout(timer);
    }
    prev.current = history.length;
    prevFinished.current = finished;
  }, [history, finished, outcome]);
}

interface MusicProps {
  musicOn: boolean;
  onToggleMusic: () => void;
}

// ---------------------------------------------------------------- Home ----
function Home({
  name, setName, onRoom, onComputer, onShowcase, musicOn, onToggleMusic,
}: {
  name: string;
  setName: (n: string) => void;
  onRoom: (code: string) => void;
  onComputer: (d: Difficulty, tc: TimeControl) => void;
  onShowcase: () => void;
} & MusicProps) {
  const token = useMemo(playerToken, []);
  const [color, setColor] = useState<"w" | "b" | "random">("random");
  const [joinCode, setJoinCode] = useState("");
  const [difficulty, setDifficulty] = useState<Difficulty>("medium");
  const [timePreset, setTimePreset] = useState("none");
  const [increment, setIncrement] = useState("0");
  const timeControl: TimeControl = {
    initialMs:
      TIME_PRESETS.find((t) => t.value === timePreset)?.minutes != null
        ? (TIME_PRESETS.find((t) => t.value === timePreset)?.minutes as number) * 60_000
        : null,
    incrementMs: Number(increment) * 1000,
  };
  const [notice, setNotice] = useState("");
  const demoState = useMemo(initialState, []);

  const requireName = () => {
    if (!name.trim()) {
      setNotice("Please enter your name first.");
      return false;
    }
    return true;
  };
  const create = useMutation({
    mutationFn: () => api.createRoom({ name: name.trim(), token, color, timeControl }),
    onSuccess: (room) => { sounds.start(); onRoom(room.code); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "Could not create the room."),
  });
  const join = useMutation({
    mutationFn: () =>
      api.joinRoom({ code: joinCode.trim().toUpperCase(), name: name.trim(), token }),
    onSuccess: (room) => { sounds.start(); onRoom(room.code); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "Could not join the room."),
  });

  return (
    <div className="flex h-dvh-safe flex-col overflow-y-auto bg-[var(--bg)] md:flex-row md:overflow-hidden">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <div className="relative h-[36dvh] min-h-64 shrink-0 md:h-auto md:min-h-0 md:flex-1">
        <ChessScene
          mode="board"
          state={demoState}
          orientation="w"
          selected={null}
          targets={[]}
          lastMove={null}
          checkSquare={null}
          interactive={false}
          autoRotate
        />
        <div className="absolute right-3 top-3 pt-safe">
          <MusicButton on={musicOn} onToggle={onToggleMusic} className="glass" />
        </div>
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-[var(--bg)] via-[var(--bg)]/55 to-transparent px-4 pb-3 pt-14 text-center">
          <h1 className="title-shimmer font-[family-name:var(--font-display)] text-5xl font-bold tracking-[0.18em] drop-shadow-[0_2px_14px_rgba(212,175,55,0.4)] sm:text-6xl lg:text-7xl">
            CHESSZ
          </h1>
          <p className="mt-1 font-[family-name:var(--font-display)] text-lg font-semibold tracking-wide text-[var(--text)] sm:text-xl">
            Online Multiplayer Chess Game
          </p>
          <p className="mx-auto mt-1 max-w-md text-sm text-[var(--dim)]">
            {STANDALONE
              ? "Play against the computer in full 3D — every capture draws a sword and cuts."
              : "Enter a code and play with a friend — every capture draws a sword and cuts in 3D."}
          </p>
        </div>
      </div>

      <main className="mx-auto w-full max-w-md flex-1 px-4 pb-safe pt-3 sm:max-w-lg md:mx-0 md:w-[420px] md:flex-none md:overflow-y-auto md:border-l md:border-[var(--border)] md:px-6 md:py-8 lg:w-[460px]">
        <div className="rise-in">
          <div className="mb-5">
            <TimeControlPicker
              preset={timePreset}
              setPreset={setTimePreset}
              increment={increment}
              setIncrement={setIncrement}
            />
          </div>
          {!STANDALONE && (
          <>
          <label className="block text-sm text-[var(--dim)]" htmlFor="player-name">
            Your name
          </label>
          <input
            {...FIELDS.createRoom.name}
            id="player-name"
            className={`${inputCls} mt-1`}
            placeholder="e.g. Vivek"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />

          <div className="mt-5 space-y-3">
            <Segmented
              label="Color"
              value={color}
              onChange={setColor}
              options={[
                { value: "w", label: "White" },
                { value: "random", label: "Random" },
                { value: "b", label: "Black" },
              ]}
            />
            <button
              type="button"
              className={`${btnGold} w-full py-1 text-lg`}
              disabled={create.isPending}
              onClick={() => requireName() && create.mutate()}
            >
              {create.isPending ? "Creating room…" : "Create Room — Get a Code"}
            </button>
            <div className="flex gap-2">
              <input
                {...FIELDS.joinRoom.code}
                aria-label="Room code"
                className={`${inputCls} flex-1 text-center text-lg font-bold uppercase tracking-[0.3em]`}
                placeholder="CODE"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              />
              <button
                type="button"
                className={`${btnGhost} px-6 font-semibold`}
                disabled={join.isPending || joinCode.trim().length !== 6}
                onClick={() => requireName() && join.mutate()}
              >
                Join
              </button>
            </div>
          </div>

          <div className="my-5 flex items-center gap-3 text-xs text-[var(--dim)]">
            <span className="h-px flex-1 bg-[var(--border)]" /> or <span className="h-px flex-1 bg-[var(--border)]" />
          </div>
          </>
          )}
          {STANDALONE && (
            <p className="mb-5 rounded-xl border border-[var(--border)] bg-[var(--surface)]/85 px-4 py-3 text-center text-sm text-[var(--dim)]">
              Online rooms need a server, so this hosted copy runs the full
              game against the computer — pick a level and play.
            </p>
          )}

          <div className="space-y-3">
            <Segmented
              label="Level"
              value={difficulty}
              onChange={setDifficulty}
              options={[
                { value: "easy", label: "Easy" },
                { value: "medium", label: "Medium" },
                { value: "hard", label: "Hard" },
              ]}
            />
            <button type="button" className={`${btnGhost} w-full py-1 text-base`} onClick={() => { sounds.start(); onComputer(difficulty, timeControl); }}>
              Play vs Computer
            </button>
            <button
              type="button"
              className="w-full rounded-xl border border-[var(--accent)] bg-transparent px-4 py-1 text-base font-semibold text-[var(--accent)] transition hover:bg-[var(--accent)]/10 active:scale-[0.98]"
              onClick={onShowcase}
            >
              View Pieces — Every 3D Model One by One
            </button>
            <InstallButton />

          </div>
          {!STANDALONE && (
            <p className="mt-2 text-center text-xs text-[var(--dim)]">
              Free peer-to-peer multiplayer — create a room, share the code, play with a friend. Keep this tab open while hosting.
            </p>
          )}

          {notice && (
            <p role="status" className="mt-4 rounded-xl border border-red-900 bg-red-950/50 px-4 py-3 text-sm text-red-200">
              {notice}
            </p>
          )}
          <p className="mt-5 text-center text-xs text-[var(--dim)]">
            Drag to rotate the board, pinch to zoom, tap a piece to make your move.
          </p>
          <p className="pb-4 pt-1 text-center text-[11px] text-[var(--dim)]/70">
            Sounds: Kenney, StarNinjas &amp; isaiah658 (CC0)
          </p>
        </div>
      </main>
    </div>
  );
}

// ------------------------------------------------------------ Room game ----
function RoomGame({
  code, onLeave, musicOn, onToggleMusic,
}: { code: string; onLeave: () => void } & MusicProps) {
  const token = useMemo(playerToken, []);
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState(false);
  const [flipped, setFlipped] = useState(false);
  const [confirmResign, setConfirmResign] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [viewReset, setViewReset] = useState(0);
  const [lastReadId, setLastReadId] = useState(0);
  const [toast, setToast] = useState<ChatMessage | null>(null);
  const chatInit = useRef(false);
  const prevLastMsgId = useRef(0);

  const roomQuery = useQuery({
    queryKey: ["room", code],
    queryFn: () => api.getRoom({ code, token }),
    refetchInterval: 1500,
  });
  const room = roomQuery.data;

  const applyRoom = (updated: Room) =>
    queryClient.setQueryData(["room", code], updated);
  const onError = (e: unknown) =>
    setNotice(e instanceof Error ? e.message : "Something went wrong, please try again.");

  const moveMut = useMutation({
    mutationFn: (args: { from: number; to: number; promotion?: Promo }) =>
      api.makeMove({ code, token, ...args }),
    onSuccess: applyRoom,
    onError,
  });
  const resignMut = useMutation({
    mutationFn: () => api.resign({ code, token }),
    onSuccess: applyRoom,
    onError,
  });
  const drawMut = useMutation({
    mutationFn: () => api.offerDraw({ code, token }),
    onSuccess: applyRoom,
    onError,
  });
  const respondDrawMut = useMutation({
    mutationFn: (accept: boolean) => api.respondDraw({ code, token, accept }),
    onSuccess: applyRoom,
    onError,
  });
  const rematchMut = useMutation({
    mutationFn: () => api.rematch({ code, token }),
    onSuccess: applyRoom,
    onError,
  });
  const chatMut = useMutation({
    mutationFn: (text: string) => api.sendChatMessage({ code, token, text }),
    onSuccess: (updated) => {
      applyRoom(updated);
      sounds.chatSend();
    },
    onError,
  });

  const state = room?.state ?? initialState();
  const myColor = room?.yourColor ?? null;
  const canMove = room?.status === "playing" && myColor !== null && state.turn === myColor;
  const sel = useSelection(state, myColor, canMove, (from, to, promotion) =>
    moveMut.mutate({ from, to, promotion }),
  );
  const timeoutWinner: Color | null = (room?.result ?? "").includes("Time out — White wins")
    ? "w"
    : (room?.result ?? "").includes("Time out — Black wins")
      ? "b"
      : null;
  const roomOutcome: GameOutcome =
    room?.status !== "finished" || !myColor
      ? null
      : (room.result ?? "").startsWith("Draw")
        ? "draw"
        : timeoutWinner
          ? timeoutWinner === myColor
            ? "win"
            : "lose"
          : (room.history[room.history.length - 1] ?? "").includes("#")
          ? other(state.turn) === myColor
            ? "win"
            : "lose"
          : (room.result ?? "").startsWith(
                (myColor === "w" ? room.whiteName : room.blackName) ?? "\0",
              )
            ? "win"
            : "lose";
  useMoveSounds(room?.history ?? [], room?.status === "finished", roomOutcome);
  const roomNow = useNow(room?.status === "playing" && room?.clock.running !== null);

  const messages = room?.messages ?? [];
  const chatVisible = chatOpen;
  const unread = messages.filter(
    (m) => m.id > lastReadId && myColor !== null && m.senderColor !== myColor,
  ).length;

  // Chat bookkeeping: mark read when visible; chime + toast on new texts.
  useEffect(() => {
    if (!room) return;
    const last = messages[messages.length - 1];
    if (!chatInit.current) {
      chatInit.current = true;
      prevLastMsgId.current = last?.id ?? 0;
      setLastReadId(last?.id ?? 0);
      return;
    }
    if (last && last.id > prevLastMsgId.current) {
      const fresh = messages.filter((m) => m.id > prevLastMsgId.current);
      prevLastMsgId.current = last.id;
      const fromOpponent = fresh.filter(
        (m) => myColor !== null && m.senderColor !== myColor,
      );
      if (fromOpponent.length > 0) {
        sounds.chatReceive();
        if (!chatVisible) {
          setToast(fromOpponent[fromOpponent.length - 1] as ChatMessage);
        }
      }
    }
    if (chatVisible && last) setLastReadId(last.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, chatVisible, myColor, room?.code]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const baseOrientation: Color = myColor ?? "w";
  const orientation = flipped ? other(baseOrientation) : baseOrientation;
  const checkSquare =
    room?.check ? kingSquare(state.board, state.turn) : null;
  const opponentName = myColor
    ? myColor === "w"
      ? room?.blackName ?? null
      : room?.whiteName ?? null
    : null;

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setNotice(`The code is ${code} — share it with your friend.`);
    }
  };

  if (roomQuery.isPending) {
    return (
      <div className="flex h-dvh-safe items-center justify-center bg-[var(--bg)] text-[var(--dim)]">
        Opening room…
      </div>
    );
  }
  if (roomQuery.error || !room) {
    return (
      <div className="flex h-dvh-safe flex-col items-center justify-center gap-4 bg-[var(--bg)] p-6 text-center">
        <p className="text-red-300">
          {roomQuery.error instanceof Error ? roomQuery.error.message : "Room not found."}
        </p>
        <button type="button" className={btnGold} onClick={onLeave}>Go Back</button>
      </div>
    );
  }

  const turnName = state.turn === "w" ? room.whiteName : room.blackName;
  const statusLine =
    room.status === "waiting"
      ? "Waiting for the second player…"
      : room.status === "finished"
        ? room.result ?? "Game over."
        : canMove
          ? room.check
            ? "Check! Save your king — it's your turn."
            : "Your turn — tap a piece."
          : `${turnName ?? "The other player"}'s turn${room.check ? " — Check!" : ""}…`;

  const playerPlate = (color: Color) => {
    const name = color === "w" ? room.whiteName : room.blackName;
    const isTurn = room.status === "playing" && state.turn === color;
    const advantage = materialAdvantage(state.board, color);
    return (
      <div
        className={`flex min-w-0 flex-1 items-center gap-2 rounded-xl border px-3 py-2 transition ${
          isTurn
            ? "border-[var(--accent)] shadow-[0_0_18px_rgba(212,175,55,0.25)]"
            : "border-[var(--border)]"
        } bg-[var(--surface)]`}
      >
        <span
          className="text-2xl leading-none"
          style={{ color: color === "w" ? "#f2e6cd" : "#55555f" }}
        >
          ♚
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">
            {name ?? "Waiting…"}
            {myColor === color ? " (you)" : ""}
            {advantage > 0 && (
              <span className="ml-1.5 rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[11px] font-bold text-emerald-300">
                +{advantage}
              </span>
            )}
          </span>
          <CapturedRow board={state.board} color={color} />
        </span>
        {room.timeControl.initialMs !== null && (
          <ClockBadge clock={room.clock} color={color} now={roomNow} label={name ?? undefined} />
        )}
        {isTurn && <span className="turn-dot h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-400" aria-label="Turn" />}
      </div>
    );
  };

  return (
    <div className="relative flex h-dvh-safe flex-col overflow-hidden bg-[var(--bg)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <section className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col">
        <header className="px-3 pt-2">
          <div className="flex items-center gap-2">
            <button type="button" className={`${btnGhost} px-3`} onClick={onLeave} aria-label="Leave room">
              ←
            </button>
            <div className="min-w-0 flex-1 text-center">
              <span className="text-xs text-[var(--dim)]">Room Code</span>
              <span className="gold-text block font-[family-name:var(--font-display)] text-2xl font-bold tracking-[0.25em]">
                {code}
              </span>
            </div>
            <button type="button" className={`${btnGhost} px-3 text-sm`} onClick={copyCode}>
              {copied ? "Copied ✓" : "Copy Code"}
            </button>
          </div>
          <div className="mx-auto mt-2 flex max-w-2xl gap-2">
            {playerPlate(other(orientation))}
            {playerPlate(orientation)}
          </div>
          {room.timeControl.initialMs !== null && room.status !== "waiting" && (
            <p className="pt-1.5 text-center text-xs text-[var(--dim)]">⏰ {timeControlLabel(room.timeControl)}</p>
          )}
          <p role="status" className="py-2 text-center text-sm font-medium">
            {statusLine}
          </p>
        </header>

        <div className="relative min-h-0 flex-1">
          <ChessScene
            mode="board"
            state={state}
            orientation={orientation}
            selected={sel.selected}
            targets={sel.targets}
            lastMove={room.lastMove}
            checkSquare={checkSquare}
            interactive={canMove}
            celebrate={roomOutcome === "win"}
            viewReset={viewReset}
            onSquareTap={sel.onTap}
          />
          {sel.pendingPromo && myColor && (
            <PromotionPicker
              color={myColor}
              onCancel={() => sel.setPendingPromo(null)}
              onPick={(t) => {
                const pending = sel.pendingPromo;
                if (pending) moveMut.mutate({ from: pending.from, to: pending.to, promotion: t });
                sel.setPendingPromo(null);
                sel.setSelected(null);
              }}
            />
          )}
          {toast && !chatOpen && (
            <button
              type="button"
              onClick={() => {
                setChatOpen(true);
                setToast(null);
              }}
              className="glass chat-pop absolute inset-x-4 bottom-4 z-10 rounded-2xl px-4 py-3 text-left sm:inset-x-auto sm:right-4 sm:w-80"
            >
              <span className="block text-xs font-semibold text-[var(--accent)]">
                💬 {toast.senderName}
              </span>
              <span className="block truncate text-sm">{toast.text}</span>
            </button>
          )}
          {room.status === "waiting" && (
            <div className="glass rise-in absolute inset-x-4 bottom-4 rounded-2xl p-4 text-center sm:inset-x-auto sm:left-1/2 sm:w-96 sm:-translate-x-1/2">
              <p className="text-sm text-[var(--dim)]">Send this code to your friend — they'll enter it to join:</p>
              <p className="mt-1 text-xs text-[var(--dim)]">⏰ {timeControlLabel(room.timeControl)}{room.timeControl.initialMs !== null ? " — clock starts when your friend joins" : ""}</p>
              <p className="gold-text my-1 font-[family-name:var(--font-display)] text-4xl font-bold tracking-[0.3em]">
                {code}
              </p>
              <button type="button" className={`${btnGold} w-full`} onClick={copyCode}>
                {copied ? "Copied ✓" : "Copy Code"}
              </button>
            </div>
          )}
          {room.status === "finished" && (
            <div className="glass rise-in absolute inset-x-4 bottom-4 rounded-2xl p-4 text-center sm:inset-x-auto sm:left-1/2 sm:w-96 sm:-translate-x-1/2">
              <p className="font-[family-name:var(--font-display)] text-xl font-bold">
                {roomOutcome === "win" ? "🏆 " : ""}{room.result}
              </p>
              {room.rematchOffer && room.rematchOffer !== myColor ? (
                <p className="mt-1 text-sm text-[var(--dim)]">Your friend wants a rematch!</p>
              ) : room.rematchOffer === myColor ? (
                <p className="mt-1 text-sm text-[var(--dim)]">Rematch request sent — waiting for your friend…</p>
              ) : null}
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  className={`${btnGold} flex-1`}
                  disabled={rematchMut.isPending || room.rematchOffer === myColor}
                  onClick={() => rematchMut.mutate()}
                >
                  {room.rematchOffer && room.rematchOffer !== myColor ? "Yes, Rematch!" : "Play Rematch"}
                </button>
                <button type="button" className={`${btnGhost} flex-1`} onClick={onLeave}>
                  Home
                </button>
              </div>
            </div>
          )}
        </div>

        <footer className="mx-auto w-full max-w-3xl px-3 pb-safe pt-2">
          <MoveStrip history={room.history} />
          {room.drawOffer && room.drawOffer !== myColor && room.status === "playing" && (
            <div className="glass mt-2 flex items-center gap-2 rounded-xl px-3 py-2">
              <span className="flex-1 text-sm">Your friend offered a draw.</span>
              <button type="button" className={btnGold} onClick={() => respondDrawMut.mutate(true)}>
                Accept
              </button>
              <button type="button" className={btnGhost} onClick={() => respondDrawMut.mutate(false)}>
                Decline
              </button>
            </div>
          )}
          {notice && (
            <p role="status" className="mt-2 text-sm text-red-300">{notice}</p>
          )}
          <div className="mt-2 grid grid-cols-3 gap-2 pb-2 sm:flex sm:flex-wrap">
            <button
              type="button"
              className={`${btnGold} relative flex-1 text-sm`}
              aria-label={unread > 0 ? `Open chat, ${unread} unread messages` : "Open chat"}
              onClick={() => setChatOpen(!chatOpen)}
            >
              💬 Chat
              {unread > 0 && (
                <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1 text-[11px] font-bold text-white">
                  {unread}
                </span>
              )}
            </button>
            <button type="button" className={`${btnGhost} flex-1 text-sm`} onClick={() => setFlipped(!flipped)}>
              Flip Board
            </button>
            <button
              type="button"
              className={`${btnGhost} flex-1 text-sm`}
              onClick={() => setViewReset((v) => v + 1)}
            >
              Reset View
            </button>
            <MusicButton on={musicOn} onToggle={onToggleMusic} className="flex-1" />
            <button
              type="button"
              className={`${btnGhost} flex-1 text-sm`}
              disabled={room.status !== "playing" || room.drawOffer === myColor}
              onClick={() => drawMut.mutate()}
            >
              {room.drawOffer === myColor ? "Draw Offered ✓" : "Offer Draw"}
            </button>
            {confirmResign ? (
              <button
                type="button"
                className="flex-1 rounded-xl bg-red-700 px-4 text-sm font-semibold text-white"
                disabled={resignMut.isPending}
                onClick={() => resignMut.mutate()}
              >
                Confirm Resign?
              </button>
            ) : (
              <button
                type="button"
                className={`${btnGhost} flex-1 text-sm`}
                disabled={room.status !== "playing"}
                onClick={() => setConfirmResign(true)}
              >
                Resign
              </button>
            )}
          </div>
        </footer>
      </section>

      {chatOpen && (
        <aside
          className="glass chat-pop absolute inset-x-3 bottom-3 z-30 flex h-[52dvh] flex-col rounded-2xl sm:inset-x-auto sm:right-4 sm:top-16 sm:h-auto sm:w-[360px]"
          aria-label="Chat with your opponent"
        >
          <ChatPanel
            messages={messages}
            myColor={myColor}
            opponentName={opponentName}
            canChat={myColor !== null}
            sending={chatMut.isPending}
            onSend={(text) => chatMut.mutate(text)}
            onClose={() => setChatOpen(false)}
          />
          <div className="pb-safe sm:hidden" />
        </aside>
      )}
    </div>
  );
}

// --------------------------------------------------------- Computer game ----
function ComputerGame({
  difficulty, timeControl, onLeave, musicOn, onToggleMusic,
}: {
  difficulty: Difficulty;
  timeControl: TimeControl;
  onLeave: () => void;
} & MusicProps) {
  const [state, setState] = useState<GameState>(initialState);
  const [history, setHistory] = useState<string[]>([]);
  const [lastMove, setLastMove] = useState<{ from: number; to: number } | null>(null);
  const [playerColor, setPlayerColor] = useState<Color>("w");
  const [flipped, setFlipped] = useState(false);
  const [viewReset, setViewReset] = useState(0);
  const [hint, setHint] = useState<{ from: number; to: number; san: string } | null>(null);
  const oc = outcome(state);
  // Chess clock (starts at game start, White counting first).
  const [clock, setClock] = useState<ClockState>(() => freshClock(timeControl));
  const [timeoutWinner, setTimeoutWinner] = useState<Color | null>(null);
  const finished = oc.kind !== "playing" || timeoutWinner !== null;
  const canMove = !finished && state.turn === playerColor;
  const clockNow = useNow(!finished && clock.running !== null);

  // Flag fall: side to move hits zero -> game over on time.
  useEffect(() => {
    if (finished || clock.running === null) return;
    const ms = remainingMs(clock, clock.running, clockNow);
    if (ms !== null && ms <= 0) {
      const flagged = clock.running;
      setClock((c) => ({
        ...stoppedClock(c),
        whiteMs: flagged === "w" ? 0 : c.whiteMs,
        blackMs: flagged === "b" ? 0 : c.blackMs,
      }));
      setTimeoutWinner(other(flagged));
      sounds.checkmate();
    }
  }, [clock, clockNow, finished]);

  const play = (move: Move) => {
    if (timeoutWinner !== null) return;
    const mover = state.turn;
    if (timeControl.initialMs !== null) {
      const remaining = remainingMs(clock, mover);
      if (remaining !== null && remaining <= 0) {
        // Flagged before completing the move — move does not count.
        setClock((c) => ({
          ...stoppedClock(c),
          whiteMs: mover === "w" ? 0 : c.whiteMs,
          blackMs: mover === "b" ? 0 : c.blackMs,
        }));
        setTimeoutWinner(other(mover));
        return;
      }
      const next = applyMove(state, move).state;
      const nextOc = outcome(next);
      setClock({
        whiteMs: mover === "w" ? (remaining ?? 0) + timeControl.incrementMs : clock.whiteMs,
        blackMs: mover === "b" ? (remaining ?? 0) + timeControl.incrementMs : clock.blackMs,
        running: nextOc.kind === "playing" ? next.turn : null,
        updatedAt: nextOc.kind === "playing" ? Date.now() : null,
      });
    }
    setHistory((h) => [...h, toSan(state, move)]);
    setState(applyMove(state, move).state);
    setLastMove({ from: move.from, to: move.to });
    setHint(null);
  };
  const sel = useSelection(state, playerColor, canMove, (from, to, promotion) => {
    const move = findLegalMove(state, from, to, promotion);
    if (move) play(move);
  });
  const computerOutcome: GameOutcome = !finished
    ? null
    : timeoutWinner !== null
      ? timeoutWinner === playerColor
        ? "win"
        : "lose"
      : oc.kind === "checkmate"
      ? oc.winner === playerColor
        ? "win"
        : "lose"
      : "draw";
  useMoveSounds(history, finished, computerOutcome);

  useEffect(() => {
    if (finished || state.turn === playerColor) return;
    const timer = window.setTimeout(() => {
      const move = bestMove(state, difficulty);
      if (move) play(move);
    }, 750);
    return () => window.clearTimeout(timer);
  }, [state, playerColor, difficulty, finished]);

  const restart = (color: Color) => {
    setPlayerColor(color);
    setState(initialState());
    setHistory([]);
    setLastMove(null);
    setHint(null);
    setClock(freshClock(timeControl));
    setTimeoutWinner(null);
    sel.setSelected(null);
  };

  const showHint = () => {
    if (!canMove) return;
    const move = bestMove(state, "hard");
    if (!move) return;
    setHint({ from: move.from, to: move.to, san: toSan(state, move) });
    sel.setSelected(move.from);
    sounds.select();
  };

  const orientation = flipped ? other(playerColor) : playerColor;
  const resultText =
    timeoutWinner !== null
      ? `⏰ Time out — ${timeoutWinner === "w" ? "White" : "Black"} wins${timeoutWinner === playerColor ? " — You won! 🎉" : ""}`
      : oc.kind === "checkmate"
      ? oc.winner === playerColor
        ? "You won — Checkmate! 🎉"
        : "Computer won — Checkmate."
      : oc.kind === "stalemate"
        ? "Draw — Stalemate."
        : oc.kind === "draw"
          ? `Draw — ${oc.reason}.`
          : null;
  const statusLine = finished
    ? resultText
    : canMove
      ? inCheck(state, playerColor)
        ? "Check! Save your king."
        : hint
          ? `Hint: try ${hint.san}`
          : "Your turn."
      : "Computer is thinking…";
  const advantage = materialAdvantage(state.board, playerColor);

  const controls = (
    <>
      <button type="button" className={`${btnGhost} flex-1 text-sm`} onClick={() => restart(playerColor)}>
        New Game
      </button>
      <button type="button" className={`${btnGhost} flex-1 text-sm`} onClick={() => restart(other(playerColor))}>
        Swap Colors
      </button>
      <button
        type="button"
        className={`${btnGold} flex-1 text-sm`}
        disabled={!canMove}
        onClick={showHint}
      >
        💡 Hint
      </button>
      <button type="button" className={`${btnGhost} flex-1 text-sm`} onClick={() => setFlipped(!flipped)}>
        Flip Board
      </button>
      <button type="button" className={`${btnGhost} flex-1 text-sm`} onClick={() => setViewReset((v) => v + 1)}>
        Reset View
      </button>
      <MusicButton on={musicOn} onToggle={onToggleMusic} className="flex-1" />
    </>
  );

  return (
    <div className="flex h-dvh-safe flex-col overflow-hidden bg-[var(--bg)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <section className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col">
        <header className="flex items-center gap-2 px-3 pt-2">
          <button type="button" className={`${btnGhost} px-3`} onClick={onLeave} aria-label="Back">
            ←
          </button>
          <p role="status" className="flex-1 text-center text-base font-medium">{statusLine}</p>
          <span className="rounded-full border border-[var(--accent)]/60 px-3 py-1 text-xs font-semibold text-[var(--accent)]">
            {difficulty === "easy" ? "Easy" : difficulty === "medium" ? "Medium" : "Hard"}
            {timeControl.initialMs !== null ? ` · ⏰ ${timeControlLabel(timeControl)}` : ""}
          </span>
        </header>
        <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-2 px-4 pt-2 text-sm">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate">Computer</span>
            <CapturedRow board={state.board} color={other(playerColor)} />
            {timeControl.initialMs !== null && (
              <ClockBadge clock={clock} color={other(playerColor)} now={clockNow} label="Computer" />
            )}
          </span>
          <span className="flex min-w-0 items-center gap-2">
            {timeControl.initialMs !== null && (
              <ClockBadge clock={clock} color={playerColor} now={clockNow} label="Your" />
            )}
            <span>You</span>
            <CapturedRow board={state.board} color={playerColor} />
            {advantage > 0 && <span className="font-bold text-emerald-300">+{advantage}</span>}
          </span>
        </div>

        <div className="relative min-h-0 flex-1">
          <ChessScene
            mode="board"
            state={state}
            orientation={orientation}
            selected={sel.selected}
            targets={sel.targets}
            lastMove={lastMove}
            checkSquare={!finished && inCheck(state, state.turn) ? kingSquare(state.board, state.turn) : null}
            interactive={canMove}
            celebrate={computerOutcome === "win"}
            hintMove={hint}
            viewReset={viewReset}
            onSquareTap={sel.onTap}
          />
          {sel.pendingPromo && (
            <PromotionPicker
              color={playerColor}
              onCancel={() => sel.setPendingPromo(null)}
              onPick={(t) => {
                const pending = sel.pendingPromo;
                const move = pending ? findLegalMove(state, pending.from, pending.to, t) : null;
                if (move) play(move);
                sel.setPendingPromo(null);
                sel.setSelected(null);
              }}
            />
          )}
          {finished && (
            <div className="glass rise-in absolute inset-x-4 bottom-4 rounded-2xl p-4 text-center sm:inset-x-auto sm:left-1/2 sm:w-96 sm:-translate-x-1/2">
              <p className="font-[family-name:var(--font-display)] text-xl font-bold">
                {computerOutcome === "win" ? "🏆 " : ""}{resultText}
              </p>
              <button type="button" className={`${btnGold} mt-3 w-full`} onClick={() => restart(other(playerColor))}>
                Play Again (Swap Colors)
              </button>
            </div>
          )}
        </div>

        <footer className="mx-auto w-full max-w-3xl px-3 pb-safe pt-2">
          <MoveStrip history={history} />
          <div className="mt-2 grid grid-cols-3 gap-2 pb-2 sm:flex sm:flex-wrap">{controls}</div>
        </footer>
      </section>

    </div>
  );
}

// -------------------------------------------------------------- Showcase ----
const SHOWCASE_ORDER: PieceType[] = ["k", "q", "r", "b", "n", "p"];
function Showcase({
  onLeave, musicOn, onToggleMusic,
}: { onLeave: () => void } & MusicProps) {
  const [index, setIndex] = useState(0);
  const [color, setColor] = useState<Color>("w");
  const [anim, setAnim] = useState<ShowcaseAnim | null>(null);
  const [autoRotate, setAutoRotate] = useState(true);
  const piece = SHOWCASE_ORDER[index] as PieceType;
  const info = PIECE_INFO[piece];

  const fire = (type: ShowcaseAnim["type"]) => {
    setAnim({ type, nonce: Date.now() });
    if (type === "capture") {
      window.setTimeout(
        () => (piece === "q" ? sounds.queenCapture() : sounds.capture()),
        760,
      );
    } else if (type === "move") sounds.move();
    else sounds.select();
  };

  return (
    <div className="flex h-dvh-safe flex-col overflow-hidden bg-[var(--bg)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-2 px-3 pt-2">
          <button type="button" className={`${btnGhost} px-3`} onClick={onLeave} aria-label="Back">
            ←
          </button>
          <div className="flex-1 text-center">
            <h2 className="gold-text font-[family-name:var(--font-display)] text-2xl font-bold sm:text-3xl">
              {info.name}
            </h2>
            <p className="text-xs text-[var(--dim)]">
              Piece {index + 1} / {SHOWCASE_ORDER.length} — drag to rotate, pinch to zoom
            </p>
          </div>
          <button
            type="button"
            className={`${btnGhost} px-3 text-sm`}
            aria-pressed={autoRotate}
            onClick={() => setAutoRotate(!autoRotate)}
          >
            {autoRotate ? "Rotating ✓" : "Rotate"}
          </button>
        </header>

        <div className="relative min-h-0 flex-1">
          <ChessScene mode="showcase" piece={piece} color={color} anim={anim} autoRotate={autoRotate} />
          <button
            type="button"
            aria-label="Previous piece"
            className="glass absolute left-3 top-1/2 h-12 w-12 -translate-y-1/2 rounded-full text-xl transition active:scale-95"
            onClick={() => setIndex((index + SHOWCASE_ORDER.length - 1) % SHOWCASE_ORDER.length)}
          >
            ‹
          </button>
          <button
            type="button"
            aria-label="Next piece"
            className="glass absolute right-3 top-1/2 h-12 w-12 -translate-y-1/2 rounded-full text-xl transition active:scale-95"
            onClick={() => setIndex((index + 1) % SHOWCASE_ORDER.length)}
          >
            ›
          </button>
        </div>
      </section>

      <div className="glass mx-auto w-full max-w-2xl shrink-0 border-t px-4 pb-safe pt-3">
        <div className="flex justify-center gap-2">
          {SHOWCASE_ORDER.map((t, i) => (
            <button
              key={t}
              type="button"
              aria-label={PIECE_INFO[t].name}
              aria-pressed={i === index}
              onClick={() => setIndex(i)}
              className={`h-11 w-11 rounded-xl border text-2xl leading-none transition active:scale-95 ${
                i === index
                  ? "border-[var(--accent)] bg-[var(--surface)] shadow-[0_0_16px_rgba(212,175,55,0.35)]"
                  : "border-[var(--border)] bg-[var(--surface)]/60 opacity-60 hover:opacity-100"
              }`}
              style={{ color: color === "w" ? "#f2e6cd" : "#77777f" }}
            >
              {GLYPH[t]}
            </button>
          ))}
        </div>
        <p className="mx-auto mt-3 max-w-md text-center text-sm text-[var(--dim)]">{info.move}</p>
        <div className="mx-auto mt-3 w-full max-w-md">
          <Segmented
            label="Color"
            value={color}
            onChange={setColor}
            options={[
              { value: "w", label: "White (Ivory)" },
              { value: "b", label: "Black (Obsidian)" },
            ]}
          />
        </div>
        <div className="mx-auto mt-3 flex w-full max-w-md flex-wrap gap-2 pb-3">
          <button type="button" className={`${btnGhost} flex-1 text-sm`} onClick={() => fire("select")}>
            Select Animation
          </button>
          <button type="button" className={`${btnGhost} flex-1 text-sm`} onClick={() => fire("move")}>
            Move Animation
          </button>
          <button type="button" className={`${btnGold} flex-1 text-sm`} onClick={() => fire("capture")}>
            ⚔️ Sword Capture
          </button>
          <MusicButton on={musicOn} onToggle={onToggleMusic} className="flex-1" />
        </div>
      </div>
    </div>
  );
}

export function App() {
  const [screen, setScreen] = useState<Screen>({ kind: "home" });
  const [name, setNameState] = useState(() => localStorage.getItem("chess3d-name") ?? "");
  const [difficulty, setDifficulty] = useState<Difficulty>("medium");
  const [timeControl, setTimeControl] = useState<TimeControl>({ initialMs: null, incrementMs: 0 });
  const setName = (n: string) => {
    setNameState(n);
    localStorage.setItem("chess3d-name", n);
  };
  const [musicOn, setMusicOn] = useState(
    () => localStorage.getItem("chessz-music") !== "off",
  );
  // Browsers only allow audio after a tap: start the music on the first one.
  useEffect(() => {
    if (!musicOn) {
      music.stop();
      return;
    }
    const kick = () => music.start();
    window.addEventListener("pointerdown", kick);
    music.start();
    return () => window.removeEventListener("pointerdown", kick);
  }, [musicOn]);
  const toggleMusic = () => {
    const next = !musicOn;
    setMusicOn(next);
    localStorage.setItem("chessz-music", next ? "on" : "off");
    if (next) music.start();
    else music.stop();
  };
  const musicProps: MusicProps = { musicOn, onToggleMusic: toggleMusic };

  switch (screen.kind) {
    case "room":
      return (
        <RoomGame
          code={screen.code}
          onLeave={() => setScreen({ kind: "home" })}
          {...musicProps}
        />
      );
    case "computer":
      return (
        <ComputerGame
          difficulty={difficulty}
          timeControl={timeControl}
          onLeave={() => setScreen({ kind: "home" })}
          {...musicProps}
        />
      );
    case "showcase":
      return <Showcase onLeave={() => setScreen({ kind: "home" })} {...musicProps} />;
    default:
      return (
        <Home
          name={name}
          setName={setName}
          onRoom={(code) => setScreen({ kind: "room", code })}
          onComputer={(d, tc) => {
            setDifficulty(d);
            setTimeControl(tc);
            setScreen({ kind: "computer" });
          }}
          onShowcase={() => setScreen({ kind: "showcase" })}
          {...musicProps}
        />
      );
  }
}
