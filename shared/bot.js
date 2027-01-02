// Every bot: the Classic ones and the lists of levels (bot-classic.js) with SamBot (sambot/) plugged in.
// Tests, tools and the server's bot worker use this. The page and the server's main thread take bot-classic.js, which is
// small, and load this only when a SamBot level plays.
import { samStart } from './sambot/index.js';
import { useSam } from './bot-classic.js';

useSam(samStart);
export * from './bot-classic.js';
export { samNotes, samRecall } from './sambot/index.js'; // its memory of a game, for a bot in another process
