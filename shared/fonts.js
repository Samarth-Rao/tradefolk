// ============================================================================
//  FONTS — the single place every font on the site comes from.
//
//  TEXT says which font each kind of text uses. Change a line and that kind of
//  text changes everywhere. The first font in a line is used; the next ones
//  fill in where it can't: letters it lacks, languages it doesn't cover, or
//  its file not being there. Restart the server (the local one does that by
//  itself) and reload the page after editing.
// ============================================================================

export const TEXT = {
  title: ['Alegreya', 'Grenze'], //    the game's name on the hanging sign
  heading: ['Alegreya', 'Grenze'], //  headings on sheets and the table
  button: ['Alegreya', 'Grenze'], //   buttons, signs, tabs and the room code
  body: ['Alegreya', 'Caudex'], //     everything you read: rules, settings, messages, names
  input: ['Alegreya', 'Caudex'], //    what you type, and menus
  log: ['Alegreya', 'Caudex'], //      the game log and the chat
  number: ['Alegreya', 'Caudex'], //   numbers on the board, harbors, cards and dice
};

// The fonts to choose from. To add one: put its file in public/fonts and describe it here.
//   files      [file, weights, characters it has (if the font comes in several files)]. A font without a bold: '400' lets the browser thicken it, '100 900' keeps it as it is
//              (Ringbearer needs that: thickened, some of its letters turn hollow).
//   scale      makes a font that looks small or large at the same size match the others (1 = as it is)
//   languages  leave out if it has the letters of all of them (Chinese and Japanese always use the device's own)
//   range      only use it for these characters
//   personal   its licence allows private use only: keep its file out of git, so the public site does without it
export const FONTS = {
  Alegreya: { files: [ // open licence (OFL): fine on the public site
    ['alegreya-latin.woff2', '400 900', 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD'],
    ['alegreya-latin-ext.woff2', '400 900', 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF'],
    ['alegreya-cyrillic.woff2', '400 900', 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116'],
  ] },
  Grenze: { files: [['grenze.woff2', '100 900']] },
  Caudex: { files: [['caudex-400.woff2', '400'], ['caudex-700.woff2', '700']] },
  // Vinque (c) Typodermic Fonts: the free licence is for desktop use, a website needs their web licence.
  Vinque: { files: [['vinque.otf', '400']], personal: true },
  // Ringbearer (c) 2002 Pete Klassen, after the film logo: private use only. It draws extra letters in place of (c), (r) and accents.
  Ringbearer: { files: [['ringbearer.ttf', '100 900']], scale: 1, languages: ['en'], range: 'U+20-7E,U+2013-2014,U+2018-201D', personal: true },
  'Cup and Talon': { files: [['cup-and-talon.ttf', '400']], scale: 1.14, languages: ['en'], personal: true }, // (c) 2003 S. John Ross; ask him before public use
};

const KIND = { woff2: 'woff2', ttf: 'truetype', otf: 'opentype' };
const REST = 'Georgia, serif';
// The style sheet for all of it. has(file) says whether a font file is there.
export function fontCss(has, text = TEXT, fonts = FONTS) {
  const there = (n) => fonts[n] && fonts[n].files.every(([f]) => has(f));
  const used = [...new Set(Object.values(text).flat())].filter(there);
  const faces = used.flatMap((n) => fonts[n].files.map(([f, weight, range = fonts[n].range]) =>
    `@font-face{font-family:'${n}';src:url(/fonts/${f}) format('${KIND[f.split('.').pop()]}');font-weight:${weight};font-display:swap${fonts[n].scale && fonts[n].scale !== 1 ? `;size-adjust:${Math.round(fonts[n].scale * 100)}%` : ''}${range ? `;unicode-range:${range}` : ''}}`));
  const vars = (ok) => Object.entries(text).map(([k, list]) => `--font-${k}:${[...list.filter((n) => there(n) && ok(n)).map((n) => `'${n}'`), REST].join(',')}`).join(';');
  const langs = [...new Set(used.flatMap((n) => fonts[n].languages || []))];
  return [...faces, `:root{${vars((n) => !fonts[n].languages)}}`,
    ...langs.map((l) => `:root:lang(${l}){${vars((n) => !fonts[n].languages || fonts[n].languages.includes(l))}}`)].join('\n');
}
// The files the first screen needs, for the page to ask for early.
export const firstFonts = (has, text = TEXT, fonts = FONTS) => [...new Set([text.button, text.body].map((list) => list.find((n) => fonts[n] && fonts[n].files.every(([f]) => has(f)))).filter(Boolean))].map((n) => fonts[n].files[0][0]);
