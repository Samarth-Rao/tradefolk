// The most this server does for everybody together, whatever the limits per address say (server/security.js).
// Past it, new visitors get a short "full" answer, while people at a table go on until twice as much.
// It protects whoever pays for the hosting: this site expects tens of people at once, not thousands.
const GB = 1e9;

/** A bucket: `burst` at once, then one every `per` ms. */
export function bucket(burst, per, now = Date.now) {
  let tokens = burst, t = now();
  return () => { const n = now(); tokens = Math.min(burst, tokens + (n - t) / per); t = n; if (tokens < 1) return false; tokens--; return true; };
}

export function createGuard({ env = process.env, now = Date.now, log = console.error } = {}) {
  const dayMax = (Number(env.MAX_GB_PER_DAY) || 5) * GB, maxPeople = Number(env.MAX_PLAYERS) || 400;
  const visits = bucket(3000, 1000 / 150, now), all = bucket(6000, 1000 / 400, now); // 150 and 400 requests a second
  const newRoom = bucket(80, 20e3, now), newProfile = bucket(100, 30e3, now);
  const polite = bucket(200, 20, now); // answers to those turned away, 50 a second; the rest are cut off without one
  let day = '', bytes = 0, requests = 0, refused = 0, people = 0;
  const today = () => { const d = new Date(now()).toISOString().slice(0, 10); if (d !== day) { day = d; bytes = requests = refused = 0; } };
  // One line in the log for each reason, at most every ten minutes.
  const told = new Map();
  const no = (why) => { refused++; if (now() - (told.get(why) ?? -1e15) > 6e5) { told.set(why, now()); log(`guard: ${why}, turning visitors away`); } return true; };

  /** True when this request must be turned away. playing: it belongs to a table that exists. */
  function full(playing) {
    today(); requests++;
    if (bytes > dayMax * (playing ? 2 : 1)) return no(`more than ${dayMax * (playing ? 2 : 1) / GB} GB sent today`);
    if ((!playing && !visits()) || !all()) return no( // visitors first: those turned away must not use up what tables need
      'too many requests a second');
    return false;
  }
  /** Counts what is sent on this request's connection. Long streams are counted while they run (see tick). */
  const open = new Set();
  const count = (s) => { today(); const n = s.bytesWritten || 0; bytes += Math.max(0, n - (s.guardSent || 0)); s.guardSent = n; };
  function watch(res) { const s = res.socket; if (!s) return; open.add(s); res.on('close', () => { count(s); open.delete(s); }); }
  const timer = setInterval(() => { for (const s of open) count(s); }, 10e3); timer.unref?.();

  return {
    full, watch, newRoom, newProfile, polite,
    /** A place for one live connection. Onlookers are turned away first. */
    enter(seated) { if (people >= maxPeople * (seated ? 1.5 : 1)) { no('too many people at once'); return false; } people++; return true; },
    leave() { people = Math.max(0, people - 1); },
    wait: () => (today(), bytes > dayMax ? Math.ceil((864e5 - (now() % 864e5)) / 1000) : 60), // seconds until it may be worth another try
    report() { today(); return { requests, refused, people, maxPeople, mb: Math.round(bytes / 1e6), maxMb: Math.round(dayMax / 1e6) }; },
    close() { clearInterval(timer); },
  };
}

/** Rooms to forget when the server is full: nobody is there, and no two people share them. Oldest first. */
export function spareRooms(rooms, here, now = Date.now()) {
  return [...rooms.values()].filter((r) => !here(r) && !r.kept && (!r.game ? now - r.updated > 10 * 60e3
    : r.game.phase === 'over' ? now - r.updated > 60 * 60e3
      : now - r.updated > 60 * 60e3 && r.seats.filter((s) => !s.isBot || s.botFor).length < 2)).sort((a, b) => a.updated - b.updated);
}
