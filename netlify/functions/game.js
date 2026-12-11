// DugoutIQ — live game relay for the spectator (view-only) link,
// plus an optional PUBLIC scores-only index for the games hub.
//
// POST { code, snap, list? }
//   - stores the full snapshot under `code` (private spectator view)
//   - if list === true:  writes a trimmed, team-names+score-only entry to the
//                         public index (NO player names ever)
//   - if list === false: removes that code from the public index (unlist)
// GET  ?code=XXXX  -> latest snapshot for that code (private view)
// GET  ?list=1     -> array of public scores-only entries (the hub)

const json = (statusCode, body) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body),
});

const PUBLIC_TTL = 6 * 60 * 60 * 1000;            // undated entries: 6h since last push
// Dated entries drop off the hub 2 days after the game. An upcoming game has a
// future date, so schedules posted weeks ahead are unaffected — only the result
// ages out. Change this one number to change how long results stay up.
const EVENT_TTL = 2 * 24 * 60 * 60 * 1000;        // dated entries: 2 days after the game date
const FUTURE_CAP = 60 * 24 * 60 * 60 * 1000;      // ignore dates more than ~2 months out

// When does an entry stop being listed?
//   Dated (a fixture or a played game): 5 days after the DATE OF THE GAME, so a
//   schedule published a week early still shows on opening day, and a Friday
//   game is still there on Sunday.
//   Undated: 6 hours since we last heard from it, as before.
const expiresAt = (e) => {
  const t = Date.parse(String(e.gdate || "") + "T23:59:59");
  if (!isNaN(t)) {
    // a wildly future date is almost certainly a typo — fall back to the push clock
    if (t - Date.now() < FUTURE_CAP)
      return t + EVENT_TTL;
  }
  return (e.updated || 0) + (e.ev ? EVENT_TTL : PUBLIC_TTL);
};

// Only ever expose team-level info — never batter/pitcher/lineup names.
const publicEntry = (code, snap) => ({
  code,
  away: String(snap.away && snap.away.name || "Visitors").slice(0, 28),
  home: String(snap.home && snap.home.name || "Home").slice(0, 28),
  ac: (snap.away && snap.away.color) || "",
  hc: (snap.home && snap.home.color) || "",
  // trim colours: optional second colour for clubs that have one
  ac2: (snap.away && snap.away.color2) || "",
  hc2: (snap.home && snap.home.color2) || "",
  // crests are NOT stored per game — they live once per team in the crest
  // store and are joined by name, so 100 games don't carry 200 copies
  sA: Number(snap.away && snap.away.runs || 0),
  sH: Number(snap.home && snap.home.runs || 0),
  inning: Number(snap.inning || 1),
  half: snap.half === "bottom" ? "bottom" : "top",
  over: !!snap.over,
  linescore: Array.isArray(snap.linescore)
    ? snap.linescore.slice(0, 30).map((r) => ({ away: r.away, home: r.home }))
    : [],
  // tournament context for the hub — still team-level only
  ev: String(snap.ev || "").slice(0, 60),
  // event branding for the hub header
  evtitle: String(snap.evtitle || "").slice(0, 80),
  evlogo: String(snap.evlogo || "").slice(0, 60000),
  gdate: String(snap.gdate || "").slice(0, 10),
  gtime: String(snap.gtime || "").slice(0, 5),
  gfield: String(snap.gfield || "").slice(0, 24),
  // a score entered by hand — there is no play-by-play behind it
  manual: !!snap.manual,
  // a fixture published before it's played — no score yet
  sched: !!snap.sched,
  // pool letters, so the hub can build standings without a second lookup
  // round robin / semi-final / championship, for the schedule grouping
  stage: String(snap.stage || "").slice(0, 20),
  gnum: String(snap.gnum || "").slice(0, 6),
  apool: String(snap.apool || "").slice(0, 2),
  hpool: String(snap.hpool || "").slice(0, 2),
  updated: Date.now(),
});

