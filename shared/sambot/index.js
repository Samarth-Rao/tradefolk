// SamBot, the learned bot, ships separately from the public game. With this stand-in the game offers
// its Classic bots: shared/bot.js shows no SamBot levels when SAM_LEVELS is empty.
export const SAM_LEVELS = [];
export function samAction() { return undefined; }
export function samStart() { return { act: undefined, done: true, step: () => true }; }
