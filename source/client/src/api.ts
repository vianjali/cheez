// Standalone build: there is no server, so online rooms are unavailable.
// The full multiplayer server code is in ../../server/src/ (actions.ts) —
// host it on a backend and point these calls at it to enable rooms.

const unavailable = async (): Promise<never> => {
  throw new Error(
    "Online rooms need a server. This hosted copy supports Play vs Computer and View Pieces.",
  );
};

export const api = {
  createRoom: unavailable,
  joinRoom: unavailable,
  getRoom: unavailable,
  makeMove: unavailable,
  resign: unavailable,
  offerDraw: unavailable,
  respondDraw: unavailable,
  rematch: unavailable,
  sendChatMessage: unavailable,
};