exports.handler = async (event) => {
  let getStore;
  try {
    ({ getStore } = await import("@netlify/blobs"));
  } catch (e) {
    return json(500, { ok: false, message: "Blobs library missing" });
  }

  const siteID = process.env.BLOBS_SITE_ID || process.env.SITE_ID;
  const token = process.env.BLOBS_TOKEN;

  // Netlify wires Blobs into a function automatically. Explicit credentials are
  // only a fallback — and a stale token is WORSE than none, because it
  // overrides the working automatic setup and every read throws. So probe:
  // whichever way can actually list a store is the way we use.
  const mkStore = (name, how) =>
    how === "auto" ? getStore(name) : getStore({ name, siteID, token });
  const modeErr = {};
  let mode = null;
  for (const how of (siteID && token ? ["auto", "manual"] : ["auto"])) {
    try { await mkStore("dugoutiq-public", how).list(); mode = how; break; }
    catch (e) { modeErr[how] = (e && e.message) || String(e); }
  }

  // ?ping=1 must answer even when nothing works — it is the only way to see why.
  if (event.httpMethod === "GET" && (event.queryStringParameters || {}).ping) {
    let n = -2, cn = -2;
    if (mode) {
      try { const l = await mkStore("dugoutiq-public", mode).list(); n = (l && l.blobs ? l.blobs.length : 0); } catch (e) { n = -2; }
      try { const c = await mkStore("dugoutiq-crests", mode).list(); cn = (c && c.blobs ? c.blobs.length : 0); } catch (e) { cn = -2; }
    }
    return json(200, {
      ok: true, ping: true, listed: n, crests: cn, node: process.version,
      mode: mode || "none",
      hasSiteID: !!siteID, hasToken: !!token,
      autoErr: modeErr.auto || null, manualErr: modeErr.manual || null,
    });
  }

  if (!mode)
    return json(500, {
      ok: false,
      message: "Blob storage unreachable. auto: " + (modeErr.auto || "n/a")
             + " | manual: " + (modeErr.manual || (siteID && token ? "n/a" : "no credentials set")),
    });

  let store, pub, crests = null;
  try {
    store = mkStore("dugoutiq-live", mode);
    pub = mkStore("dugoutiq-public", mode);
  } catch (e) {
    return json(500, { ok: false, message: "Store init failed: " + e.message });
  }

  // Crests are a nicety: if this store is unavailable the hub must still work.
  try { crests = mkStore("dugoutiq-crests", mode); } catch (e) { crests = null; }

  try {
    if (event.httpMethod === "POST") {
      let data;
      try { data = JSON.parse(event.body || "{}"); }
      catch { return json(400, { ok: false, message: "Bad JSON" }); }
      const code = String(data.code || "").trim().toUpperCase();
      const snap = data.snap;
      if (!/^[A-Z0-9]{4,8}$/.test(code) || !snap || typeof snap !== "object")
        return json(400, { ok: false, message: "Bad code or snapshot" });
      // Each install publishes into its own hub. The public index is keyed
      // "<hub>/<code>" so one scorer's listing can never pick up another's.
      // No hub means the legacy shared index, which still works untouched.
      const hub = /^[A-Z0-9]{4,12}$/.test(String(data.hub || "").trim().toUpperCase())
        ? String(data.hub).trim().toUpperCase() : "";
      const pkey = hub ? hub + "/" + code : code;
      snap.updated = Date.now();
      await store.setJSON(code, snap);
      // Public index: opt-in only.
      if (data.list === true) {
        try {
          // upsert each team's crest once, keyed by name
          for (const sd of ["away", "home"]) {
            if (!crests) break;
            const t = snap[sd];
            if (!t || !t.name) continue;
            const logo = String(t.logo || "");
            const color = String(t.color || "");
            if (!logo && !color) continue;
            const key = String(t.name).trim().toLowerCase().slice(0, 60);
            try {
              const was = await crests.get(key, { type: "json" }).catch(() => null);
              if (!was || was.logo !== logo || was.color !== color)
                await crests.setJSON(key, { name: t.name, color, logo: logo.slice(0, 40000), updated: Date.now() });
            } catch (e) {}
          }
          const entry = publicEntry(code, snap);
          if (hub) entry.hub = hub;
          // Don't let a push that omits the tournament details erase them —
          // keep whatever a previous push established for this same game.
          let prev = null;
          try { prev = await pub.get(pkey, { type: "json" }); } catch (e) { prev = null; }
          if (prev) {
            ["ev", "gdate", "gtime", "gfield", "gnum", "stage", "apool", "hpool", "evtitle", "evlogo", "al", "hl"]
              .forEach((k) => { if (!entry[k] && prev[k]) entry[k] = prev[k]; });
          }
          await pub.setJSON(pkey, entry);
        } catch (e) {}
      } else if (data.list === false) {
        // remove it from this hub and, for games published before hubs existed,
        // from the shared index too
        try { await pub.delete(pkey); } catch (e) {}
        if (hub) { try { await pub.delete(code); } catch (e) {} }
      }
      return json(200, { ok: true, code });
    }

    if (event.httpMethod === "GET") {
      const q = event.queryStringParameters || {};

      // ?ping=1 is handled before the storage probe above, so that it still
      // answers (and explains itself) when storage is unreachable.

      if (q.list) {
        let listing;
        // A failed listing used to return an empty array, which the hub showed
        // as "no games are being shared" — a broken store looking like a quiet
        // day. Say what happened instead.
        const qhub = /^[A-Z0-9]{4,12}$/.test(String(q.h || "").trim().toUpperCase())
          ? String(q.h).trim().toUpperCase() : "";
        try { listing = qhub ? await pub.list({ prefix: qhub + "/" }) : await pub.list(); }
        catch (e) {
          return json(200, { ok: true, games: [], warn: "Listing failed: " + ((e && e.message) || e) });
        }
        let keys = (listing && listing.blobs ? listing.blobs : []).map((b) => b.key);
        // Without a hub, show only the legacy shared entries — never somebody
        // else's hub. A hub's own prefix is already applied by the list above.
        if (!qhub) keys = keys.filter((k) => k.indexOf("/") < 0);
        const now = Date.now();
        const games = [];
        const MAX_ENTRIES = 300;
        const use = keys.slice(0, MAX_ENTRIES);
        const settled = [];
        // batches of 20: unbounded parallelism can exhaust connections and stall
        for (let i = 0; i < use.length; i += 20) {
          const part = await Promise.all(use.slice(i, i + 20).map((k) =>
            pub.get(k, { type: "json" }).then((e) => ({ k, e })).catch(() => ({ k, e: null }))));
          settled.push(...part);
        }
        settled.forEach(({ k, e }) => {
          if (!e) return;
          // Expired entries are HIDDEN, not deleted. Deleting on a read path
          // means one bad expiry calculation empties the whole hub.
          if (now > expiresAt(e)) return;
          // legacy per-game crests: superseded by the crest table and far too
          // heavy to ship for every game
          if (e.al) delete e.al;
          if (e.hl) delete e.hl;
          games.push(e);
        });

        // live games first, then most-recently updated
        games.sort((a, b) =>
          (a.over === b.over ? (b.updated || 0) - (a.updated || 0) : a.over ? 1 : -1)
        );
        let teams = {};
        try {
          if (!crests) throw new Error("no crest store");
          const cl = await crests.list();
          const keys = (cl && cl.blobs ? cl.blobs : []).map((b) => b.key);
          // only the teams actually appearing in the listed games
          const wanted = new Set();
          games.forEach((g2) => {
            if (g2.away) wanted.add(String(g2.away).trim().toLowerCase());
            if (g2.home) wanted.add(String(g2.home).trim().toLowerCase());
          });
          const want = keys.filter((k) => wanted.has(k));
          for (let i = 0; i < want.length; i += 20) {
            const got = await Promise.all(want.slice(i, i + 20).map((k) =>
              crests.get(k, { type: "json" }).then((c) => ({ k, c })).catch(() => ({ k, c: null }))));
            got.forEach(({ k, c }) => { if (c) teams[k] = { color: c.color || "", logo: c.logo || "" }; });
          }
        } catch (e) { teams = {}; }
        // never let the payload approach the function's response limit
        let bytes = 0;
        const trimmed = {};
        Object.keys(teams).forEach((k) => {
          const t = teams[k];
          const n = (t.logo || "").length;
          if (bytes + n > 1500000) { trimmed[k] = { color: t.color || "", logo: "" }; return; }
          bytes += n;
          trimmed[k] = t;
        });
        return json(200, { ok: true, games, teams: trimmed });
      }

      const code = String(q.code || "").trim().toUpperCase();
      if (!code) return json(400, { ok: false, message: "No code" });
      const snap = await store.get(code, { type: "json" });
      if (!snap) return json(404, { ok: false, message: "Game not found" });
      return json(200, { ok: true, snap });
    }

    return json(405, { ok: false, message: "Method not allowed" });
  } catch (e) {
    return json(500, { ok: false, message: "Storage error: " + e.message });
  }
};
