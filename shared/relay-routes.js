// The desk routes a phone deck may use through BeerMat Online's relay (POST /v1/relay/:keyId/command): BeerMat Online
// queues only these, and the laptop carries out only these. One list for both, so a route added for the deck works
// relayed too (1.2.0's Show on TV was missing from Online's copy).
export const RELAY_ROUTES = new Set([
  // Running the questions, marking, the board and the recap.
  'send', 'close', 'reveal', 'next', 'back', 'mark', 'buzz', 'board', 'recap', 'pause', 'resume', 'deck-command', 'var', 'spotlight', 'settings', 'logout',
  // The phone's Tools and the rest of running the room: wheels, countdown, Fast Track, a question on the fly, bingo
  // calls, the waiting room, photos and score corrections.
  'wheel', 'timer', 'fasttrack', 'fly', 'fly/answer', 'bingo-verdict', 'sudden-death', 'admit', 'team', 'adjust',
]);
