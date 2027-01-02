# CHESSZ — Full Game Code

A fully 3D chess game: detailed piece models, sword-draw capture
animations, action sounds, background music, a computer opponent
(Easy / Medium / Hard) and a piece showcase. Built with React,
Three.js and Tailwind CSS.

## What's in this ZIP

- `index.html` + `assets/` — the ready-to-host game. Upload these and
  the game is live; no build step needed.
- `source/` — the complete source code:
  - `source/client/` — the game UI (board, 3D pieces in
    `src/three/`, sounds in `src/assets/sfx/`, computer opponent in
    `src/ai.ts`)
  - `source/server/src/chess.ts` — the full chess engine (legal moves,
    check, checkmate, castling, en passant, promotion)
  - `source/server/src/actions.ts` + `schema.ts` — the online
    multiplayer room server (create/join by code, moves, chat)
- `README.md` — this file.

## Host it on GitHub Pages (free)

1. Unzip this file.
2. On GitHub, create a new repository (for example `chessz`).
3. Upload the **contents** of the unzipped folder to the repository —
   `index.html` must sit at the top level of the repo (the `source/`
   folder can be uploaded too, or left out; it is not needed to play).
   Easiest: on the repo page choose **Add file → Upload files**, drag
   everything in, and commit. (GitHub's web upload accepts up to 100
   files at a time; this package is well under that.)
4. In the repo go to **Settings → Pages**.
5. Under **Build and deployment**, choose **Deploy from a branch**,
   branch `main`, folder `/ (root)`, then **Save**.
6. Wait 1–2 minutes. Your game is live at
   `https://<your-username>.github.io/<repo-name>/`

Any other static host works the same way (Netlify, Vercel, Cloudflare
Pages): publish the folder containing `index.html`.

## Online multiplayer — free, no server (PeerJS / WebRTC)

Create Room / Join with a code / in-room chat all work on the static
GitHub Pages copy, with no backend and no cost:

- The host's browser registers the room code on the free public PeerJS
  broker (signalling only) and acts as the authoritative game host —
  it validates every move with the shared chess engine in
  `source/server/src/chess.ts` and pushes updates to the guest over a
  direct WebRTC data channel (`source/client/src/api.ts`).
- The guest just enters the 6-letter code; no account needed.
- Trade-off of serverless P2P: **the host must keep the game tab open**
  while playing. If the guest disconnects, re-joining with the same
  code from the same browser restores their seat.
- Also works as before: Play vs Computer (3 levels), View Pieces
  showcase, 3D board with rotate/zoom, sword captures, sounds, music.

## Play it on your own computer

Opening `index.html` directly as a file will not work (browsers block
module scripts from `file://`). Serve the folder instead, for example:

```
cd CHESSZ
python3 -m http.server 8000
```

then open http://localhost:8000

## Rebuild from source

Requires [Bun](https://bun.sh):

```
cd source
bun install
bun run build
```

This produces `source/dist/` — the same static site as the ZIP root.

## Sound credits

All sounds are free CC0 recordings: sword swings/clashes by StarNinjas,
RPG effects by Kenney, background music loop by isaiah658
(via OpenGameArt).

## Install as an app (PWA) + chess clock

- Open the game in Chrome and tap **📲 Install App** on the home screen
  (or browser menu ⋮ → Install app) to add CHESSZ to your home screen
  as a light standalone app. On iPhone Safari: Share ⬆️ → Add to Home
  Screen. A service worker caches the game for fast repeat loads.
- **Timer:** pick No timer / 1 / 3 / 5 / 10 / 15 / 30 minutes per player
  (plus optional +2s/+5s increment) on the home screen before starting.
  It applies to Play vs Computer and to a room you create (your friend
  sees the same clocks; the host's clock is authoritative). The clock
  starts when the game starts, only the side to move counts down, it
  turns red under 30 seconds, and running out of time loses the game.
