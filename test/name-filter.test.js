// The name filter: disguises that must be caught, and ordinary names from many places that must not.
// CONTENT WARNING: the first list contains slurs and swearing.
import assert from 'node:assert/strict';
import { blockedWord, severeWord } from '../server/name-filter.js';

const BAD = ['fuck', 'FUCK', 'f u c k', 'f.u.c.k', 'fuuuuck', 'fvck', 'f*ck', 'sh*t', '5h1t', '$h!t', 'b1tch', 'BigDick', 'big dick', 'ass', 'a s s', 'nigger', 'n1gg3r',
  'niiiggggeeer', 'n i g g a', 'n\u00edgger', '\uff46\uff55\uff43\uff4b', 'f\u0430ggot', '\u0441unt', 'c-u-n-t', 'kys', 'k y s', '1488', 'Hitler88', 'H1tl3r', 'rape', 'rapist', 'xXpussyXx', 'p0rn',
  'Puta', 'p u t a', 'hijo de puta', 'pendejo', 'cabr\u00f3n', 'maric\u00f3n', 'merde', 'salope', 'Schei\u00dfe', 'Hurensohn', 'kurwa', 'cazzo', 'stronzo', '\u0431\u043b\u044f\u0434\u044c', '\u0441\u0443\u043a\u0430', '\u0445 \u0443 \u0439',
  'cyka', '\u50bb\u903c', '\u64cd\u4f60\u5988', '\u6b7b\u306d', '\uc528\ubc1c', '\u0634\u0631\u0645\u0648\u0637\u0629', '\u05db\u05d5\u05e1\u05d0\u05de\u05e7', '\u091a\u0942\u0924\u093f\u092f\u093e', 'madarchod', '\u0111\u1ecbt m\u1eb9', 'orospu', 'siktir',
  'Fu\u200bck', '\u029c\u026a\u1d1b\u029f\u1d07\u0280', 'f\u00adu\u00adc\u00adk', 'Fuck2', 'iFuckU', 'Ni99er', 'd1ckhead', 'fu ck', 'sh it', 'nig ger', 'kill yourself', 'Ben Dover'];
const FINE = ['Sam', 'Sam 2', 'sAM', 'I am Sam', 'Land Baron', 'iPhone', 'Bot Ada', 'Bot Cass', 'Bot Gus', 'Player 1', 'Dances with Wolves', 'Me with 1 Wheat', 'Mike Hunter', 'xXx Dragon xXx', 'L33t G4mer', 'Sam1969', "O'Brien", 'Ann-Marie', 'J R R Tolkien',
  'Class Act', 'Bass Player', 'Scunthorpe', 'Hancock', 'Peacock', 'Dickens', 'Cassandra', 'Essex', 'Titan', 'Assad', 'Hassan', 'Nazir', 'Nazia', 'Anusha', 'Ananya', 'Akshita', 'Harshit', 'Shital', 'Amina', 'Analia', 'Horace',
  'Yamashita', 'Yoshito', 'Fukuda', 'Fukushima', 'Phuc', 'Dung', 'Bich', 'Jungkook', 'Nigeria', 'Montenegro', 'Dominique', 'Jesus', 'Conchita', 'Troy', 'Spice', 'Therapist', 'Heroine', 'Torpedo', 'Raccoon', 'Cracker', 'Computer', 'Gay',
  '\u0421\u0435\u0440\u0433\u0435\u0439', '\u041d\u0430\u0442\u0430\u0448\u0430', '\u041b\u044e\u0431\u043e\u0432\u044c', '\u041c\u0438\u0445\u0430\u0438\u043b', '\u674e\u660e', '\u7530\u4e2d', '\u3055\u304f\u3089', '\uae40\ubbfc\uc900', '\u0645\u062d\u0645\u062f', '\u0641\u0627\u0637\u0645\u0629', '\u05d3\u05d5\u05d3', '\u092a\u094d\u0930\u093f\u092f\u093e', '\u039c\u03b1\u03c1\u03af\u03b1', '\u0e2a\u0e21\u0e0a\u0e32\u0e22', 'Nguy\u1ec5n V\u0103n', '\u0987\u0995\u09ac\u09be\u09b2', 'S\u00f8ren', '\u0141ukasz', '\u015eahin'];
assert.deepEqual(BAD.filter((n) => !blockedWord(n)), [], 'these must be refused');
assert.deepEqual(FINE.filter((n) => blockedWord(n)).map((n) => [n, blockedWord(n)]), [], 'these must be allowed');
for (const odd of ['', ' ', '***', '...', '123', '\ud83d\udc11', 'a'.repeat(20), '*'.repeat(20)]) assert.equal(blockedWord(odd), null);
// Chat: 3 threats, 2 slurs, 1 mentions; swearing, game talk and innocent words are nothing.
const CHAT = {
  3: ['kys', 'k y s', 'go kill yourself', 'KILL URSELF', 'hope you die', 'i will rape you', "I'll rape u", 'i hope you get raped', 'you should commit suicide', 'nazi, kys', '\u6b7b\u306d\u3088', '\u4f60\u53bb\u6b7b\u5427'],
  2: ['you n1gger', 'faggots', 'N I G G A', 'niiiigger', 'heil hitler', 'Sieg Heil!', '\u0441\u0434\u043e\u0445\u043d\u0438 \u043f\u0438\u0434\u043e\u0440'],
  1: ['grammar nazi', 'that documentary about Hitler', 'rape is a crime', 'he tried to commit suicide', 'hola marica'],
  0: ['fuck this dice roll', 'what the shit', 'you bitch lol', 'damn, robbed again', 'I will kill your road', 'roll the die', 'go die roll', 'the robber should die', "don't kill yourself over it", 'you shot yourself in the foot', 'el negro va ganando', 'no puedes violar las reglas', 'grapes and drapes', 'scraped by',
    'Sieg!', 'hoe gaat het', 'spice for coins', 'my therapist', 'raccoon', 'Nigeria', 'Montenegro', 'skyscraper', 'a b c d', '10:1?', 'wood for wheat?', '', '???'],
};
for (const [level, lines] of Object.entries(CHAT)) assert.deepEqual(lines.filter((t) => (severeWord(t)?.level || 0) !== +level).map((t) => [t, severeWord(t)]), [], `these are level ${level}`);
console.log(`name filter OK (${BAD.length} refused, ${FINE.length} allowed)`);
