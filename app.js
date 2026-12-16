"use strict";
const { useState, useRef, useEffect, useLayoutEffect } = React;
/* ------------------------------------------------------------------
   DugoutIQ — Interactive Lineup Card & Game Tracker
   Toronto colourway: navy / royal blue / white / red accents.
   New: live baserunner diamond with auto-advancement.
------------------------------------------------------------------- */
const LOGO = "logo.png";
const POSITIONS = ["", "P", "C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "DH"];
const MIN_BATTERS = 9;
const MAX_BATTERS = 15;
const freshLineup = (label, n = 12) => Array.from({ length: n }, (_, i) => ({ name: `${label} ${i + 1}`, pos: "", num: "" }));
const freshStats = (n) => Array.from({ length: n }, () => ({ ab: 0, h: 0, r: 0, rbi: 0, bb: 0, k: 0, x2b: 0, x3b: 0, xhr: 0, hbp: 0, sac: 0 }));
const emptyBases = () => ({ first: false, second: false, third: false });
const freshPitcher = (name, num) => ({
    name,
    logName: name, // the name this pitcher's play-by-play lines were written with
    num: num || "",
    wp: 0, // wild pitches
    pitches: 0,
    strikes: 0,
    outs: 0, // outs recorded -> IP
    k: 0,
    bb: 0,
    hbp: 0, // hit batsmen — tracked separately from walks
    h: 0,
    r: 0,
    hr: 0,
    uer: 0, // unearned runs (ER displayed = r - uer)
    bf: 0, // batters faced
    pInn: {}, // pitches thrown per inning, keyed by inning number
    lastB: null, // {at, inning} — "last batter" called; credited with `at` pitches
});
const ipDisplay = (outs) => `${Math.floor(outs / 3)}.${outs % 3}`;
const pInnStr = (pp, sep, pre) => {
    const m = (pp && pp.pInn) || {};
    const ks = Object.keys(m).map(Number).filter((n) => !isNaN(n)).sort((a, b) => a - b);
    return ks.length ? ks.map((k) => `${pre || ""}${k}: ${m[k]}`).join(sep || ", ") : "";
};
// Baseball Nova Scotia pitch count thresholds by division (5.2.7):
// [no-rest max, 1-day, 2-day, 3-day, daily max (4 days rest)]
// Canada (Baseball Nova Scotia): thresholds move per division.
// USA — Little League & USSSA both use MLB Pitch Smart's fixed rest tiers
// (verified against mlb.com/pitch-smart): rest at 20/35/50/65 for 14U-and-under
// and 30/45/60/75(or 80) for 15-18, with only the daily cap changing by age.
// USSSA officially uses innings caps, not pitch counts, so its entries are the
// Pitch Smart guideline (clearly labelled as such in the picker), which travel
// programs widely track voluntarily.
const PITCH_DIVISIONS = {
    "11U": [25, 40, 55, 65, 75],
    "13U": [30, 45, 60, 75, 85],
    "15U": [35, 50, 65, 80, 95],
    "18U": [40, 55, 70, 85, 105],
    "22U": [45, 60, 75, 90, 115],
    // BNS girls divisions — handbook 5.2.7 lists them on the SAME rows as the
    // boys division one year younger ("11U/12U Girls", "13U/14U Girls",
    // "15U/17U Girls"), so the thresholds are identical, not invented.
    "12U Girls": [25, 40, 55, 65, 75],
    "14U Girls": [30, 45, 60, 75, 85],
    "18U Girls": [35, 50, 65, 80, 95],
    // 17U Girls was the 2025 name for this division (same 15U row). Kept so any
    // game saved under it still resolves; not offered in the picker any more.
    "17U Girls": [35, 50, 65, 80, 95],
    // Little League (by league age)
    "LL 7-8": [20, 35, 50, 65, 50],
    "LL 9-10": [20, 35, 50, 65, 75],
    "LL 11-12": [20, 35, 50, 65, 85],
    "LL 13-14": [20, 35, 50, 65, 95],
    "LL 15-16": [30, 45, 60, 75, 95],
    "LL 17-18": [30, 45, 60, 80, 105],
    // USSSA — Pitch Smart guideline (USSSA itself uses innings caps)
    "USSSA 7-8": [20, 35, 50, 65, 50],
    "USSSA 9-10": [20, 35, 50, 65, 75],
    "USSSA 11-12": [20, 35, 50, 65, 85],
    "USSSA 13-14": [20, 35, 50, 65, 95],
    "USSSA 15-16": [30, 45, 60, 75, 95],
    "USSSA 17-18": [30, 45, 60, 80, 105],
};
// BNS Handbook 5.2.9.2 — a pitcher's combined 3-day pitch count cannot exceed:
// (the handbook lists no 3-day figure for 22U, and Pitch Smart has no equivalent
// rule, so those divisions are simply not capped here rather than guessed at)
const THREE_DAY_MAX = {
    "11U": 105, "12U Girls": 105,
    "13U": 120, "14U Girls": 120,
    "15U": 135, "17U Girls": 135, "18U Girls": 135,
    "18U": 150,
};
// Handbook 5.2.8 — a pitcher cannot pitch 3 consecutive days unless their first
// two days combined stay within the no-rest threshold (column 0 of the table).
const consecutiveDayAllowance = (dv) => (PITCH_DIVISIONS[dv] ? PITCH_DIVISIONS[dv][0] : 0);
// Little League: "may not pitch on 3 consecutive days regardless of
// circumstances", and "may only pitch in one game per day". BNS has neither —
// it allows a third straight day if the first two combined stayed within the
// no-rest number, and says nothing about games per day.
const isLittleLeague = (dv) => /^LL /.test(dv || "");
// Sanctioning bodies track pitch counts independently of each other — a kid's
// Little League all-star count doesn't carry into his BNS club team's, and vice
// versa. So workload lookups only ever pool games from the SAME rule set.
const ruleSet = (dv) => {
    const d = dv || "";
    if (/^LL /.test(d))
        return "LL";
    if (/^USSSA /.test(d))
        return "USSSA";
    return d ? "BNS" : "";
};
const ONE_GAME_PER_DAY = (dv) => isLittleLeague(dv);
const dayKey = (d) => String(d || "").slice(0, 10);
const daysApart = (a, b) => {
    const t1 = Date.parse(dayKey(a) + "T00:00:00"), t2 = Date.parse(dayKey(b) + "T00:00:00");
    if (isNaN(t1) || isNaN(t2))
        return null;
    return Math.round((t2 - t1) / 86400000);
};
// Multi-day workload for one pitcher, looking back from `onDate`.
// `history` is [{date, pitches}] — one entry per game the pitcher threw in.
// Returns the handbook checks plus what they'd have left today.
const multiDayStatus = (dv, history, onDate, todayPitches) => {
    const daily = PITCH_DIVISIONS[dv] ? PITCH_DIVISIONS[dv][4] : 0;
    const cap3 = THREE_DAY_MAX[dv] || 0;
    const byDay = {};
    (history || []).forEach((h) => {
        const k = dayKey(h.date);
        if (!k)
            return;
        byDay[k] = (byDay[k] || 0) + (h.pitches || 0);
    });
    const today = dayKey(onDate);
    // pitches thrown in EARLIER games today (doubleheaders) vs this game
    const earlierToday = (history || []).reduce((n, h) => n + (dayKey(h.date) === today ? (h.pitches || 0) : 0), 0);
    byDay[today] = (byDay[today] || 0) + (todayPitches || 0);
    const on = (offset) => {
        const t = Date.parse(today + "T00:00:00");
        if (isNaN(t))
            return 0;
        return byDay[new Date(t + offset * 86400000).toISOString().slice(0, 10)] || 0;
    };
    const d0 = on(0), d1 = on(-1), d2 = on(-2);
    const twoDay = d0 + d1;
    const threeDay = d0 + d1 + d2;
    const notes = [];
    // 5.2.9.1 — the daily max also caps any two-day period
    if (daily && twoDay > daily)
        notes.push(`2-day total ${twoDay} over the ${daily} limit`);
    // 5.2.9.2 — combined three-day cap
    if (cap3 && threeDay > cap3)
        notes.push(`3-day total ${threeDay} over the ${cap3} limit`);
    // 5.2.8 — a third consecutive day is only allowed if the first two days
    // combined stayed within the no-rest number. This blocks the day outright,
    // so it's checked whether or not they've thrown yet today.
    const allow = consecutiveDayAllowance(dv);
    const blockedByStreak = d1 > 0 && d2 > 0 && (isLittleLeague(dv) || (d1 + d2) > allow);
    // --- same-day doubleheader gates ---
    const noRest = PITCH_DIVISIONS[dv] ? PITCH_DIVISIONS[dv][0] : 0;   // col 0
    const oneDay = PITCH_DIVISIONS[dv] ? PITCH_DIVISIONS[dv][1] : 0;   // col 1
    // 5.2.7.10 — passing the no-rest threshold in an earlier game today means
    // they've earned a day of rest, so they can't come back in game two.
    // LL Reg VI: one game per day, full stop — a single pitch counts as the game.
    const blockedOneGame = ONE_GAME_PER_DAY(dv) && earlierToday > 0;
    const blockedSameDay = !blockedOneGame && earlierToday > 0 && noRest > 0 && earlierToday > noRest;
    // 5.2.7.13 — hitting the two-day limit in game one ends their day.
    const blockedTwoDay = earlierToday > 0 && oneDay > 0 && (d1 + earlierToday) > oneDay;
    if (blockedOneGame)
        notes.push(`already pitched today (${earlierToday}) \u2014 one game per day (LL Reg VI)`);
    else if (blockedSameDay)
        notes.push(`threw ${earlierToday} earlier today \u2014 past the ${noRest} no-rest threshold, done for the day`);
    else if (blockedTwoDay)
        notes.push(`2-day total ${d1 + earlierToday} after game 1 \u2014 past ${oneDay}, done for the day`);
    if (blockedByStreak)
        notes.push(isLittleLeague(dv)
            ? "3rd consecutive day \u2014 not permitted (LL Reg VI)"
            : (d0 > 0
                ? `3rd straight day \u2014 prior 2 days ${d1 + d2} over ${allow}`
                : `not eligible today \u2014 3rd straight day, prior 2 days ${d1 + d2} over ${allow}`));
    // 5.2.7.11 — to stay eligible tomorrow, the day's total must stay within the
    // no-rest number; this is what "call last batter" is protecting.
    const roomForTomorrow = noRest > 0 ? Math.max(0, noRest - d0) : null;
    const room = (blockedByStreak || blockedOneGame || blockedSameDay || blockedTwoDay) ? 0 : [daily ? daily - d0 : Infinity,
        daily ? daily - twoDay + d0 : Infinity,
        cap3 ? cap3 - threeDay + d0 : Infinity].reduce((a, b) => Math.min(a, b), Infinity);
    return { d0, d1, d2, twoDay, threeDay, cap3, daily, notes, blockedByStreak,
        earlierToday, blockedSameDay, blockedTwoDay, blockedOneGame, roomForTomorrow,
        roomToday: Math.max(0, room === Infinity ? 0 : room) };
};
// Pitching-then-catching restrictions differ by rule set, so this is per-division:
//   BNS 5.2.7.21      — ANY pitching bars catching for the rest of the day
//   Little League VI  — only once the pitcher delivers 41+ pitches
//   USSSA / Pitch Smart — Pitch Smart advises against it but publishes no
//                         threshold, so nothing is enforced rather than invented.
const CATCH_AFTER_PITCH_MIN = {
    "11U": 1, "13U": 1, "15U": 1, "18U": 1, "22U": 1,
    "12U Girls": 1, "14U Girls": 1, "17U Girls": 1, "18U Girls": 1,
    "LL 7-8": 41, "LL 9-10": 41, "LL 11-12": 41, "LL 13-14": 41,
    "LL 15-16": 41, "LL 17-18": 41,
};
// Picker grouping — keeps the country/organization sets visually separate.
const DIVISION_GROUPS = [
    { label: "Baseball Canada", keys: ["11U", "13U", "15U", "18U", "22U"] },
    { label: "Baseball Canada \u2014 Girls", keys: ["12U Girls", "14U Girls", "18U Girls"] },
    { label: "Little League (USA)", keys: ["LL 7-8", "LL 9-10", "LL 11-12", "LL 13-14", "LL 15-16", "LL 17-18"] },
    { label: "USSSA · Pitch Smart (USA)", keys: ["USSSA 7-8", "USSSA 9-10", "USSSA 11-12", "USSSA 13-14", "USSSA 15-16", "USSSA 17-18"] },
];
// Regulation game length (innings) by division — ERA is scaled to this instead
// of the usual 9-inning basis, so a complete-game line reads in the league's own
// terms. Baseball Canada: 11U = 6 innings; 13U/15U/18U = 7; 22U (adult) = 9.
const DIVISION_INNINGS = {
    "11U": 6,
    "13U": 7,
    "15U": 7,
    "18U": 7,
    "22U": 9,
    "12U Girls": 6, "14U Girls": 6, "18U Girls": 7, "17U Girls": 7,
    // Little League: 6-inning games through Majors (12U); 7 for Junior/Senior (13+)
    "LL 7-8": 6, "LL 9-10": 6, "LL 11-12": 6, "LL 13-14": 7, "LL 15-16": 7, "LL 17-18": 7,
    // USSSA typically 6 innings through 12U, 7 for 13U+
    "USSSA 7-8": 6, "USSSA 9-10": 6, "USSSA 11-12": 6, "USSSA 13-14": 7, "USSSA 15-16": 7, "USSSA 17-18": 7,
};
const inningsBasisFor = (division) => DIVISION_INNINGS[division] || 9;
// Credited pitch total — when "last batter" was called the pitcher is
// credited with that number even if they threw more to finish the batter
// (BNS 5.2.7.8 / 5.2.7.14, recorded as e.g. "35 (37)").
const creditedOf = (pp) => (pp.lastB && pp.lastB.at != null ? pp.lastB.at : pp.pitches);
// Days rest required (0-4) for a daily credited total in a division
const daysRestFor = (division, pitches) => {
    const t = PITCH_DIVISIONS[division];
    if (!t || pitches <= 0)
        return 0;
    for (let i = 0; i < t.length; i++)
        if (pitches <= t[i])
            return i;
    return 4;
};
// Sheet row: running (cumulative) pitch totals by inning, BNS-sheet style.
// Returns { cells: (number|null)[], lastIdx, total } for innings 1..innCount.
const pitchSheetRow = (pp, innCount) => {
    const m = (pp && pp.pInn) || {};
    let run = 0;
    let lastIdx = -1;
    const cells = [];
    for (let k = 1; k <= innCount; k++) {
        if (m[k] != null) {
            run += m[k];
            cells.push(run);
            lastIdx = k - 1;
        }
        else
            cells.push(null);
    }
    return { cells, lastIdx, total: run };
};
// Cell text for the sheet — the exit inning shows "35 (37)" when last
// batter was called and the actual differs from the credited number
const sheetCellText = (pp, row, idx) => {
    const v = row.cells[idx];
    if (v == null)
        return "";
    if (idx === row.lastIdx && pp.lastB && pp.lastB.at !== row.total)
        return `${pp.lastB.at} (${row.total})`;
    return String(v);
};
// Next BNS threshold at or above the given count, or null past daily max
const nextThresholdFor = (division, pitches) => {
    const t = PITCH_DIVISIONS[division] || [];
    for (const x of t)
        if (x >= pitches)
            return x;
    return null;
};
const snapshot = (s) => JSON.parse(JSON.stringify(s));
// Scoreboard short name: "Clark's Harbour Foggies" -> "Foggies"; short names pass through;
// falls back to initials ("CHF") when the nickname isn't usable.
const autoAbbr = (name) => {
    const n = (name || "").trim();
    if (!n)
        return "";
    if (n.length <= 9)
        return n;
    const words = n.split(/\s+/);
    const last = words[words.length - 1];
    if (last.length >= 4 && last.length <= 10)
        return last;
    return words.map((w) => (w[0] || "")).join("").toUpperCase().slice(0, 4);
};
// Standard scorebook fielding positions
const FPOS = [
    { n: 1, l: "P" }, { n: 2, l: "C" }, { n: 3, l: "1B" },
    { n: 4, l: "2B" }, { n: 5, l: "3B" }, { n: 6, l: "SS" },
    { n: 7, l: "LF" }, { n: 8, l: "CF" }, { n: 9, l: "RF" },
];
// "8" -> "CF". Where a batted ball was hit.
const posLabel = (n) => { const f = FPOS.find((p) => p.n === Number(n)); return f ? f.l : ""; };
/* --- game story: deterministic recap prose built from structured facts --- */
const NUMW = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
    "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
const numWord = (n) => (n >= 0 && n < NUMW.length ? NUMW[n] : String(n));
const ORDW = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth",
    "tenth", "eleventh", "twelfth"];
const ordWord = (n) => ORDW[n - 1] || `${n}th`;
const POS_LONG = {
    P: "the pitcher", C: "the catcher", "1B": "first base", "2B": "second base", "3B": "third base",
    SS: "shortstop", LF: "left field", CF: "center field", RF: "right field",
};
const POS_NAME = {
    P: "pitcher", C: "catcher", "1B": "first baseman", "2B": "second baseman", "3B": "third baseman",
    SS: "shortstop", LF: "left fielder", CF: "center fielder", RF: "right fielder", DH: "designated hitter",
};
const SPOTW = ["leadoff", "number two", "number three", "cleanup", "number five", "number six",
    "number seven", "number eight", "number nine"];
// One run-scoring play, in words. `e` = {batter, runs, kind}
const scorePhrase = (e) => {
    const [k, loc] = String(e.kind || "").split(":");
    const r = e.runs;
    const scoring = `scoring ${numWord(r)} run${r === 1 ? "" : "s"}`;
    const b = e.batter;
    const lbl = loc ? posLabel(loc) : "";
    const to = lbl && POS_LONG[lbl] ? ` to ${POS_LONG[lbl]}` : "";
    switch (k) {
        case "1B": return `${b} singled${to}, ${scoring}`;
        case "2B": return `${b} doubled${to}, ${scoring}`;
        case "3B": return `${b} tripled${to}, ${scoring}`;
        case "HR":
            return r === 1 ? `${b} hit a solo home run${to}` : `${b} homered${to}, ${scoring}`;
        case "walk": return `${b} walked, ${scoring}`;
        case "ibb": return `${b} was intentionally walked, ${scoring}`;
        case "hbp": return `${b} was hit by a pitch, ${scoring}`;
        case "sacfly": return `${b ? `${b} hit a sacrifice fly` : "a sacrifice fly"}, ${scoring}`;
        case "sacbunt": return `${b ? `${b} laid down a sacrifice bunt` : "a sacrifice bunt"}, ${scoring}`;
        case "fc": return `${b ? `${b} reached on a fielder's choice` : "a fielder's choice"}, ${scoring}`;
        case "groundout": return `${b ? `${b} grounded out` : "a groundout"}, ${scoring}`;
        case "dp": return `${b ? `${b} grounded into a double play` : "a double play"}, ${scoring}`;
        case "ci": return `${b} reached on catcher's interference, ${scoring}`;
        case "error": return `an error ${scoring.replace("scoring", "scored")}`;
        case "balk": return `a balk ${scoring.replace("scoring", "scored")}`;
        case "wp": return `a wild pitch ${scoring.replace("scoring", "scored")}`;
        case "pb": return `a passed ball ${scoring.replace("scoring", "scored")}`;
        case "steal": return `a runner stole home`;
        case "obstruction": return `obstruction ${scoring.replace("scoring", "scored")}`;
        default: return `${numWord(r)} run${r === 1 ? "" : "s"} scored`;
    }
};
// "a, b, and c"
const listJoin = (arr) => {
    if (!arr.length) return "";
    if (arr.length === 1) return arr[0];
    if (arr.length === 2) return `${arr[0]} and ${arr[1]}`;
    return `${arr.slice(0, -1).join(", ")}, and ${arr[arr.length - 1]}`;
};
const runsIn = (g, side) => g.linescore.reduce((s, r) => s + (r[side] || 0), 0);
// 15 outs -> "five innings"; 5 outs -> "one and two-thirds innings"
const inningsWord = (outs) => {
    const whole = Math.floor(outs / 3), part = outs % 3;
    const frac = part === 1 ? "one-third" : "two-thirds";
    if (!whole && !part) return "no innings";
    if (!whole) return `${frac} of an inning`;
    if (!part) return `${numWord(whole)} inning${whole === 1 ? "" : "s"}`;
    return `${numWord(whole)} and ${frac} innings`;
};

// Build the whole story. `teams` for names, `g` for everything else.
// ---- Situational splits --------------------------------------------------
// Reduce the plate-appearance log into batting lines for game-state splits
// (RISP, runners on, bases empty/loaded, two-out, leadoff) and count splits
// (first pitch, two strikes, full count, ahead/behind). Each PA carries a `sit`
// stamped at the plate; here we just classify outcomes and tally.
const OC_HIT = { "1B": 1, "2B": 1, "3B": 1, "HR": 1 };
const OC_AB = { "1B": 1, "2B": 1, "3B": 1, "HR": 1, "K": 1, "OUT": 1, "FC": 1, "DP": 1, "ROE": 1, "SACERR": 1 };
const OC_ONBASE = { "1B": 1, "2B": 1, "3B": 1, "HR": 1, "BB": 1, "HBP": 1, "CI": 1 };
// tb for slugging
const OC_TB = { "1B": 1, "2B": 2, "3B": 3, "HR": 4 };
const blankLine = () => ({ pa: 0, ab: 0, h: 0, bb: 0, hbp: 0, k: 0, tb: 0, ob: 0, so: 0 });
const addPAtoLine = (L, oc) => {
    L.pa += 1;
    if (OC_AB[oc])
        L.ab += 1;
    if (OC_HIT[oc])
        L.h += 1;
    if (oc === "BB")
        L.bb += 1;
    if (oc === "HBP")
        L.hbp += 1;
    if (oc === "K")
        L.k += 1;
    if (OC_ONBASE[oc])
        L.ob += 1;
    L.tb += OC_TB[oc] || 0;
};
const lineAvg = (L) => (L.ab > 0 ? (L.h / L.ab) : null);
const lineObp = (L) => { const d = L.ab + L.bb + L.hbp; return d > 0 ? (L.ob / d) : null; };
const lineSlg = (L) => (L.ab > 0 ? (L.tb / L.ab) : null);
const fmt3 = (v) => (v == null ? "\u2014" : v.toFixed(3).replace(/^0/, ""));
// The game-state and count split definitions: [key, label, predicate(sit)]
const GAME_STATE_SPLITS = [
    ["empty", "Bases empty", (s) => s.empty],
    ["runnersOn", "Runners on", (s) => s.runnersOn],
    ["risp", "Scoring position", (s) => s.risp],
    ["loaded", "Bases loaded", (s) => s.loaded],
    ["leadoff", "Lead off inning", (s) => s.leadoff],
    ["two_out", "Two outs", (s) => s.outs === 2],
    ["two_out_risp", "2 out, RISP", (s) => s.outs === 2 && s.risp],
];
const COUNT_SPLITS = [
    ["first_pitch", "First pitch", (s) => s.firstPitch],
    ["two_strikes", "Two strikes", (s) => s.twoStrikes],
    ["full", "Full count", (s) => s.fullCount],
    ["ahead", "Ahead in count", (s) => s.countState === "ahead"],
    ["behind", "Behind in count", (s) => s.countState === "behind"],
];
// Build split lines for one team ("away"/"home"), optionally for a single
// batting-order slot (bi). Returns { gameState:[{label,line}], count:[...] }.
const buildSituational = (g, side, bi) => {
    const rows = (g.log || []).filter((e) => e.type === "pa" && e.side === side && e.sit && e.sit.oc && (bi == null || e.bi === bi));
    const run = (defs) => defs.map(([key, label, pred]) => {
        const L = blankLine();
        rows.forEach((e) => { if (pred(e.sit)) addPAtoLine(L, e.sit.oc); });
        return { key, label, line: L };
    });
    return { gameState: run(GAME_STATE_SPLITS), count: run(COUNT_SPLITS) };
};
// Fielder coordinates in the SAME coordinate space as the app's diamond
// (viewBox "0 -12 200 186", home plate at 100/158, second base at 100/14) so the
// replay field reads as the same object the scorer already knows.
// Perspective field ("under the lights"): viewBox 0 0 200 240, home plate at
// the bottom centre, second base up-field, outfield receding to the wall. The
// vertical squash toward the top is the perspective.
const FIELD_XY = {
    1: [100, 176], 2: [100, 226], 3: [147, 160], 4: [128, 144], 5: [53, 160],
    6: [72, 144], 7: [42, 102], 8: [100, 90], 9: [158, 102],
};
const HOME_XY = [100, 214];
const MOUND_XY = [100, 176];
// base pads in the same perspective
const RP_BASE_XY = { first: [149, 168], second: [100, 132], third: [51, 168] };
// Where a fielder RECEIVES a throw: at the bag they cover, not their standing
// spot. "6-3" ends at first base, the 4 in "5-4-3" takes it ON second. First
// fielder in a chain fields at their position; every receiver is at a bag.
const RECV_XY = {
    1: FIELD_XY[1], 2: [100, 210], 3: RP_BASE_XY.first, 4: RP_BASE_XY.second,
    5: RP_BASE_XY.third, 6: RP_BASE_XY.second, 7: FIELD_XY[7], 8: FIELD_XY[8], 9: FIELD_XY[9],
};
// Pull the ball's destination back out of a result string so a replay can show
// which way it was hit. Covers the notations DugoutIQ writes:
//   "single to LF"   -> 7   (hits carry a position label)
//   "flyout F8"      -> 8   (air outs: F/P/L + position)
//   "groundout 6-3"  -> 6   (fielder sequence: first one touched it)
//   "reached on E5"  -> 5   (error position)
// Returns null for walks, strikeouts and anything never put in play.
const locFromResult = (txt) => {
    if (typeof txt !== "string")
        return null;
    const byLabel = txt.match(/\b(?:to|over the) ([A-Z0-9]{1,2})(?: fence)?\b/);
    if (byLabel) {
        const f = FPOS.find((p) => p.l === byLabel[1]);
        if (f)
            return f.n;
    }
    // F8 / P4 / L7 / IF4 — "IF" must be tried first or the F would match alone,
    // and the leading word-boundary made infield flies fail entirely.
    const air = txt.match(/\b(?:IF|F|P|L)(\d)\b/);
    if (air)
        return Number(air[1]);
    const err = txt.match(/\bE(\d)(?:th|f)?\b/); // E5, E5th (throwing), E5f (fielding)
    if (err)
        return Number(err[1]);
    const seq = txt.match(/\b(\d)(?:-\d)+\b/); // 6-3, 5-4-3
    if (seq)
        return Number(seq[1]);
    return null;
};
// ---- Replay ---------------------------------------------------------------
// Turn a finished game's log into an ordered pitch-by-pitch step list. Nothing
// is re-scored — we walk the record that was already written, rebuilding the
// count from the stored pitch tokens. Games scored before situation stamping
// still replay; they just can't show bases/outs/score (sit is absent).
// Full fielder chain from a result ("6-3" -> [6,3], "5-4-3" -> [5,4,3]) so a
// replay can animate the throws, not just the ball reaching the first fielder.
// Single-point plays (hits, air outs, errors) return null — nothing was thrown.
const seqFromResult = (txt) => {
    if (typeof txt !== "string")
        return null;
    const m = txt.match(/\b(\d(?:-\d)+)\b/);
    if (!m)
        return null;
    const chain = m[1].split("-").map(Number).filter((n) => n >= 1 && n <= 9);
    return chain.length > 1 ? chain : null;
};
// How many runs did this play text describe? The app writes runs in a small,
// controlled set of phrases, so the replay can rebuild a running score even for
// games saved before the score was stamped per plate appearance.
const parseRunsFromText = (t) => {
    if (typeof t !== "string")
        return 0;
    let n = 0;
    let rest = t;
    const num = rest.match(/\u2014\s*(\d+)(?:\s*more)?\s*score/); // "— 2 score" / "— 1 scores"
    if (num) {
        n += Number(num[1]);
        rest = rest.replace(num[0], "");
    }
    if (/run forced in/.test(rest))
        n += 1;
    const sc = (rest.match(/\bscores\b/g) || []).length; // "run scores", "A scores", "; B scores (E3)"
    n += sc;
    if (!sc && /steals home|awarded home/.test(rest))
        n += 1;
    return n;
};
// Older saves stored mid-at-bat events as plain text. Work out the base change
// from the wording so those games still animate the steal on its own beat.
const advanceFromText = (txt, cur) => {
    const st = { on1: cur.on1, on2: cur.on2, on3: cur.on3, r1: cur.r1, r2: cur.r2, r3: cur.r3 };
    const mv = (from, to) => {
        const who = from === 1 ? st.r1 : from === 2 ? st.r2 : st.r3;
        if (from === 1) { st.on1 = false; st.r1 = null; }
        else if (from === 2) { st.on2 = false; st.r2 = null; }
        else { st.on3 = false; st.r3 = null; }
        if (to === 2) { st.on2 = true; st.r2 = who; }
        else if (to === 3) { st.on3 = true; st.r3 = who; }
        // to === 4 -> he scored; he simply leaves the bases
    };
    const t = txt || "";
    if (/(steals|takes|awarded) 2nd/i.test(t) && st.on1) mv(1, 2);
    else if (/(steals|takes|awarded) 3rd/i.test(t) && st.on2) mv(2, 3);
    else if (/(steals|takes|awarded) home/i.test(t) && st.on3) mv(3, 4);
    else if (/runners advance/i.test(t)) { // wild pitch / passed ball: everyone up one
        if (st.on3) mv(3, 4);
        if (st.on2) mv(2, 3);
        if (st.on1) mv(1, 2);
    }
    return st;
};
const buildReplaySteps = (g) => {
    const steps = [];
    const log = g.log || [];
    const nextSitAfter = (idx) => {
        for (let j = idx + 1; j < log.length; j++)
            if (log[j].type === "pa" && log[j].sit)
                return log[j].sit;
        return null;
    };
    // Running score: starts 0-0 and climbs. Anchored to the per-PA stamps when a
    // game has them (exact); otherwise rebuilt from the play text via
    // parseRunsFromText, so older games replay correctly instead of flashing the
    // final score on every play.
    let accA = 0, accH = 0;
    const baseState = (sit) => ({
        outs: sit ? sit.outs : null,
        on1: sit ? !!sit.on1 : null, on2: sit ? !!sit.on2 : null, on3: sit ? !!sit.on3 : null,
        r1: sit ? sit.r1 || null : null, r2: sit ? sit.r2 || null : null, r3: sit ? sit.r3 || null : null,
    });
    log.forEach((e, idx) => {
        if (e.type === "pa") {
            const s0 = e.sit || null;
            if (s0 && s0.aR != null) { accA = s0.aR; accH = s0.hR; } // anchor to truth
            const pre = Object.assign(baseState(s0), { aR: accA, hR: accH });
            const ident = { i: e.i, h: e.h, batter: e.batter, bi: e.bi, side: e.side };
            let b = 0, s = 0;
            (e.seq || []).forEach((lab) => {
                if (lab === "ball")
                    b = Math.min(4, b + 1);
                else if (["strike","looking strike","swinging strike","foul tip"].includes(lab))
                    s = Math.min(3, s + 1);
                else if (lab === "foul" && s < 2)
                    s += 1; // a foul can't be strike three
                const text = lab === "ball" ? `Ball ${b}`
                    : lab === "strike" ? `Strike ${s}`
                    : lab === "looking strike" ? `Strike ${s} (looking)`
                    : lab === "swinging strike" ? `Strike ${s} (swinging)`
                        : lab === "foul tip" ? `Foul tip — strike ${s}`
                            : "Foul ball";
                steps.push(Object.assign({}, ident, pre, { kind: "pitch", balls: b, strikes: s, text }));
            });
            (e.mid || []).forEach((m) => {
                const mt = typeof m === "string" ? m : ((m && m.t) || "");
                const before = accA + accH;
                const mr = parseRunsFromText(mt);
                if (e.h === "top") accA += mr; else accH += mr;
                // older games stored plain strings with no state — fall back to the
                // at-bat's opening picture rather than showing nothing
                const mstate = (m && typeof m === "object")
                    ? { outs: m.outs, on1: !!m.on1, on2: !!m.on2, on3: !!m.on3,
                        r1: m.r1 || null, r2: m.r2 || null, r3: m.r3 || null }
                    : advanceFromText(mt, pre); // pre-v155 save: read it off the wording
                steps.push(Object.assign({}, ident, pre, mstate, { aR: accA, hR: accH,
                    kind: "event", balls: b, strikes: s, text: mt, seqPos: seqFromResult(mt),
                    scored: (accA + accH) > before, runs: (accA + accH) - before }));
            });
            if (e.result) {
                const runs = parseRunsFromText(e.result);
                if (e.h === "top") accA += runs; else accH += runs;
                const ns = nextSitAfter(idx);
                if (ns && ns.aR != null) { accA = ns.aR; accH = ns.hR; } // re-anchor
                const post = Object.assign(baseState(ns), { aR: accA, hR: accH });
                const scored = (post.aR + post.hR) > (pre.aR + pre.hR);
                steps.push(Object.assign({}, ident, post, {
                    kind: "result", balls: b, strikes: s, text: e.result,
                    loc: locFromResult(e.result), seqPos: seqFromResult(e.result),
                    over: /over the [A-Z0-9]{1,2} fence/.test(e.result), scored,
                    runs: (post.aR - pre.aR) + (post.hR - pre.hR),
                }));
            }
        }
        else if (e.type === "ev" && e.t) {
            const preTotal = accA + accH;
            const runs = parseRunsFromText(e.t);
            if (e.h === "top") accA += runs; else accH += runs;
            const ns = nextSitAfter(idx);
            if (ns && ns.aR != null) { accA = ns.aR; accH = ns.hR; }
            const post = Object.assign(baseState(ns), { aR: accA, hR: accH });
            steps.push(Object.assign({ kind: "event", i: e.i, h: e.h, text: e.t, balls: null, strikes: null,
                seqPos: seqFromResult(e.t),
                scored: (accA + accH) > preTotal, runs: (accA + accH) - preTotal }, post));
        }
    });
    return steps;
};
const buildGameStory = (g, teams) => {
    const A = teams.away.name, H = teams.home.name;
    const ar = runsIn(g, "away"), hr = runsIn(g, "home");
    const tied = ar === hr;
    const wSide = ar > hr ? "away" : "home", lSide = ar > hr ? "home" : "away";
    const W = teams[wSide].name, L = teams[lSide].name;
    const ws = Math.max(ar, hr), ls = Math.min(ar, hr);
    const scoring = (g.scoring || []).filter((e) => e.runs > 0);
    const live = !g.over;
    const paras = [];

    // biggest single inning by the winner
    let big = { i: 0, runs: 0 };
    g.linescore.forEach((row, idx) => {
        const n = row[wSide] || 0;
        if (n > big.runs) big = { i: idx + 1, runs: n };
    });

    // ---- headline
    const walkoff = !tied && wSide === "home" && g.linescore.length > 0 &&
        (g.linescore[g.linescore.length - 1].home || 0) > 0 && g.over;
    let head;
    // most specific story first: a one-run game is "Edges", not "Big Inning"
    const bigWord = ordWord(big.i).replace(/^./, (c) => c.toUpperCase());
    if (live) head = `${A} ${ar > hr ? "Lead" : ar < hr ? "Trail" : "Tied With"} ${H} Through ${ordWord(g.inning).replace(/^./, (c) => c.toUpperCase())}`;
    else if (tied) head = `${A} and ${H} Play to a ${ar}-${hr} Tie`;
    else if (ls === 0) head = `${W} Blanks ${L}`;
    else if (walkoff && ws - ls <= 2) head = `${W} Walks Off Against ${L}`;
    else if (ws - ls === 1) head = `${W} Edges ${L}`;
    else if (big.runs >= 4) head = `Big ${bigWord} Inning Leads ${W} Past ${L}`;
    else if (ws - ls >= 10) head = `${W} Cruises Past ${L}`;
    else head = `${W} Defeats ${L}`;

    const dateStr = g.date ? ` on ${new Date(g.date + "T12:00:00").toLocaleDateString(undefined, { weekday: "long" })}` : "";
    // Resolve a scoring event's batter name from the CURRENT lineup by stored
    // index, so a rename after the fact shows the right name; fall back to the
    // name captured at the time for older saves without an index.
    const nameOf = (e) => {
        const lu = g.lineup && g.lineup[e.side];
        if (e.bi != null && lu && lu[e.bi]) return lu[e.bi].name;
        return e.batter;
    };
    const inningOf = (i, side) => scoring.filter((e) => e.i === i && e.side === side)
        .map((e) => Object.assign({}, e, { batter: nameOf(e) }));

    // ---- lead: the big inning, if there was one
    if (live) {
        const half = g.half === "top" ? "the top of " : "";
        const lead = ar === hr
            ? `${A} and ${H} are tied at ${ar} through ${half}the ${ordWord(g.inning)}.`
            : `${teams[ar > hr ? "away" : "home"].name} lead ${teams[ar > hr ? "home" : "away"].name} ${Math.max(ar, hr)}-${Math.min(ar, hr)} through ${half}the ${ordWord(g.inning)}.`;
        paras.push(lead);
    }
    else if (!tied && big.runs >= 3) {
        const plays = inningOf(big.i, wSide).map(scorePhrase);
        let lead = `${W} scored ${numWord(big.runs)} run${big.runs === 1 ? "" : "s"} in the ${ordWord(big.i)} inning, which helped them defeat ${L} ${ws}-${ls}${dateStr}.`;
        if (plays.length) lead += ` In the frame, ${listJoin(plays)}.`;
        paras.push(lead);
    } else if (tied) {
        paras.push(`${A} and ${H} finished level at ${ar}${dateStr}.`);
    } else {
        paras.push(`${W} defeated ${L} ${ws}-${ls}${dateStr}.`);
    }

    // ---- other scoring innings, in order
    const seen = new Set([`${wSide}-${big.i}`]);
    const halves = [];
    g.linescore.forEach((row, idx) => {
        ["away", "home"].forEach((sd) => {
            const n = row[sd] || 0;
            const key = `${sd}-${idx + 1}`;
            if (!n || seen.has(key)) return;
            seen.add(key);
            halves.push({ i: idx + 1, side: sd, runs: n });
        });
    });
    // was this the game's first run, in either half?
    const firstScoreKey = (() => {
        for (let i = 0; i < g.linescore.length; i++)
            for (const sd of ["away", "home"])
                if (g.linescore[i][sd] > 0) return `${sd}-${i + 1}`;
        return null;
    })();
    halves.slice(0, 6).forEach((h) => {
        const plays = inningOf(h.i, h.side).map(scorePhrase);
        const tm = teams[h.side].name;
        const body = plays.length ? listJoin(plays) : `${numWord(h.runs)} run${h.runs === 1 ? "" : "s"} scored`;
        // manual run adjustments bypass the play funnel — if the captured plays
        // don't account for the whole inning, don't claim a number we can't back
        const acct = plays.length ? inningOf(h.i, h.side).reduce((n, e) => n + e.runs, 0) : 0;
        if (`${h.side}-${h.i}` === firstScoreKey)
            paras.push(`${tm} opened the scoring in the ${ordWord(h.i)} after ${body}.`);
        else if (acct === h.runs)
            paras.push(`${tm} added ${numWord(h.runs)} in the ${ordWord(h.i)} when ${body}.`);
        else
            paras.push(`${tm} scored again in the ${ordWord(h.i)} when ${body}.`);
    });

    // ---- pitching decisions
    const decLine = (role, verb) => {
        const d = g.decisions && g.decisions[role];
        if (!d || !g.pitchers[d.side] || !g.pitchers[d.side][d.idx]) return null;
        const p = g.pitchers[d.side][d.idx];
        const er = Math.max(0, p.r - (p.uer || 0));
        const runsTxt = `${numWord(p.r)} run${p.r === 1 ? "" : "s"}${p.r !== er ? ` (${er === 0 ? "none" : numWord(er)} earned)` : ""}`;
        const walked = p.bb === 0 ? "walking none" : `walking ${numWord(p.bb)}`;
        return `${p.name} ${verb} for ${teams[d.side].name}. The pitcher went ${inningsWord(p.outs)}, giving up ${runsTxt} on ${numWord(p.h)} hit${p.h === 1 ? "" : "s"}, striking out ${numWord(p.k)} and ${walked}.`;
    };
    const w = decLine("w", "earned the win"), l = decLine("l", "took the loss"), sv = decLine("s", "picked up the save");
    const pit = [w, l, sv].filter(Boolean);
    if (pit.length) paras.push(pit.join(" "));

    // ---- batting notes, winner first
    [wSide, lSide].forEach((sd) => {
        if (tied && sd === lSide) return;
        const lu = g.lineup[sd] || [];
        const st = g.stats[sd] || [];
        const rows = lu.map((p, i) => ({ p, i, s: st[i] || {} })).filter((r) => r.s.ab || r.s.h || r.s.bb);
        if (!rows.length) return;
        const bits = [];
        const hits = g.hits[sd] || 0;
        bits.push(`${teams[sd].name} tallied ${numWord(hits)} hit${hits === 1 ? "" : "s"} in the game.`);
        const rbiLead = rows.slice().sort((a, b) => (b.s.rbi || 0) - (a.s.rbi || 0))[0];
        if (rbiLead && rbiLead.s.rbi > 0) {
            const pos = POS_NAME[rbiLead.p.pos] || "";
            const spot = SPOTW[rbiLead.i] || `number ${rbiLead.i + 1}`;
            bits.push(`${rbiLead.p.name} led ${teams[sd].name} with ${numWord(rbiLead.s.rbi)} run${rbiLead.s.rbi === 1 ? "" : "s"} batted in from the ${spot} spot in the lineup.`);
            if (pos && rbiLead.s.ab) bits.push(`The ${pos} went ${rbiLead.s.h}-for-${rbiLead.s.ab} on the day.`);
        }
        // "X collected three hits" / "X and Y each collected three hits"
        const collected = (names, what) => names.length === 1
            ? `${names[0]} collected ${what} for ${teams[sd].name}.`
            : `${listJoin(names)} each collected ${what} for ${teams[sd].name}.`;
        const lead = rbiLead && rbiLead.s.rbi > 0 ? rbiLead : null;
        const three = rows.filter((r) => (r.s.h || 0) >= 3 && r !== lead).map((r) => r.p.name);
        if (three.length) bits.push(collected(three, "three hits"));
        const multi = rows.filter((r) => (r.s.h || 0) === 2 && r !== lead).map((r) => r.p.name);
        if (multi.length) bits.push(collected(multi, "multiple hits"));
        const errs = (g.errLog || []).filter((e) => e.side === sd).length;
        if (sd === wSide) bits.push(errs === 0 ? `${teams[sd].name} didn't commit a single error in the field.` : `${teams[sd].name} committed ${numWord(errs)} error${errs === 1 ? "" : "s"} in the field.`);
        paras.push(bits.join(" "));
    });

    // home run roll-call — nameOf resolves the current name (defined above)
    const hrs = scoring.filter((e) => String(e.kind).split(":")[0] === "HR" && nameOf(e));
    if (hrs.length) paras.push(`Home runs: ${listJoin(hrs.map((e) => `${nameOf(e)} (${ordWord(e.i)})`))}.`);

    // the loser's glove, when it mattered
    if (!tied && !live) {
        const le = (g.errLog || []).filter((e) => e.side === lSide).length;
        if (le >= 2) paras.push(`${L} committed ${numWord(le)} errors in the field.`);
    }

    // linescore footer, kept out of the prose so it survives a copy/paste
    const pad = Math.max(A.length, H.length, 12);
    const lineFor = (sd) => `${teams[sd].name.padEnd(pad)} ${g.linescore.map((r) => (r[sd] == null ? "-" : r[sd])).join(" ")}  |  R ${runsIn(g, sd)}  H ${g.hits[sd] || 0}  E ${g.errors[sd] || 0}`;
    const footer = `${lineFor("away")}\n${lineFor("home")}\n\n\u2014 scored with DugoutIQ`;
    return { headline: head, body: paras.join("\n\n"), footer };
};

// Rename a player inside a play-by-play text. Numeric placeholder "names"
// are matched only in the template positions names occupy, so real numbers
// (pitch counts, "3rd", notation) are never touched.
// Resolve a logged play's batter to "#12 Name" using the current lineup. The
// log stores only the raw name (so rename can match it), so the number is looked
// up live at render/export time — keeping renames and number edits correct.
const jerseyForLog = (lineup, e) => {
    if (!e || !e.batter)
        return e ? e.batter : "";
    const lu = (lineup && lineup[e.h === "top" ? "away" : "home"]) || [];
    const hit = lu.find((p) => p.name === e.batter);
    return hit && hit.num != null && String(hit.num).trim() ? `#${String(hit.num).trim()} ${e.batter}` : e.batter;
};
const ordinal = (n) => { const v = n % 100; if (v >= 11 && v <= 13) return `${n}th`;
    return `${n}${["th", "st", "nd", "rd"][n % 10] || "th"}`; };
const renameInLogText = (txt, oldName, nm) => {
    if (typeof txt !== "string" || !oldName || txt.indexOf(oldName) === -1)
        return txt;
    const escRe = oldName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    let out = txt;
    if (/^\d+$/.test(oldName)) {
        out = out.replace(new RegExp("(^|\\u2014\\s|\\u00B7\\s|,\\s|:\\s)" + escRe + "(?=:| (caught|out|picked|scores|steals|removed|takes|to|in)\\b)", "g"), "$1" + nm);
        out = out.replace(new RegExp("(RBI )" + escRe + "(?=$|[^\\w])", "g"), "$1" + nm);
        out = out.replace(new RegExp("(in for )" + escRe + "(?= \\()", "g"), "$1" + nm);
    }
    else {
        out = out.replace(new RegExp("(^|[^\\w])" + escRe + "(?=$|[^\\w])", "g"), "$1" + nm);
    }
    return out;
};
// Repair leftover jersey-number placeholders using the lineup's # field:
// any log entry naming "12" becomes the player whose number is 12. Side-aware
// (top half = away batting), so #12 on each team maps to the right player.
// Heal a finished game that was saved by a build which rolled the inning over
// after the final out: it left an unplayed linescore column and, past the
// scheduled length, a stray "Extra innings" line for a half never played.
const healFinishedGame = (g) => {
    if (!g || !g.over || !Array.isArray(g.linescore) || !Array.isArray(g.log))
        return g;
    // highest inning that actually saw a plate appearance
    let played = 0;
    g.log.forEach((e) => { if (e && e.type === "pa" && e.i > played) played = e.i; });
    if (!played)
        return g;
    // drop trailing columns nobody batted in
    while (g.linescore.length > played) {
        const row = g.linescore[g.linescore.length - 1];
        const empty = (row.away == null || row.away === 0) && (row.home == null || row.home === 0);
        if (!empty)
            break;
        g.linescore.pop();
    }
    // and any inning marker beyond the last inning actually played
    g.log = g.log.filter((e) => !(e && e.type === "ev" && e.i > played && /Extra innings/.test(e.t || "")));
    if (g.inning > played) {
        g.inning = played;
        g.half = "bottom";
    }
    return g;
};
const repairLogNames = (g) => {
    if (!g || !Array.isArray(g.log) || !g.lineup)
        return;
    const byNum = (lu) => {
        const m = {};
        (lu || []).forEach((p) => {
            const num = (p.num || "").trim();
            const name = (p.name || "").trim();
            if (num && name && name !== num)
                m[num] = name;
        });
        return m;
    };
    const bat = { top: byNum(g.lineup.away), bottom: byNum(g.lineup.home) };
    const fld = { top: byNum(g.lineup.home), bottom: byNum(g.lineup.away) };
    g.log.forEach((e) => {
        const side = e.h === "top" ? "top" : "bottom";
        if (e.batter && bat[side][e.batter])
            e.batter = bat[side][e.batter];
        ["t", "result"].forEach((k) => {
            if (typeof e[k] !== "string" || !e[k])
                return;
            const maps = e[k].indexOf("Pitching change") === 0 ? fld[side] : bat[side];
            Object.keys(maps).forEach((num) => { e[k] = renameInLogText(e[k], num, maps[num]); });
        });
    });
    if (g.pitchers && g.lineup) {
        ["away", "home"].forEach((sd) => {
            const m = byNum(g.lineup[sd]);
            (g.pitchers[sd] || []).forEach((pp) => { if (m[pp.name]) pp.name = m[pp.name]; });
        });
    }
};
const fieldNote = (label, seq) => {
    if (!seq || !seq.length) return "";
    if (label === "flyout") return "F" + seq[0];
    if (label === "popup") return "P" + seq[0];
    if (label === "lineout") return "L" + seq[0];
    if (label === "infieldfly") return "IF" + seq[0];
    return seq.join("-"); // groundout / default
};
// Load brand fonts from the app itself, so they work even if index.html is stale.
(function () {
    try {
        if (!document.querySelector('link[href*="fonts.googleapis.com/css2"]')) {
            var l = document.createElement("link");
            l.rel = "stylesheet";
            l.href = "https://fonts.googleapis.com/css2?family=Saira+Condensed:wght@500;600;700;800&family=Patrick+Hand&display=swap";
            document.head.appendChild(l);
        }
    }
    catch (e) { }
})();
const SAVE_KEY = "dugoutiq-save-v1";
const HUB_KEY = "dugoutiq-hub-v1";
const newHubId = () => {
    let out = "";
    const alpha = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no I/O/0/1 to read aloud
    for (let i = 0; i < 6; i++) out += alpha[Math.floor(Math.random() * alpha.length)];
    return out;
};
const readHubId = () => { try {
    let v = (localStorage.getItem(HUB_KEY) || "").trim().toUpperCase();
    if (!/^[A-Z0-9]{4,12}$/.test(v)) { v = newHubId(); localStorage.setItem(HUB_KEY, v); }
    return v;
}
catch (_a) { return ""; } };
const APP_VERSION = "282"; // shown in Settings; keep in step with the sw.js cache version
// ---- Backup & restore ----
const BACKUP_META_KEY = "dugoutiq-backup-meta-v1"; // {code, t} of the last cloud backup
const collectBackup = () => {
    const data = {};
    for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.indexOf("dugoutiq-") === 0 && k !== BACKUP_META_KEY)
            data[k] = localStorage.getItem(k);
    }
    return { v: 1, app: "dugoutiq", t: Date.now(), data };
};
const applyBackup = (payload) => {
    if (!payload || typeof payload.data !== "object")
        throw new Error("Not a DugoutIQ backup");
    // clear existing app data (keep the backup code so future backups continue it)
    const gone = [];
    for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.indexOf("dugoutiq-") === 0 && k !== BACKUP_META_KEY)
            gone.push(k);
    }
    gone.forEach((k) => localStorage.removeItem(k));
    Object.keys(payload.data).forEach((k) => {
        if (k.indexOf("dugoutiq-") === 0 && typeof payload.data[k] === "string")
            localStorage.setItem(k, payload.data[k]);
    });
};
const backupMeta = () => { try {
    return JSON.parse(localStorage.getItem(BACKUP_META_KEY) || "null");
}
catch (_a) {
    return null;
} };
const loadSaved = () => { try {
    return JSON.parse(localStorage.getItem(SAVE_KEY) || "null");
}
catch (_a) {
    return null;
} };
/* --- recovery switches ---------------------------------------------------
   ?safe=1   boot without restoring the in-progress game (saved games kept)
   ?fresh=1  as above, and clear the in-progress autosave entirely
   Both leave saved games, rosters and schedules untouched.
------------------------------------------------------------------------- */
const DG_Q = (() => { try {
    return new URLSearchParams(location.search);
}
catch (_a) {
    return { get: () => null };
} })();
const DG_SAFE = !!(DG_Q.get("safe") || DG_Q.get("fresh"));
if (DG_Q.get("fresh")) {
    try {
        localStorage.removeItem(SAVE_KEY);
    }
    catch (_a) { }
}
const saved0 = DG_SAFE ? null : (() => { try {
    return loadSaved();
}
catch (_a) {
    return null; // a corrupt autosave must not stop the app from starting
} })();
if (saved0 && saved0.game) try {
    const g = saved0.game;
    healFinishedGame(g); // repair a rolled-over final saved by an older build
    if (!g.lineup && saved0.teams) {
        try {
            g.lineup = { away: saved0.teams.away.lineup.map((p) => ({ name: p.name, pos: p.pos || "", num: p.num || "" })), home: saved0.teams.home.lineup.map((p) => ({ name: p.name, pos: p.pos || "", num: p.num || "" })) };
        }
        catch (_a) { }
    }
    if (!g.subs)
        g.subs = { away: [], home: [] };
    if (!g.decisions)
        g.decisions = { w: null, l: null, s: null };
    if (!g.pb)
        g.pb = { away: 0, home: 0 };
    if (!g.errLog)
        g.errLog = [];
    if (!g.scoring)
        g.scoring = [];
    if (!g.orderLocked)
        g.orderLocked = { away: false, home: false };
    if (g.pitchers) {
        ["away", "home"].forEach((sd) => (g.pitchers[sd] || []).forEach((pp) => {
            if (pp.uer == null)
                pp.uer = 0;
            if (pp.wp == null)
                pp.wp = 0;
            if (pp.logName == null)
                pp.logName = pp.name;
            if (pp.num == null) {
                // older save: pull the jersey off the lineup by name
                const roster = (g.lineup && g.lineup[sd]) || [];
                const match = roster.find((pl) => pl.name === pp.name);
                pp.num = match && match.num ? match.num : "";
            }
        }));
    }
}
catch (_a) { }

const LICENSE_KEY_STORE = "dugoutiq-license-v1";
const loadActivation = () => { try {
    return localStorage.getItem(LICENSE_KEY_STORE);
}
catch (_a) {
    return null;
} };
const persistActivation = (k) => { try {
    localStorage.setItem(LICENSE_KEY_STORE, k);
}
catch (_a) { } };
// Fire-and-forget activation ping. Never blocks or surfaces an error — an
// offline scorer at the field must never be held up by this.
const pingActivation = (k) => { try {
    if (!k)
        return;
    fetch("/.netlify/functions/activate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: k }) }).catch(() => { });
}
catch (_a) { } };
const verifyLicense = async (key) => {
    try {
        const r = await fetch("/.netlify/functions/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: key.trim() }) });
        const data = await r.json().catch(() => null);
        if (data && data.ok)
            return { ok: true };
        return { ok: false, message: (data && data.message) || "Key not recognized — check it against your receipt." };
    }
    catch (_a) {
        return { ok: false, message: "Couldn't reach the license server — check your connection and try once; after activation the app works fully offline." };
    }
};
const ROSTERS_KEY = "dugoutiq-rosters-v1";
const loadRosters = () => { try {
    return JSON.parse(localStorage.getItem(ROSTERS_KEY) || "[]");
}
catch (_a) {
    return [];
} };
const persistRosters = (list) => {
    // rosters carry team crests, so they belong in IndexedDB too
    idbWriteKV("rosters", list).catch(() => { });
    try {
    localStorage.setItem(ROSTERS_KEY, JSON.stringify(list));
}
catch (_a) { } };
const GAMES_KEY = "dugoutiq-games-v1";
/* --- saved-game storage -------------------------------------------------
   localStorage tops out around 5MB, which a season of games with team logos
   will exhaust. IndexedDB has no practical ceiling. localStorage is kept as a
   fallback and as the migration source, and is written to only while the games
   still fit, so an older build could still read them.
------------------------------------------------------------------------- */
const IDB_NAME = "dugoutiq";
const IDB_STORE = "games";
let idbHandle = null;
const idbOpen = () => new Promise((resolve) => {
    if (idbHandle)
        return resolve(idbHandle);
    try {
        if (!window.indexedDB)
            return resolve(null);
        const req = window.indexedDB.open(IDB_NAME, 2); // v2 adds the live-save store
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(IDB_STORE))
                db.createObjectStore(IDB_STORE, { keyPath: "id" });
            if (!db.objectStoreNames.contains("livesave"))
                db.createObjectStore("livesave", { keyPath: "id" });
        };
        req.onsuccess = () => { idbHandle = req.result; resolve(idbHandle); };
        req.onerror = () => resolve(null);
    }
    catch (_a) {
        resolve(null);
    }
});
let liveSaveWarned = false;
let idbProven = false; // set once a write to IndexedDB has succeeded
// The in-progress game, kept in IndexedDB so a full localStorage can't roll it
// back. Stored under a fixed id in its own store.
const IDB_SAVE = "livesave";
const idbPutSave = (payload) => idbOpen().then((db) => new Promise((resolve, reject) => {
    if (!db)
        return reject(new Error("no idb"));
    try {
        const tx = db.transaction(IDB_SAVE, "readwrite");
        tx.objectStore(IDB_SAVE).put({ id: 1, payload, at: Date.now() });
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
    }
    catch (e) {
        reject(e);
    }
}));
const idbGetSave = () => idbOpen().then((db) => new Promise((resolve) => {
    if (!db)
        return resolve(null);
    try {
        const req = db.transaction(IDB_SAVE, "readonly").objectStore(IDB_SAVE).get(1);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
    }
    catch (_a) {
        resolve(null);
    }
}));
// small keyed blobs (rosters, schedule, pools) that used to sit in localStorage
const idbWriteKV = (key, val) => idbOpen().then((db) => new Promise((resolve, reject) => {
    if (!db)
        return reject(new Error("no idb"));
    try {
        const tx = db.transaction(IDB_SAVE, "readwrite");
        tx.objectStore(IDB_SAVE).put({ id: "kv:" + key, val, at: Date.now() });
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
    }
    catch (e) {
        reject(e);
    }
}));
const idbReadKV = (key) => idbOpen().then((db) => new Promise((resolve) => {
    if (!db)
        return resolve(null);
    try {
        const req = db.transaction(IDB_SAVE, "readonly").objectStore(IDB_SAVE).get("kv:" + key);
        req.onsuccess = () => resolve(req.result ? req.result.val : null);
        req.onerror = () => resolve(null);
    }
    catch (_a) {
        resolve(null);
    }
}));
const idbAll = () => idbOpen().then((db) => new Promise((resolve) => {
    if (!db)
        return resolve(null);
    try {
        const tx = db.transaction(IDB_STORE, "readonly");
        const req = tx.objectStore(IDB_STORE).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => resolve(null);
    }
    catch (_a) {
        resolve(null);
    }
}));
const idbWriteAll = (list) => idbOpen().then((db) => new Promise((resolve, reject) => {
    if (!db)
        return reject(new Error("no idb"));
    try {
        const tx = db.transaction(IDB_STORE, "readwrite");
        const st = tx.objectStore(IDB_STORE);
        st.clear();
        (list || []).forEach((r) => { if (r && r.id != null) st.put(r); });
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error || new Error("idb write failed"));
        tx.onabort = () => reject(tx.error || new Error("idb write aborted"));
    }
    catch (e) {
        reject(e);
    }
}));
// Ask the browser not to evict us — matters on iOS, where a PWA's data can
// otherwise be cleared after a period of disuse.
try {
    if (navigator.storage && navigator.storage.persist)
        navigator.storage.persist().catch(() => { });
}
catch (_a) { }
const loadGames = () => { try {
    return JSON.parse(localStorage.getItem(GAMES_KEY) || "[]");
}
catch (_a) {
    return [];
} };
const POOLS_KEY = "dugoutiq-pools-v1";
const loadPools = () => { try {
    return JSON.parse(localStorage.getItem(POOLS_KEY) || "{}") || {};
}
catch (_p) {
    return {};
} };
const persistPools = (m) => { try {
    localStorage.setItem(POOLS_KEY, JSON.stringify(m));
}
catch (_p) { } };
/* ===== PHASE 1: the team model ==========================================
   Today a game is the root object and a team is a convenience. That inversion
   is why games get mistagged and lineups get retyped. Here the team becomes a
   real record that games point at.

   This phase is deliberately invisible: it builds the records and a link map
   and changes nothing on screen. The migration is ADDITIVE — it never edits or
   deletes a game, so a wrong guess costs a corrected link, not a season.
========================================================================= */
const lcName = (x) => String(x || "").trim().toLowerCase().replace(/\s+/g, " ");
const TEAMS_KEY = "dugoutiq-teams-v1";
const TEAMLINK_KEY = "dugoutiq-teamlink-v1"; // { gameId: teamId } — kept apart
                                             // from the games so they stay untouched
const newTeamId = () => "t" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
// A club, persisting across seasons. Rosters turn over; the club does not.
const freshTeam = (name) => ({
    id: newTeamId(),
    name: (name || "").trim(),
    color: "", color2: "", logo: "",
    pageOn: true,         // is the season page reachable by its link
    nameMode: "names",    // "names" | "numbers" — what the season page shows

    roster: [],           // [{name, num, pos}]
    seasons: [],          // [{id, label, from, to}]
    isMine: false,        // a club you score for, vs an opponent you only play
    createdAt: Date.now(),
});
const loadTeamsLS = () => { try {
    return JSON.parse(localStorage.getItem(TEAMS_KEY) || "[]") || [];
}
catch (_a) {
    return [];
} };
const loadLinksLS = () => { try {
    return JSON.parse(localStorage.getItem(TEAMLINK_KEY) || "{}") || {};
}
catch (_a) {
    return {};
} };
const persistTeams = (list) => {
    idbWriteKV("teams", list).catch(() => { });
    try {
        localStorage.setItem(TEAMS_KEY, JSON.stringify(list));
    }
    catch (_a) { }
};
const persistLinks = (map) => {
    idbWriteKV("teamlinks", map).catch(() => { });
    try {
        localStorage.setItem(TEAMLINK_KEY, JSON.stringify(map));
    }
    catch (_a) { }
};
// Build team records from what already exists. Runs on everything every time;
// re-running it can only add, never duplicate or remove.
const inferTeams = (games, rosters, schedule, existing) => {
    const byName = {};
    const out = (existing || []).map((t) => Object.assign({}, t));
    out.forEach((t) => { byName[lcName(t.name)] = t; });
    const touch = (name) => {
        const k = lcName(name);
        if (!k)
            return null;
        if (!byName[k]) {
            const t = freshTeam(name);
            byName[k] = t;
            out.push(t);
        }
        return byName[k];
    };
    // saved games: both sides, plus whatever crest they carried
    (games || []).forEach((rec) => {
        ["away", "home"].forEach((sd) => {
            const side = rec && rec[sd];
            if (!side || !side.name)
                return;
            const t = touch(side.name);
            if (!t)
                return;
            if (!t.color && side.color)
                t.color = side.color;
            if (!t.logo && side.logo)
                t.logo = side.logo;
            // a season label, taken from the year the game was played
            const yr = String(rec.date || "").slice(0, 4);
            if (yr && !t.seasons.some((x) => x.label === yr + " Season"))
                t.seasons.push({ id: "s" + yr, label: yr + " Season", from: yr + "-01-01", to: yr + "-12-31" });
        });
    });
    // My Teams: these are the clubs you actually score for, and they carry rosters
    (rosters || []).forEach((r) => {
        const t = touch(r.name);
        if (!t)
            return;
        t.isMine = true;
        if (!t.color && r.color)
            t.color = r.color;
        if (!t.logo && r.logo)
            t.logo = r.logo;
        if (!t.roster.length && Array.isArray(r.lineup))
            t.roster = r.lineup.map((p) => ({ name: p.name, num: p.num || "", pos: p.pos || "" }));
    });
    // fixtures name teams that may not have played yet
    (schedule || []).forEach((r) => { touch(r.away); touch(r.home); });
    out.forEach((t) => t.seasons.sort((a, b) => String(a.label).localeCompare(String(b.label))));
    return out;
};
// Which team does a saved game belong to? Stored apart from the game itself.
const linkGames = (games, teams, existing) => {
    const map = Object.assign({}, existing || {});
    const byName = {};
    (teams || []).forEach((t) => { byName[lcName(t.name)] = t.id; });
    (games || []).forEach((rec) => {
        if (!rec || rec.id == null || map[rec.id])
            return; // never re-link: a correction the user made must stick
        const mine = (teams || []).filter((t) => t.isMine).map((t) => lcName(t.name));
        const a = lcName(rec.away && rec.away.name), h = lcName(rec.home && rec.home.name);
        // prefer a club you score for; otherwise the home side
        const pick = mine.indexOf(h) >= 0 ? h : mine.indexOf(a) >= 0 ? a : h || a;
        if (pick && byName[pick])
            map[rec.id] = byName[pick];
    });
    return map;
};
const SCHED_KEY = "dugoutiq-schedule-v1";
const loadSchedule = () => { try {
    return JSON.parse(localStorage.getItem(SCHED_KEY) || "[]") || [];
}
catch (_s) {
    return [];
} };
const persistSchedule = (list) => { try {
    localStorage.setItem(SCHED_KEY, JSON.stringify(list));
}
catch (_s) { } };
let storageWarned = false;
// A team snapshot without its logo data URL (stored once on the record).
const stripLogos = (t) => {
    if (!t)
        return t;
    const out = {};
    ["away", "home"].forEach((sd) => {
        out[sd] = Object.assign({}, t[sd] || {});
        delete out[sd].logo;
    });
    return out;
};
const persistGames = (list) => {
    // IndexedDB is the real store — localStorage caps at ~5MB and can't be
    // raised. localStorage is still mirrored while the data fits, so an older
    // build could read it; its failure alone is not an error.
    // Only mirror to localStorage until IndexedDB has proven itself. After that
    // the mirror is pure cost: it fills the 5MB budget and starves the autosave.
    // ALWAYS mirror to localStorage. It is the last line of defence and must
    // never be dropped on the strength of an IndexedDB read that might be empty.
    let mirrored = false;
    try {
        localStorage.setItem(GAMES_KEY, JSON.stringify(list));
        mirrored = true;
    }
    catch (_a) { }
    idbWriteKV("gamesBackup", list).catch(() => { }); // independent second copy
    idbWriteAll(list)
        .then(() => {
            storageWarned = false;
            idbProven = true;
            // IDB is authoritative now; drop the localStorage copy so it stops
            // consuming the 5MB budget the autosave and settings share.
            // (localStorage copy is deliberately kept as a safety net)

        })
        .catch(() => {
            if (mirrored || storageWarned)
                return; // localStorage still has it, or we've already warned
            storageWarned = true;
            try {
                alert("STORAGE FULL \u2014 this game was NOT saved.\n\nDelete some old saved games to free space, then call it final again.\n\nGames already posted to the hub can be restored from there.");
            }
            catch (_b) { }
        });
};
// Display name and small trajectory illustration for each contact type.
const CONTACT = {
    ground:["Ground ball","M5 29Q15 8 26 29Q34 18 42 29Q48 24 56 29"],
    line:["Line drive","M5 29Q31 13 56 29"],
    fly:["Fly ball","M5 29Q28 -19 56 29"],
    pop:["Pop-up","M22 29C25 -5 49 -5 56 29"],
    bunt:["Bunt","M28 29Q34 18 42 29Q49 25 56 29"]
};
const SPRAY_ZONES=[[1,400,256],[2,400,329],[3,538,236],[4,480,167],[5,262,236],[6,320,167],[7,193,125],[8,400,71],[9,607,125]];
const GD_PATHS={
 back:'M14 5l-7 7 7 7',
 spray:'M12 21 2 8Q12-2 22 8L12 21M12 21 9 8M12 21l4-9M8 8h2M15 12h2',
 calendar:'M4 5h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1M7 3v4M17 3v4M3 10h18M8 15h2M14 15h2',
 save:'M4 3h12l5 5v13H3V3ZM7 3v6h9V3M7 21v-7h10v7',
 upload:'M3 16v5h18v-5M12 16V3M6 9l6-6 6 6',
 scan:'M3 8V4h4m10 0h4v4M3 16v4h4m10 0h4v-4M7 9h10M7 12h10M7 15h7',
 minus:'M5 12h14',
 ball:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M5 5q8 7 0 14M19 5q-8 7 0 14',
 diamond:'M12 2 2 12l10 10 10-10z M9 12l3-3 3 3-3 3z',
 fan:'M8 8a6 6 0 0 0 0 8m8 0a6 6 0 0 0 0-8M5 5a10 10 0 0 0 0 14m14 0a10 10 0 0 0 0-14M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
 team:'M14 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM2 21v-2c0-6 16-6 16 0v2M17 4a4 4 0 0 1 0 8m2 3q4 1 3 6',
 moon:'M21 14A9.6 9.6 0 0 1 10 3a9.5 9.5 0 1 0 11 11Z',
 sun:'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2',
 plus:'M12 4v16M4 12h16',close:'M5 5l14 14M5 19 19 5',undo:'M8 4 2 10l6 6M3 10h11q8 0 7 10',
 swap:'M3 7h17l-4-4M21 17H4l4 4',flag:'M5 22V3q4-2 8 0t8 0v11q-4 2-8 0t-8 0',
 dots:'M4 12h.2m7.8 0h.2m7.8 0h.2',move:'M12 2v20m-4-4 4 4 4-4M8 6l4-4 4 4M2 12h20m-4-4 4 4-4 4M6 8l-4 4 4 4',
 expand:'M9 3H3v6M15 3h6v6M3 15v6h6M15 21h6v-6',
 bat:'M4 18 15.8 3.6q2.6-3 5-.5t-.6 5L6 20M2 17l5 5M20 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
 list:'M9 6h12M9 12h12M9 18h12M3 6h1m-1 6h1m-1 6h1',
 chart:'M3 9q9-12 18 0l-9 12zM8 17l4-4 4 4M12 13V6',
 download:'M12 3v12m-5-5 5 5 5-5M3 16v5h18v-5',edit:'M3 21l5-1L21 7l-4-4L4 16zM14 6l4 4',
 check:'M3 13l6 6L21 5',book:'M12 6Q7 2 2 4v15q5-2 10 2 5-4 10-2V4q-5-2-10 2v15',
 clock:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 6v6l4 2',tune:'M3 7h3m4 0h11M3 17h11m4 0h3M6 4h4v6H6zM14 14h4v6h-4z'
};

function DugoutScorecard() {
    const [licensed, setLicensed] = useState(() => !!loadActivation());
    const [licenseKey, setLicenseKey] = useState("");
    const [licenseBusy, setLicenseBusy] = useState(false);
    const [licenseErr, setLicenseErr] = useState("");
    const activate = async () => {
        const k = licenseKey.trim();
        if (!k || licenseBusy)
            return;
        setLicenseBusy(true);
        setLicenseErr("");
        try {
            const res = await verifyLicense(k);
            if (res && res.ok) {
                persistActivation(k);
                setLicensed(true);
                pingActivation(k);
            }
            else {
                setLicenseErr((res && res.message) || "That key didn't verify — check it for typos.");
            }
        }
        catch (_a) {
            setLicenseErr("Couldn't reach the license server — check your connection and try again.");
        }
        setLicenseBusy(false);
    };
    // Returning owners: report the stored key once per app load.
    useEffect(() => { pingActivation(loadActivation()); }, []);
    const [phase, setPhase] = useState((saved0 && saved0.phase) || "setup");
    const [teams, setTeams] = useState((saved0 && saved0.teams) || {
        away: { name: "VISITORS", color: "#134A8E", logo: "", coach: "", lineup: freshLineup("Batter") },
        home: { name: "HOME", color: "#B91C1C", logo: "", coach: "", lineup: freshLineup("Batter") },
    });
    const [game, setGame] = useState((saved0 && saved0.game) || null);
    const [baseMenu, setBaseMenu] = useState(null); // which occupied base was tapped
    const [pitchMenuSide, setPitchMenuSide] = useState(null); // null | "away" | "home"
    const [pitchLimit, setPitchLimit] = useState(saved0 && saved0.pitchLimit != null ? saved0.pitchLimit : 85); // 0 = off
    const [division, setDivision] = useState((saved0 && saved0.division) || ""); // "" = off; BNS age division for pitch count rules
    const [sheetOpen, setSheetOpen] = useState(false); // pitch count sheet view
    const [incomingName, setIncomingName] = useState("");
    const [showLog, setShowLog] = useState(false);
    useEffect(() => { try {
        const payload = { phase, teams, game, pitchLimit, division };
        let lsOk = false;
        try {
            localStorage.setItem(SAVE_KEY, JSON.stringify(payload));
            lsOk = true;
            liveSaveWarned = false;
        }
        catch (_b) { }
        // IndexedDB is the primary store. Only shout if BOTH fail — a full
        // localStorage on its own is expected once the games have moved.
        idbPutSave(payload)
            .then(() => {
                idbProven = true;

            })
            .catch(() => {
                if (lsOk || liveSaveWarned)
                    return;
                liveSaveWarned = true;
                setTimeout(() => { try {
                    alert("This game could not be saved \u2014 storage is full.\n\nSettings \u203A Fix a problem \u203A Free up space now.");
                }
                catch (_c) { } }, 0);
            });
    }
    catch (_a) { } }, [phase, teams, game, pitchLimit, division]);
    const [fcMenu, setFcMenu] = useState(false);
    const [fieldPick, setFieldPick] = useState(null); // {label, isK} | null — fielder picker for batted outs
    const [fieldSeq, setFieldSeq] = useState([]); // positions tapped, e.g. [6,3]

    const [sacMenu, setSacMenu] = useState(false);
    const [dpMenu, setDpMenu] = useState(false);
    const [tagMenu, setTagMenu] = useState(false);
    const [subMenu, setSubMenu] = useState(false);
    const [subSide, setSubSide] = useState("away");
    const [subSlot, setSubSlot] = useState(null);
    const [subName, setSubName] = useState("");
    const [subPos, setSubPos] = useState("");
    const [subNum, setSubNum] = useState("");
    const [batterMenu, setBatterMenu] = useState(false);
    const [batName, setBatName] = useState("");
    const [batPos, setBatPos] = useState("");
    const [batNum, setBatNum] = useState("");
    const [decisionsOpen, setDecisionsOpen] = useState(false);
    const [bookChoose, setBookChoose] = useState(false);
    const [confirmNew, setConfirmNew] = useState(false);
    const [shareOpen, setShareOpen] = useState(false);
    const [moreMenu, setMoreMenu] = useState(false); // wild pitch / passed ball / interference
    const [dpKind, setDpKind] = useState("ground"); // "ground" (force) | "caught" (doubled off)
    const [crMenu, setCrMenu] = useState(null); // base string — courtesy runner picker
    const [storyOpen, setStoryOpen] = useState(null); // {headline, body}
    const [storyCopied, setStoryCopied] = useState(false);
    const [tpMenu, setTpMenu] = useState(false); // triple play picker
    const [tpSel, setTpSel] = useState([]); // bases of the two runners retired
    const [rhbMenu, setRhbMenu] = useState(false); // runner hit by batted ball — pick which runner
    const LIVE_KEY = "dugoutiq-live-v1";
    const loadLive = () => {
        try {
            return JSON.parse(localStorage.getItem(LIVE_KEY) || "null") || {};
        }
        catch (_a) {
            return {};
        }
    };
    const [liveCode, setLiveCode] = useState(() => loadLive().code || null); // spectator share code
    const [liveOn, setLiveOn] = useState(() => !!loadLive().on); // broadcasting?
    const [liveList, setLiveList] = useState(() => !!loadLive().list); // listed on public hub?
    const [liveVideo, setLiveVideo] = useState(() => loadLive().video || ""); // optional YouTube/StreamYard live video link
    const [liveOpen, setLiveOpen] = useState(false);
    const [settingsOpen, setSettingsOpen] = useState(false);
    // ---- Backup & restore state ----
    const [bkMeta, setBkMeta] = useState(backupMeta); // {code,t} | null
    const [bkBusy, setBkBusy] = useState(false);
    const [bkMsg, setBkMsg] = useState(null); // {ok, text} | null
    const [restoreIn, setRestoreIn] = useState("");
    const runBackup = async () => {
        setBkBusy(true);
        setBkMsg(null);
        try {
            const payload = collectBackup();
            const body = JSON.stringify({ code: (bkMeta && bkMeta.code) || undefined, payload });
            if (body.length > 4.2 * 1024 * 1024)
                throw new Error("Backup is very large — use Export file instead");
            const r = await fetch("/.netlify/functions/backup", { method: "POST", headers: { "Content-Type": "application/json" }, body });
            const d = await r.json().catch(() => ({}));
            if (!r.ok || !d.ok)
                throw new Error(d.message || "Backup failed");
            const meta = { code: d.code, t: d.t || Date.now() };
            localStorage.setItem(BACKUP_META_KEY, JSON.stringify(meta));
            setBkMeta(meta);
            setBkMsg({ ok: true, text: "Backed up. Keep your code somewhere safe — it's how you restore." });
        }
        catch (e) {
            setBkMsg({ ok: false, text: (e && e.message) || "Backup failed — are you online?" });
        }
        setBkBusy(false);
    };
    const runRestore = async () => {
        const code = restoreIn.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
        if (code.length !== 12) {
            setBkMsg({ ok: false, text: "Enter the 12-character backup code." });
            return;
        }
        if (!window.confirm("Restore this backup? Everything currently in the app on this device (games, teams, settings) will be replaced."))
            return;
        setBkBusy(true);
        setBkMsg(null);
        try {
            const r = await fetch("/.netlify/functions/backup?code=" + code);
            const d = await r.json().catch(() => ({}));
            if (!r.ok || !d.ok || !d.payload)
                throw new Error(d.message || "No backup found for that code");
            applyBackup(d.payload);
            localStorage.setItem(BACKUP_META_KEY, JSON.stringify({ code, t: (d.payload && d.payload.t) || Date.now() }));
            window.location.reload();
        }
        catch (e) {
            setBkMsg({ ok: false, text: (e && e.message) || "Restore failed — are you online?" });
            setBkBusy(false);
        }
    };
    const exportBackupFile = () => {
        try {
            const payload = collectBackup();
            const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = "DugoutIQ-backup-" + new Date().toISOString().slice(0, 10) + ".json";
            document.body.appendChild(a);
            a.click();
            a.remove();
            setBkMsg({ ok: true, text: "Backup file downloaded. Keep it somewhere safe (works offline)." });
        }
        catch (e) {
            setBkMsg({ ok: false, text: "Couldn't create the file on this device." });
        }
    };
    const importBackupFile = (ev) => {
        const f = ev.target.files && ev.target.files[0];
        ev.target.value = "";
        if (!f)
            return;
        if (!window.confirm("Restore from this file? Everything currently in the app on this device (games, teams, settings) will be replaced."))
            return;
        const rd = new FileReader();
        rd.onload = () => {
            try {
                const payload = JSON.parse(String(rd.result || ""));
                applyBackup(payload);
                window.location.reload();
            }
            catch (e) {
                setBkMsg({ ok: false, text: "That file isn't a DugoutIQ backup." });
            }
        };
        rd.readAsText(f);
    };
    const [liveCopied, setLiveCopied] = useState(false);
    const [themeColor, setThemeColor] = useState(() => { try {
        return localStorage.getItem("dugoutiq-theme-color") || "#fd7500";
    }
    catch (_a) {
        return "#fd7500";
    } });
    const [themeLogo, setThemeLogo] = useState(() => { try {
        return localStorage.getItem("dugoutiq-theme-logo") || "";
    }
    catch (_a) {
        return "";
    } });
    const [recapPreview, setRecapPreview] = useState(null); // {dataUrl, canShare}
    const [importOpen, setImportOpen] = useState(false);
    const [importText, setImportText] = useState("");
    const [setupMsg, setSetupMsg] = useState("");
    const [history, setHistory] = useState([]);
    /* ---------------- setup helpers ---------------- */
    const setTeamName = (side, name) => setTeams((t) => (Object.assign(Object.assign({}, t), { [side]: Object.assign(Object.assign({}, t[side]), { name }) })));
    const PRESET_TEAM_COLORS = [
        "#134A8E", "#1D4ED8", "#0E7490", "#15803D",
        "#B91C1C", "#C2410C", "#7E22CE", "#0F172A",
    ];
    const teamColor = (side) => (teams[side] && teams[side].color) || (side === "away" ? "#134A8E" : "#B91C1C");
    const setTeamColor = (side, color) => setTeams((t) => (Object.assign(Object.assign({}, t), { [side]: Object.assign(Object.assign({}, t[side]), { color }) })));
    const setTeamLogo = (side, logo) => setTeams((t) => (Object.assign(Object.assign({}, t), { [side]: Object.assign(Object.assign({}, t[side]), { logo: logo || "" }) })));
    // Pull the dominant vivid color out of a logo (skips white/black/grey + transparent).
    const dominantColor = (ctx, w, h) => {
        try {
            const data = ctx.getImageData(0, 0, w, h).data;
            const buckets = {};
            let best = null, bestN = 0;
            for (let i = 0; i < data.length; i += 4) {
                const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
                if (a < 128)
                    continue;
                const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
                if (mx > 235 && mn > 235)
                    continue; // near-white
                if (mx < 35)
                    continue; // near-black
                if (mx - mn < 28 && mx < 200)
                    continue; // dull grey
                const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
                const c = buckets[key] || (buckets[key] = { r: 0, g: 0, b: 0, n: 0 });
                c.r += r;
                c.g += g;
                c.b += b;
                c.n++;
                if (c.n > bestN) {
                    bestN = c.n;
                    best = c;
                }
            }
            if (!best || !bestN)
                return null;
            let r = Math.round(best.r / best.n), g = Math.round(best.g / best.n), b = Math.round(best.b / best.n);
            const mx = Math.max(r, g, b); // lift very dark colors so the name stays readable on navy
            if (mx > 0 && mx < 110) {
                const f = 150 / mx;
                r = Math.min(255, Math.round(r * f));
                g = Math.min(255, Math.round(g * f));
                b = Math.min(255, Math.round(b * f));
            }
            return "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
        }
        catch (_a) {
            return null;
        }
    };
    const onLogoPick = (side, e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = "";
        if (!file)
            return;
        const reader = new FileReader();
        reader.onload = () => {
            const img = new Image();
            img.onload = () => {
                const max = 96; // resize so logos stay small in storage / broadcasts
                const scale = Math.min(max / img.width, max / img.height, 1);
                const w = Math.max(1, Math.round(img.width * scale));
                const h = Math.max(1, Math.round(img.height * scale));
                const cv = document.createElement("canvas");
                cv.width = w;
                cv.height = h;
                const ctx = cv.getContext("2d");
                ctx.drawImage(img, 0, 0, w, h);
                try {
                    setTeamLogo(side, cv.toDataURL("image/png"));
                }
                catch (_a) { }
                const dc = dominantColor(ctx, w, h); // auto-match team color to the logo
                if (dc)
                    setTeamColor(side, dc);
            };
            img.src = reader.result;
        };
        reader.readAsDataURL(file);
    };
    const onThemeLogoPick = (e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = "";
        if (!file)
            return;
        const reader = new FileReader();
        reader.onload = () => {
            const img = new Image();
            img.onload = () => {
                const max = 160;
                const scale = Math.min(max / img.width, max / img.height, 1);
                const w = Math.max(1, Math.round(img.width * scale));
                const h = Math.max(1, Math.round(img.height * scale));
                const cv = document.createElement("canvas");
                cv.width = w;
                cv.height = h;
                cv.getContext("2d").drawImage(img, 0, 0, w, h);
                try {
                    setThemeLogo(cv.toDataURL("image/png"));
                }
                catch (_a) { }
            };
            img.src = reader.result;
        };
        reader.readAsDataURL(file);
    };
    useEffect(() => {
        try {
            localStorage.setItem("dugoutiq-theme-color", themeColor);
            localStorage.setItem("dugoutiq-theme-logo", themeLogo);
        }
        catch (_a) { }
    }, [themeColor, themeLogo]);
    // ---- Scan a lineup card photo into the batting order ----
    const [scanBusy, setScanBusy] = useState(null); // side | null
    const [scanMsg, setScanMsg] = useState(null); // {side, ok, text} | null
    const scanLineup = (side, file) => {
        if (!file)
            return;
        setScanBusy(side);
        setScanMsg(null);
        const img = new Image();
        const url = URL.createObjectURL(file);
        img.onload = async () => {
            try {
                const MAX = 1400;
                const sc = Math.min(1, MAX / Math.max(img.width, img.height));
                const cv = document.createElement("canvas");
                cv.width = Math.round(img.width * sc);
                cv.height = Math.round(img.height * sc);
                cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
                URL.revokeObjectURL(url);
                const b64 = cv.toDataURL("image/jpeg", 0.8).split(",")[1];
                const r = await fetch("/.netlify/functions/scan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ image: b64 }) });
                const d = await r.json().catch(() => ({}));
                if (!r.ok || !d.ok || !Array.isArray(d.players) || !d.players.length)
                    throw new Error((d && d.message) || "Couldn't read that photo");
                setTeams((t) => (Object.assign(Object.assign({}, t), { [side]: Object.assign(Object.assign({}, t[side]), { lineup: d.players.slice(0, MAX_BATTERS).map((pl) => ({
                            name: pl.name || (pl.num ? pl.num : ""),
                            num: pl.num || "",
                            pos: POSITIONS.includes(pl.pos) ? pl.pos : "",
                            posHist: POSITIONS.includes(pl.pos) && pl.pos ? [pl.pos] : [],
                        })) }) })));
                setScanMsg({ side, ok: true, text: "Read " + d.players.length + " batters — check names & numbers, then fix any misreads." });
            }
            catch (e) {
                setScanMsg({ side, ok: false, text: (e && e.message) || "Scan failed — are you online?" });
            }
            setScanBusy(null);
        };
        img.onerror = () => { URL.revokeObjectURL(url); setScanMsg({ side, ok: false, text: "Couldn't open that photo." }); setScanBusy(null); };
        img.src = url;
    };
    const setPlayer = (side, idx, field, value) => setTeams((t) => {
        const lineup = t[side].lineup.map((p, i) => i === idx ? Object.assign(Object.assign({}, p), { [field]: value }) : p);
        return Object.assign(Object.assign({}, t), { [side]: Object.assign(Object.assign({}, t[side]), { lineup }) });
    });
    const addPlayer = (side) => setTeams((t) => {
        if (t[side].lineup.length >= MAX_BATTERS)
            return t;
        const lineup = [
            ...t[side].lineup,
            { name: `Batter ${t[side].lineup.length + 1}`, pos: "", num: "" },
        ];
        return Object.assign(Object.assign({}, t), { [side]: Object.assign(Object.assign({}, t[side]), { lineup }) });
    });
    const removePlayer = (side, idx) => setTeams((t) => {
        if (t[side].lineup.length <= MIN_BATTERS)
            return t;
        const lineup = t[side].lineup.filter((_, i) => i !== idx);
        return Object.assign(Object.assign({}, t), { [side]: Object.assign(Object.assign({}, t[side]), { lineup }) });
    });
    /* --- My Teams: saved roster library --- */
    const [rosters, setRosters] = useState(loadRosters);
    const [teamPickSide, setTeamPickSide] = useState(null); // which side to load into
    const [confirmRosterDel, setConfirmRosterDel] = useState(null);
    /* --- Saved Games: finished-game archive --- */
    const [games, setGames] = useState(loadGames); // localStorage first (instant), IDB replaces it below
    useEffect(() => {
        let gone = false;
        idbAll().then((rows) => {
            if (gone || rows == null)
                return; // no IndexedDB — carry on with localStorage
            const local = loadGames();
            if (!rows.length && local.length) {
                // first run on this build: move what's in localStorage across,
                // then release the space it was using
                idbWriteAll(local).catch(() => { });
                return;
            }
            // merge, preferring whichever copy of a game was saved last
            const byId = {};
            rows.concat(local).forEach((r) => {
                if (!r || r.id == null)
                    return;
                const cur = byId[r.id];
                if (!cur || (r.savedAt || 0) > (cur.savedAt || 0))
                    byId[r.id] = r;
            });
            const merged = Object.keys(byId).map((k) => byId[k]);
            if (merged.length !== rows.length)
                idbWriteAll(merged).catch(() => { });
            setGames(merged);
            // IndexedDB has them — drop the localStorage duplicate now rather
            // than waiting for the next save, so space is freed immediately.

        });
        return () => { gone = true; };
    }, []);
    const [gamesOpen, setGamesOpen] = useState(false);
    const [seasonOpen, setSeasonOpen] = useState(false);
    const [seasonTeam, setSeasonTeam] = useState("");
    const [seasonTab, setSeasonTab] = useState("bat");
    const [seasonSort, setSeasonSort] = useState({ col: "ab", dir: -1 });
    const [confirmGameDel, setConfirmGameDel] = useState(null);
    const [gameDate, setGameDate] = useState(() => new Date().toISOString().slice(0, 10));
    const [pbpOpen, setPbpOpen] = useState(false);
    const [pbpEdit, setPbpEdit] = useState(null);
    const [pbpText, setPbpText] = useState("");
    const archivedIdRef = useRef(null);
    const archiveGame = (g) => {
        if (!g)
            return;
        const sumRuns = (side) => g.linescore.reduce((s, r) => s + (r[side] || 0), 0);
        const record = {
            id: g.id || Date.now(),
            savedAt: Date.now(),
            date: g.date || null, // the date the game was PLAYED — never changes
            gameType: g.gameType || gameType || "season",
            eventName: (g.eventName || eventName || "").trim(),
            away: { name: teams.away.name, color: teams.away.color || "", logo: teams.away.logo || "" },
            home: { name: teams.home.name, color: teams.home.color || "", logo: teams.home.logo || "" },
            awayRuns: sumRuns("away"),
            homeRuns: sumRuns("home"),
            // the hub code this game was broadcast under (often a fixture's) —
            // without it, re-posting mints a new code and duplicates the card
            liveCode: liveCode || null,
            gameTime: gameTime || "",
            fieldName: (fieldName || "").trim(),
            gnum: gameNum || "",
            stage: stage || "",
            // Logos live on the record above; keeping a second copy inside the
            // snapshot doubled the image data in every single saved game.
            snapshot: { teams: stripLogos(snapshot(teams)), game: snapshot(g), pitchLimit, division },
        };
        // The fixture this was scored from is finished now: same code, same game.
        if (record.liveCode) {
            setSchedule((list) => {
                if (!list.some((r) => r.code === record.liveCode && !r.played)) return list;
                const next = list.map((r) => (r.code === record.liveCode ? Object.assign({}, r, { played: true }) : r));
                persistSchedule(next);
                return next;
            });
        }
        setGames((list) => {
            const prev = list.find((x) => x.id === record.id);
            if (prev) {
                // re-archiving an existing game must not shift its dates
                if (prev.savedAt)
                    record.savedAt = prev.savedAt;
                if (!record.date && prev.date)
                    record.date = prev.date;
            }
            const next = [record, ...list.filter((x) => x.id !== record.id)].slice(0, 100);
            persistGames(next);
            return next;
        });
    };
    const reopenGame = (record) => {
        // A game restored from the hub has scores and play-by-play but no box
        // score, so there is nothing to reopen. Say so rather than crashing.
        if (!record || !record.snapshot || !record.snapshot.game) {
            // no box score to reopen, but the narrative is worth reading
            setArchiveView(record);
            return;
        }
        if (record && record.snapshot && record.snapshot.game)
            healFinishedGame(record.snapshot.game);
        // Opening an old game is review, not a broadcast. Leaving the live push
        // running meant the reopened game was published under whatever code was
        // last active — overwriting a different game's card on the hub.
        const g0 = record && record.snapshot && record.snapshot.game;
        if (g0 && g0.over) {
            setLiveOn(false);
            setLiveCode(record.liveCode || null);
        }
        const snap = record.snapshot || {};
        // logos are stored once, on the record — merge them back in
        if (snap.teams)
            setTeams((() => {
            const t = snapshot(snap.teams);
            ["away", "home"].forEach((sd) => {
                if (t[sd] && !t[sd].logo && record[sd] && record[sd].logo)
                    t[sd].logo = record[sd].logo;
                if (t[sd] && !t[sd].color && record[sd] && record[sd].color)
                    t[sd].color = record[sd].color;
            });
            return t;
        })());
        if (snap.game) {
            const g0 = snapshot(snap.game);
            repairLogNames(g0); // heal jersey-number placeholders via the lineup's # field
            setGame(g0);
        }
        if (typeof snap.pitchLimit !== "undefined")
            setPitchLimit(snap.pitchLimit);
        setDivision(snap.division || "");
        // These feed the hub card. Leaving them stale meant a later push blanked
        // the card's date, number and stage.
        if (record.date)
            setGameDate(record.date);
        setGameNum(String(record.gnum || ""));
        setStage(record.stage || "");
        setRunCap(snap.runCap == null ? 0 : snap.runCap);
        setCapLastOpen(snap.capLastOpen == null ? true : !!snap.capLastOpen);
        if (snap.noWalk)
            setNoWalk({ away: !!snap.noWalk.away, home: !!snap.noWalk.home });
        setExtraRunner(snap.extraRunner === true ? "second" : (snap.extraRunner || "off"));
        setMercy(snap.mercy || "");
        setGameType(snap.gameType || "season");
        setEventName(snap.eventName || "");
        setGameTime(snap.gameTime || "");
        setFieldName(snap.fieldName || "");
        archivedIdRef.current = record.id; // already saved — don't re-archive on the over-effect
        setHistory([]);
        setPhase("game");
        setGamesOpen(false);
    };
    /* --- replay controls: walk a finished game's log pitch by pitch --- */
    const replayStop = () => {
        if (replayTimer.current)
            clearTimeout(replayTimer.current);
        replayTimer.current = null;
        setReplayPlaying(false);
    };
    const replayClose = () => { replayStop(); setReplay(null); setReplayIdx(0); };
    const openReplay = (record) => {
        const snap = record && record.snapshot;
        const gm = snap && snap.game;
        if (!gm || !gm.log || !gm.log.length) {
            mutate((g) => (g.lastPlay = "That game has no play log to replay"));
            return;
        }
        const steps = buildReplaySteps(gm);
        if (!steps.length) {
            mutate((g) => (g.lastPlay = "Nothing to replay in that game"));
            return;
        }
        replayStop();
        setReplayIdx(0);
        try {
            const probe = new Image();
            probe.onload = () => setRpBgOk(true);
            probe.onerror = () => setRpBgOk(false);
            probe.src = "replay-bg.png";
        }
        catch (_b) {
            setRpBgOk(false);
        }
        setReplay({
            steps,
            teams: snap.teams || { away: record.away, home: record.home },
            title: `${record.away.name} ${record.awayRuns} — ${record.homeRuns} ${record.home.name}`,
        });
        setGamesOpen(false);
    };
    const replayStep = (delta) => {
        replayStop();
        setReplayIdx((i) => {
            const max = replay ? replay.steps.length - 1 : 0;
            return Math.max(0, Math.min(max, i + delta));
        });
    };
    const replayPlay = () => {
        if (!replay)
            return;
        setReplayPlaying(true);
        const tick = () => {
            setReplayIdx((i) => {
                const last = replay.steps.length - 1;
                if (i >= last) {
                    setReplayPlaying(false);
                    replayTimer.current = null;
                    return last;
                }
                replayTimer.current = setTimeout(tick, 1500 * replaySpeed);
                return i + 1;
            });
        };
        replayTimer.current = setTimeout(tick, 500);
    };
    // Publish a finished, saved game to the hub. Rebuilds the same snapshot the
    // live push sends, from the record rather than the in-progress game — so a
    // tournament that's already over can be put up, and finished games stay
    // openable with their full play-by-play rather than just a score.
    // A fixture is just two names, so borrow the colour/logo from the current
    // teams or any saved game with that club in it.
    const teamCrest = (name, rosterFirst) => {
        const k = lc(name);
        if (!k)
            return { color: "", color2: "", logo: "" };
        // A saved club is the best source for its own colours — the roster
        // store never carried a trim colour.
        for (const c of teams2) {
            if (lcName(c.name) === lcName(name) && (c.logo || c.color))
                return { color: c.color || "", color2: c.color2 || "", logo: c.logo || "" };
        }
        if (rosterFirst) {
            for (const r of rosters) {
                if (lc(r.name) === k && (r.logo || r.color))
                    return { color: r.color || "", logo: r.logo || "" };
            }
        }
        for (const sd of ["away", "home"]) {
            if (lc(teams[sd].name) === k)
                return { color: teams[sd].color || "", logo: teams[sd].logo || "" };
        }
        for (const r of rosters) {
            if (lc(r.name) === k && (r.logo || r.color))
                return { color: r.color || "", logo: r.logo || "" };
        }
        for (const rec of games) {
            for (const sd of ["away", "home"]) {
                if (rec[sd] && lc(rec[sd].name) === k && (rec[sd].logo || rec[sd].color))
                    return { color: rec[sd].color || "", logo: rec[sd].logo || "" };
            }
        }
        return { color: "", logo: "" };
    };
    const poolOf = (name) => (pools[lc(name)] || "").trim().toUpperCase();
    const setPoolFor = (name, val) => {
        const next = Object.assign({}, pools);
        const k = lc(name);
        if ((val || "").trim())
            next[k] = val.trim().toUpperCase();
        else
            delete next[k];
        setPools(next);
        persistPools(next);
    };
    // Take a game off the hub (a duplicate, or one posted by mistake).
    const unlistSavedGame = (rec) => {
        const code = rec && rec.liveCode;
        if (!code)
            return false;
        fetch(LIVE_ENDPOINT, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ hub: hubId, code, list: false, snap: { v: APP_VERSION, unlisted: true } }),
        }).catch(() => { });
        setGames((list) => {
            const next = list.map((r) => (r.id === rec.id ? Object.assign({}, r, { liveCode: null }) : r));
            persistGames(next);
            return next;
        });
        return true;
    };
    // Everything currently listed on the hub, straight from the index — the only
    // reliable way to clear a stray, since the app can't know about entries it
    // didn't publish (or published before it started recording codes).
    const loadHubList = () => {
        setHubList({ loading: true, games: [] });
        fetch(LIVE_ENDPOINT + "?list=1&h=" + encodeURIComponent(hubId), { cache: "no-store" })
            .then((r) => r.json())
            .then((d) => setHubList({ loading: false, games: (d && d.games) || [] }))
            .catch(() => setHubList({ loading: false, games: [], error: true }));
    };
    const unlistCode = (code) => {
        if (!code)
            return;
        fetch(LIVE_ENDPOINT, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ hub: hubId, code, list: false, snap: { v: APP_VERSION, unlisted: true } }),
        }).catch(() => { });
        setHubList((h) => ({ loading: false, games: (h.games || []).filter((g) => g.code !== code) }));
        setGames((list) => {
            const next = list.map((r) => (r.liveCode === code ? Object.assign({}, r, { liveCode: null }) : r));
            persistGames(next);
            return next;
        });
    };
    // Stable per-game hub code: same record, same code, every time.
    const codeForRecord = (rec) => {
        const seed = String((rec && rec.id) || 0) + "|" + String((rec && rec.date) || "");
        let h = 5381;
        for (let i = 0; i < seed.length; i++)
            h = ((h * 33) ^ seed.charCodeAt(i)) >>> 0;
        const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
        let out = "G";
        for (let i = 0; i < 5; i++) {
            out += A[h % A.length];
            h = Math.floor(h / A.length) + 7;
        }
        return out;
    };
    // Post a saved game, reusing whatever code it is ALREADY listed under. Games
    // posted before the app recorded codes would otherwise get a fresh code and
    // leave their old card behind as a duplicate.
    // Anything the record is missing comes from the schedule fixture — a game
    // saved before the app stored game numbers would otherwise publish blanks
    // over details the card already had.
    const enrichFromSchedule = (rec) => {
        const f = schedule.find((r) => lc(r.away) === lc(rec.away && rec.away.name)
            && lc(r.home) === lc(rec.home && rec.home.name)
            && String(r.date || "") === String(rec.date || ""));
        if (!f)
            return rec;
        return Object.assign({}, rec, {
            gnum: rec.gnum || f.gnum || "",
            gameTime: rec.gameTime || f.time || "",
            fieldName: rec.fieldName || f.field || "",
            stage: rec.stage || f.stage || "",
            eventName: rec.eventName || f.event || "",
            liveCode: rec.liveCode || f.code || null,
        });
    };
    // Rebuild saved games from the hub. The relay keeps the full snapshot per
    // code, so anything that was posted can come back after a failed local save.
    // Build a run of weekly fixtures. A league season is a pattern, not twenty
    // separate entries: same opponent slot, same night, alternating home/away.
    const makeRun = (f) => {
        const n = Math.max(1, Math.min(60, Number(f.count) || 0));
        const every = Math.max(1, Number(f.every) || 1);
        const start = Date.parse((f.start || gameDate) + "T12:00:00");
        if (isNaN(start))
            return;
        const want = Number(f.day);
        const d0 = new Date(start);
        // roll forward to the first matching weekday
        while (d0.getDay() !== want)
            d0.setDate(d0.getDate() + 1);
        const opps = (f.opp || "").split(",").map((x) => x.trim()).filter(Boolean);
        const rows = [];
        for (let i = 0; i < n; i++) {
            const d = new Date(d0.getTime());
            d.setDate(d.getDate() + i * 7 * every);
            const opp = opps.length ? opps[i % opps.length] : "";
            const home = f.homeFirst ? (i % 2 === 0) : (i % 2 === 1);
            rows.push({
                id: Date.now() + i * 7 + Math.floor(Math.random() * 999),
                code: "S" + Math.random().toString(36).slice(2, 7).toUpperCase(),
                gnum: String(i + 1),
                away: home ? opp : (f.us || ""),
                home: home ? (f.us || "") : opp,
                date: d.toISOString().slice(0, 10),
                time: f.time || "", field: (f.field || "").trim(),
                stage: "", event: schedEvent.trim(), played: false, kind: schedMode,
            });
        }
        saveSchedule(schedule.concat(rows));
        setBulkAdd(null);
    };
    const retagGame = (rec, ev, type, stage, gnum) => {
        const evn = (ev || "").trim();
        setGames((list) => {
            const next = list.map((r) => {
                if (r.id !== rec.id)
                    return r;
                const c = Object.assign({}, r, {
                    eventName: evn,
                    gameType: type || "season",
                    stage: (stage || "").trim(),
                    gnum: String(gnum || "").trim(),
                });
                // the snapshot carries its own copy — keep the two in step or the
                // season filter and the arms board will disagree
                if (c.snapshot && c.snapshot.game)
                    c.snapshot = Object.assign({}, c.snapshot, { game: Object.assign({}, c.snapshot.game, {
                            eventName: evn, gameType: type || "season" }) });
                return c;
            });
            persistGames(next);
            return next;
        });
        setRetag(null);
    };
    const fixSavedScore = (rec, awayR, homeR) => {
        const a = Math.max(0, Number(awayR) || 0), h = Math.max(0, Number(homeR) || 0);
        setGames((list) => {
            const next = list.map((r) => {
                if (r.id !== rec.id)
                    return r;
                const c = Object.assign({}, r, { awayRuns: a, homeRuns: h });
                const g = c.snapshot && c.snapshot.game;
                if (g && Array.isArray(g.linescore) && g.linescore.length) {
                    // put the correction in the last inning that side batted, so
                    // the linescore still adds up to the final score
                    const ls = g.linescore.map((row) => Object.assign({}, row));
                    ["away", "home"].forEach((sd) => {
                        const want = sd === "away" ? a : h;
                        const have = ls.reduce((t, row) => t + (row[sd] || 0), 0);
                        const diff = want - have;
                        if (!diff)
                            return;
                        let idx = -1;
                        for (let i = ls.length - 1; i >= 0; i--) {
                            if (ls[i][sd] != null) { idx = i; break; }
                        }
                        if (idx < 0)
                            idx = ls.length - 1;
                        ls[idx][sd] = Math.max(0, (ls[idx][sd] || 0) + diff);
                    });
                    c.snapshot = Object.assign({}, c.snapshot, { game: Object.assign({}, g, { linescore: ls }) });
                }
                return c;
            });
            persistGames(next);
            return next;
        });
        setFixScore(null);
    };
    // Search every store for saved games and merge whatever is found. Deliberately
    // additive: nothing is deleted, and the largest set wins.
    const viewRestored = (rec) => setArchiveView(rec);
    const runRecovery = () => {
        const found = {};
        const note = [];
        const add = (list, where) => {
            let n = 0;
            (list || []).forEach((r) => {
                if (!r || r.id == null)
                    return;
                const cur = found[r.id];
                if (!cur || (r.savedAt || 0) > (cur.savedAt || 0))
                    found[r.id] = r;
                n += 1;
            });
            note.push(`${where}: ${n}`);
        };
        add(games, "in the app");
        try {
            add(JSON.parse(localStorage.getItem(GAMES_KEY) || "[]"), "browser storage");
        }
        catch (_a) {
            note.push("browser storage: unreadable");
        }
        idbAll().then((rows) => {
            add(rows || [], "main store");
            return idbReadKV("gamesBackup");
        }).then((bk) => {
            add(bk || [], "backup slot");
            const all = Object.keys(found).map((k) => found[k])
                .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
            if (!all.length) {
                try {
                    alert("No saved games found in any store.\n\n" + note.join("\n"));
                }
                catch (_b) { }
                return;
            }
            if (all.length <= games.length) {
                try {
                    alert(`Nothing extra found.\n\n${note.join("\n")}\n\nYou already have ${games.length}.`);
                }
                catch (_b) { }
                return;
            }
            if (!confirm(`Found ${all.length} games.\n\n${note.join("\n")}\n\nRestore all ${all.length}?`))
                return;
            setGames(all);
            persistGames(all);
            idbWriteKV("gamesBackup", all).catch(() => { }); // second copy from here on
            try {
                alert(`Restored ${all.length} games.`);
            }
            catch (_b) { }
        });
    };
    const repairFromHub = (rec) => {
        const code = rec && rec.liveCode;
        if (!code) {
            try {
                alert("This game was never shared live, so there's no copy on the relay to repair from.");
            }
            catch (_a) { }
            return;
        }
        fetch(`${LIVE_ENDPOINT}?code=${encodeURIComponent(code)}`, { cache: "no-store" })
            .then((r) => r.json())
            .then((d) => {
                const snap = d && d.snap;
                if (!snap || !Array.isArray(snap.linescore)) {
                    try {
                        alert("Nothing usable came back for that game.");
                    }
                    catch (_a) { }
                    return;
                }
                const g = rec.snapshot && rec.snapshot.game;
                const haveL = g && Array.isArray(g.log) ? g.log.length : 0;
                const gotL = Array.isArray(snap.log) ? snap.log.length : 0;
                const sA = Number(snap.away && snap.away.runs) || 0;
                const sH = Number(snap.home && snap.home.runs) || 0;
                if (!confirm(`Relay copy: ${snap.away && snap.away.name} ${sA} \u2014 ${sH} ${snap.home && snap.home.name}, `
                    + `${snap.linescore.length} innings, ${gotL} play-by-play entries.\n\n`
                    + `Saved copy: ${rec.awayRuns} \u2014 ${rec.homeRuns}, ${haveL} entries.\n\n`
                    + `Replace the linescore, score and play-by-play with the relay copy?\n\n`
                    + `Player stats and the scorebook grid were never sent to the relay, so those stay as they are.`))
                    return;
                setGames((list) => {
                    const next = list.map((r) => {
                        if (r.id !== rec.id)
                            return r;
                        const c = Object.assign({}, r, { awayRuns: sA, homeRuns: sH });
                        const base = (r.snapshot && r.snapshot.game) || {};
                        c.snapshot = Object.assign({}, r.snapshot || {}, { game: Object.assign({}, base, {
                                linescore: snap.linescore.map((x) => ({ away: x.away, home: x.home })),
                                inning: snap.inning || base.inning,
                                half: snap.half || base.half,
                                over: true,
                                // the relay's log is the display form; keep it so the
                                // play-by-play reads correctly even though it isn't
                                // the app's native shape
                                relayLog: snap.log || [],
                            }) });
                        return c;
                    });
                    persistGames(next);
                    return next;
                });
                try {
                    alert("Repaired from the relay copy.");
                }
                catch (_a) { }
            })
            .catch(() => { try {
                alert("Couldn't reach the relay.");
            }
            catch (_a) { } });
    };
    const restoreFromHub = () => {
        fetch(LIVE_ENDPOINT + "?list=1&h=" + encodeURIComponent(hubId), { cache: "no-store" })
            .then((r) => r.json())
            .then((d) => {
                const entries = ((d && d.games) || []).filter((g) => g.over && !g.sched && !g.manual);
                if (!entries.length) {
                    try {
                        alert("Nothing on the hub to restore.");
                    }
                    catch (_a) { }
                    return;
                }
                const have = {};
                games.forEach((r) => { if (r.liveCode) have[r.liveCode] = true; });
                const missing = entries.filter((e) => !have[e.code]);
                if (!missing.length) {
                    try {
                        alert("Every game on the hub is already saved here.");
                    }
                    catch (_a) { }
                    return;
                }
                Promise.all(missing.map((e) => fetch(`${LIVE_ENDPOINT}?code=${encodeURIComponent(e.code)}`, { cache: "no-store" })
                    .then((r) => r.json())
                    .then((x) => ({ e, snap: x && x.snap }))
                    .catch(() => null))).then((got) => {
                    const recs = got.filter((x) => x && x.snap && Array.isArray(x.snap.log)).map(({ e, snap }) => ({
                        id: Date.now() + Math.floor(Math.random() * 99999),
                        savedAt: Date.now(),
                        date: e.gdate || null,
                        gameType: "tournament",
                        eventName: e.ev || "",
                        away: { name: e.away || "Visitors", color: e.ac || "", logo: e.al || "" },
                        home: { name: e.home || "Home", color: e.hc || "", logo: e.hl || "" },
                        awayRuns: e.sA || 0, homeRuns: e.sH || 0,
                        liveCode: e.code, gameTime: e.gtime || "", fieldName: e.gfield || "",
                        gnum: e.gnum || "", stage: e.stage || "",
                        fromHub: !snap.full, // a full snapshot IS a complete game
                        snapshotFull: snap.full || null,
                        hits: { away: (snap.away && snap.away.hits) || 0, home: (snap.home && snap.home.hits) || 0 },
                        errors: { away: (snap.away && snap.away.errors) || 0, home: (snap.home && snap.home.errors) || 0 },
                        linescore: (snap.linescore || []).map((r) => ({ away: r.away, home: r.home })),
                        relayLog: snap.log || [],
                        // a full broadcast rebuilds the real game, box score and all
                        snapshot: snap.full
                            ? { teams: snap.full.teams, division: snap.full.division,
                                game: Object.assign({}, snap.full, { teams: undefined }) }
                            : null,
                    }));
                    if (!recs.length) {
                        try {
                            alert("Couldn't read those games back.");
                        }
                        catch (_a) { }
                        return;
                    }
                    setGames((list) => {
                        const next = recs.concat(list);
                        persistGames(next);
                        return next;
                    });
                    try {
                        alert(`Restored ${recs.length} game${recs.length === 1 ? "" : "s"} from the hub.\n\nScores and play-by-play only \u2014 the full box score can't be rebuilt.`);
                    }
                    catch (_a) { }
                });
            })
            .catch(() => { try {
                alert("Couldn't reach the hub.");
            }
            catch (_a) { } });
    };
    const publishSavedGameSmart = (rec, done) => {
        const base = enrichFromSchedule(rec);
        fetch(LIVE_ENDPOINT + "?list=1&h=" + encodeURIComponent(hubId), { cache: "no-store" })
            .then((r) => r.json())
            .then((d) => {
                const mine = ((d && d.games) || []).find((g) => (base.liveCode && g.code === base.liveCode)
                    || (lc(g.away) === lc(base.away.name) && lc(g.home) === lc(base.home.name)
                        && String(g.gdate || "") === String(base.date || "")));
                // never blank a detail the existing card already shows
                const merged = mine ? Object.assign({}, base, {
                    liveCode: base.liveCode || mine.code,
                    gnum: base.gnum || mine.gnum || "",
                    gameTime: base.gameTime || mine.gtime || "",
                    fieldName: base.fieldName || mine.gfield || "",
                    stage: base.stage || mine.stage || "",
                    eventName: base.eventName || mine.ev || "",
                }) : base;
                done(publishSavedGame(merged));
            })
            .catch(() => done(publishSavedGame(base)));
    };
    const publishSavedGame = (rec) => {
        const g = rec && rec.snapshot && rec.snapshot.game;
        if (!g)
            return null;
        // Derive the code from the record id so re-posting always lands on the
        // same card. A random code meant every ↻ on an older save made a new one.
        const code = rec.liveCode || codeForRecord(rec);
        const nm = (side) => ((rec[side] && rec[side].name) || "").trim() || (side === "away" ? "Visitors" : "Home");
        const sum = (side) => (g.linescore || []).reduce((t, r) => t + (r[side] || 0), 0);
        // current crest wins, so re-posting refreshes a logo you've since changed
        const crest = (side) => {
            const live = teamCrest(nm(side), true); // saved roster wins
            const old = rec[side] || {};
            return { color: live.color || old.color || "", logo: live.logo || old.logo || "" };
        };
        const lastHalf = g.half === "bottom" ? "home" : "away";
        // Same rule as the live broadcast: a club on "Numbers only" is never
        // named in the play-by-play that spectators read. `full` below keeps the
        // real names, because that copy is what a lost device is rebuilt from.
        const aNums = (() => { const tm = teams2.find((x) => lcName(x.name) === lcName(nm("away"))); return !!tm && tm.nameMode === "numbers"; })();
        const hNums = (() => { const tm = teams2.find((x) => lcName(x.name) === lcName(nm("home"))); return !!tm && tm.nameMode === "numbers"; })();
        const scrubA = (txt) => {
            let out = txt || "";
            [["away", aNums], ["home", hNums]].forEach(([side, hide]) => {
                if (!hide) return;
                ((g.lineup && g.lineup[side]) || []).forEach((pl) => {
                    if (pl && pl.name) out = renameInLogText(out, pl.name, pl.num ? `#${pl.num}` : "Player");
                });
                ((g.pitchers && g.pitchers[side]) || []).forEach((pt) => {
                    if (pt && pt.name) out = renameInLogText(out, pt.name, pt.num ? `#${pt.num}` : "Pitcher");
                });
            });
            return out;
        };
        const snap = {
            v: 1, av: APP_VERSION, over: true,
            away: { name: nm("away"), abbr: autoAbbr(nm("away")), runs: rec.awayRuns != null ? rec.awayRuns : sum("away"),
                hits: (g.hits && g.hits.away) || 0, errors: (g.errors && g.errors.away) || 0,
                color: crest("away").color, logo: crest("away").logo },
            home: { name: nm("home"), abbr: autoAbbr(nm("home")), runs: rec.homeRuns != null ? rec.homeRuns : sum("home"),
                hits: (g.hits && g.hits.home) || 0, errors: (g.errors && g.errors.home) || 0,
                color: crest("home").color, logo: crest("home").logo },
            inning: g.inning || (g.linescore || []).length || 1,
            half: g.half || "bottom",
            balls: 0, strikes: 0, outs: 3,
            bases: { first: false, second: false, third: false },
            batter: "", onDeck: "", pitches: 0, pitcher: "",
            lastPlay: "Final",
            ev: rec.eventName || (g.eventName || ""),
            evlogo: evLogo || "", evtitle: evTitle || "",
            apool: poolOf(nm("away")),
            hpool: poolOf(nm("home")),
            gdate: rec.date || g.date || "",
            gtime: rec.gameTime || "",
            gfield: rec.fieldName || "",
            gnum: rec.gnum || "",
            stage: rec.stage || "",
            // Full game state for recovery. The public listing ignores this; only
            // a direct ?code= fetch sees it, so a lost device can be rebuilt.
            full: {
                v: 1,
                lineup: g.lineup, stats: g.stats, card: g.card, subs: g.subs,
                pitchers: g.pitchers, linescore: g.linescore, log: g.log,
                inning: g.inning, half: g.half, outs: g.outs, over: !!g.over,
                date: g.date, eventName: g.eventName, gameType: g.gameType,
                startedAt: g.startedAt, endedAt: g.endedAt, pausedMs: g.pausedMs,
                errors: g.errors, hits: g.hits, division: division,
                teams: { away: { name: teams.away.name, color: teams.away.color },
                    home: { name: teams.home.name, color: teams.home.color } },
            },
            linescore: (g.linescore || []).map((r) => ({ away: r.away, home: r.home })),
            log: (g.log || []).slice(-600).map((e) => e.type === "pa"
                ? {
                    p: 1, i: e.i, h: e.h,
                    b: scrubA(jerseyForLog(g.lineup || { away: [], home: [] }, e)),
                    r: scrubA(e.result || ""),
                    q: (e.seq || []).join(" "),
                    m: (e.mid || []).map((x) => (typeof x === "string"
                        ? { t: x, at: (e.seq || []).length }
                        : { t: x.t, at: x.at == null ? (e.seq || []).length : x.at })),
                }
                : { i: e.i, h: e.h, t: scrubA(e.t || ""), k: e.k || "" }),
            video: null,
        };
        void lastHalf;
        fetch(LIVE_ENDPOINT, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ code, list: true, snap }),
        }).catch(() => { });
        // remember the code so re-publishing updates the same card
        if (!rec.liveCode) {
            setGames((list) => {
                const next = list.map((r) => (r.id === rec.id ? Object.assign({}, r, { liveCode: code }) : r));
                persistGames(next);
                return next;
            });
        }
        return code;
    };
    /* --- tournament schedule ------------------------------------------------
       Fixtures are published as "upcoming" cards so parents see the whole
       weekend before a pitch is thrown. Each carries its own code; when you
       score that fixture the live game publishes under the SAME code, so the
       card turns from upcoming to live to final in place rather than doubling.
    ------------------------------------------------------------------------ */
    const saveSchedule = (list) => {
        setSchedule(list);
        persistSchedule(list);
    };
    const publishFixture = (row, remove) => {
        if (!row || !row.code)
            return;
        fetch(LIVE_ENDPOINT, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(remove
                ? { hub: hubId, code: row.code, list: false, snap: { v: APP_VERSION, sched: true } }
                : {
                    hub: hubId, code: row.code, list: true,
                    snap: {
                        v: APP_VERSION, over: false, sched: true,
                        away: { name: (row.away || "TBD").trim(), runs: 0, color: teamCrest(row.away).color, color2: teamCrest(row.away).color2, logo: teamCrest(row.away).logo },
                        home: { name: (row.home || "TBD").trim(), runs: 0, color: teamCrest(row.home).color, color2: teamCrest(row.home).color2, logo: teamCrest(row.home).logo },
                        inning: 0, half: "top", linescore: [], log: [],
                        ev: (row.event || "").trim(), stage: (row.stage || "").trim(),
                        evlogo: evLogo || "", evtitle: evTitle || "",
                        gnum: String(row.gnum || "").trim(),
                        apool: poolOf(row.away || ""), hpool: poolOf(row.home || ""),
                        gdate: row.date || "",
                        gtime: row.time || "", gfield: (row.field || "").trim(),
                    },
                }),
        }).catch(() => { });
    };
    const publishAllFixtures = () => {
        const ev = schedEvent.trim();
        const mineHere = schedule.filter((r) => (r.event || "").trim()
            && (!ev || lc(r.event) === lc(ev)));
        // upcoming fixtures
        const fixtures = mineHere.filter((r) => !r.played);
        fixtures.forEach((r) => publishFixture(r, false));
        // ...and the games you've actually scored for this event, which is what
        // people expect "publish all" to mean
        const scored = games.filter((r) => ev && lc(recEvent(r)) === lc(ev) && !r.resultOnly);
        scored.forEach((r) => publishSavedGameSmart(r, () => { }));
        const skipped = schedule.filter((r) => !r.played && !(r.event || "").trim()).length;
        try {
            alert(`Posted to the hub:\n\n${fixtures.length} upcoming fixture${fixtures.length === 1 ? "" : "s"}\n`
                + `${scored.length} scored game${scored.length === 1 ? "" : "s"}`
                + (skipped ? `\n\nSkipped ${skipped} fixture${skipped === 1 ? "" : "s"} with no event name.` : "")
                + (!fixtures.length && !scored.length ? "\n\nNothing to post \u2014 add fixtures, or score a game tagged to this event." : ""));
        }
        catch (_a) { }
    };
    // Pull a published schedule back down, so you can build it on one device and
    // score on another. The fixtures already carry their codes in the public
    // index, so adopting them means the hub cards upgrade in place rather than
    // a second card appearing beside each one.
    const loadScheduleFromHub = () => {
        const ev = schedEvent.trim();
        if (!ev) {
            try {
                alert("Name the tournament first, then load.");
            }
            catch (_a) { }
            return;
        }
        fetch(LIVE_ENDPOINT + "?list=1&h=" + encodeURIComponent(hubId), { cache: "no-store" })
            .then((r) => r.json())
            .then((d) => {
                if (!d || !d.ok || !Array.isArray(d.games))
                    throw new Error("no list");
                const mine = d.games.filter((g) => lc(g.ev || "") === lc(ev));
                if (!mine.length) {
                    try {
                        alert(`No games found on the hub for \u201C${ev}\u201D.`);
                    }
                    catch (_a) { }
                    return;
                }
                const have = {};
                schedule.forEach((r) => { have[r.code] = true; });
                const added = mine.filter((g) => !have[g.code]).map((g) => ({
                    id: Date.now() + Math.floor(Math.random() * 99999),
                    code: g.code,
                    gnum: g.gnum || "", away: g.away || "", home: g.home || "",
                    date: g.gdate || "", time: g.gtime || "", field: g.gfield || "",
                    stage: g.stage || "", event: ev,
                    // anything already under way or finished isn't a fixture to score
                    played: !g.sched,
                }));
                if (added.length)
                    saveSchedule(schedule.concat(added));
                // pools travel with the games, so rebuild those too
                const pm = Object.assign({}, pools);
                mine.forEach((g) => {
                    if (g.apool && g.away)
                        pm[lc(g.away)] = String(g.apool).toUpperCase();
                    if (g.hpool && g.home)
                        pm[lc(g.home)] = String(g.hpool).toUpperCase();
                });
                setPools(pm);
                persistPools(pm);
                try {
                    alert(`Loaded ${added.length} new fixture${added.length === 1 ? "" : "s"} (${mine.length} on the hub).`);
                }
                catch (_a) { }
            })
            .catch(() => { try {
                alert("Couldn't reach the hub.");
            }
            catch (_a) { } });
    };
    // Start scoring a fixture: pre-fill the setup and adopt its code, so the
    // hub card becomes this live game instead of a second entry appearing.
    const scoreFixture = (row, opp) => {
        setTeamName("away", row.away || "Visitors");
        setTeamName("home", row.home || "Home");
        setGameDate(row.date || gameDate);
        setGameTime(row.time || "");
        setFieldName(row.field || "");
        setEventName(row.event || schedEvent.trim() || eventName);
        setLiveCode(row.code);
        setStage(row.stage || "");
        setGameNum(String(row.gnum || ""));
        setLiveOn(true);
        setLiveList(true);
        // The opponent's card from the game sheet, dropped straight into their side.
        if (opp && opp.side) {
            if (opp.lineup && opp.lineup.length)
                setTeams((t) => (Object.assign(Object.assign({}, t), { [opp.side]: Object.assign(Object.assign({}, t[opp.side]), { lineup: snapshot(opp.lineup) }) })));
            if (opp.logo) setTeamLogo(opp.side, opp.logo);
            if (opp.color) setTeamColor(opp.side, opp.color);
        }
        // Functional update: a row added moments ago isn't in the `schedule`
        // captured by this closure, and writing the stale list deleted it.
        // Do NOT mark it played here. A fixture is "played" once a game has
        // actually been saved against it — marking it on the way in meant the
        // game disappeared from the club's schedule the moment you opened it,
        // and backing out lost the fixture for good.
        setSchedule((list) => {
            const next = list.some((r) => r.id === row.id)
                ? list.map((r) => (r.id === row.id ? Object.assign({}, r, row) : r))
                : list.concat([row]);
            persistSchedule(next);
            return next;
        });
        setSchedOpen(false);
        setFxSheet(null);
        // The setup screen is where lineups get entered, and the team home sits
        // on top of it — without this you land back on the home screen.
        setTeamPage(null);
        setHomeMode(false);
    };
    // Save a game you didn't score: final score for the standings, plus the
    // pitchers and counts from the field's board so the arms board stays whole.
    // No box score is attached, so it can't invent batting or pitching lines.
    const saveManualResult = (f) => {
        const aw = (f.awayName || "").trim() || "Visitors";
        const hm = (f.homeName || "").trim() || "Home";
        const pitchersFor = (side) => (f.pitchers || [])
            .filter((p) => p.side === side && (p.name || "").trim() && Number(p.pitches) > 0)
            .map((p) => ({ name: p.name.trim(), pitches: Number(p.pitches) || 0, outs: 0, bf: 0 }));
        const rec = {
            id: f.id || Date.now(),
            savedAt: Date.now(),
            date: f.date || gameDate,
            gameTime: f.time || "",
            fieldName: (f.field || "").trim(),
            gameType: f.gameType || gameType || "season",
            eventName: (f.eventName || "").trim(),
            away: { name: aw, color: "", logo: "" },
            home: { name: hm, color: "", logo: "" },
            awayRuns: Number(f.awayRuns) || 0,
            homeRuns: Number(f.homeRuns) || 0,
            resultOnly: true,
            gnum: String(f.gnum || "").trim(),
            stage: (f.stage || "").trim(),
            inn: Number(f.inn) || 0,
            liveCode: f.share ? (f.code || null) : null,
            snapshot: {
                division: f.division || "",
                // only pitchers — no lineup or stats, so nothing downstream can
                // mistake this for a scored game
                game: {
                    date: f.date || gameDate,
                    division: f.division || "",
                    gameType: f.gameType || gameType || "season",
                    eventName: (f.eventName || "").trim(),
                    pitchers: { away: pitchersFor("away"), home: pitchersFor("home") },
                },
            },
        };
        setGames((list) => {
            const without = list.filter((r) => r.id !== rec.id);
            const next = [rec].concat(without);
            persistGames(next);
            return next;
        });
        // Publish it to the hub so the parent-facing schedule has no holes.
        // Its own short code; the payload is team names and score only, matching
        // what a scored game exposes — never any player names.
        if (f.share) {
            const code = f.code || ("R" + Math.random().toString(36).slice(2, 7).toUpperCase());
            // a linescore of the right LENGTH so the card can say "6 inn";
            // the per-inning cells are unknown, hence nulls
            const innN = Number(f.inn) || 0;
            const line = [];
            for (let i = 0; i < innN; i++)
                line.push({ away: null, home: null });
            fetch(LIVE_ENDPOINT, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    code,
                    list: true,
                    snap: {
                        v: APP_VERSION, over: true,
                        away: { name: rec.away.name, runs: rec.awayRuns,
                            color: teamCrest(rec.away.name, true).color, logo: teamCrest(rec.away.name, true).logo },
                        home: { name: rec.home.name, runs: rec.homeRuns,
                            color: teamCrest(rec.home.name, true).color, logo: teamCrest(rec.home.name, true).logo },
                        inning: 1, half: "top", linescore: line,
                        ev: rec.eventName, evlogo: evLogo || "", evtitle: evTitle || "",
                        apool: poolOf(rec.away.name), hpool: poolOf(rec.home.name),
                        gdate: rec.date, gtime: rec.gameTime, gfield: rec.fieldName,
                        gnum: rec.gnum || "", stage: rec.stage || "",
                        // no log and no lineup — there is nothing to replay
                        log: [], manual: true,
                    },
                }),
            }).catch(() => { });
        }
        setResultForm(null);
    };
    // Re-scoring an old game stamps it with today's date; this corrects it.
    // The date is what season stats, the tournament board and the arms board
    // group by, so it has to update everywhere the record stores it.
    const setGameDateFor = (id, newDate) => {
        if (!newDate)
            return;
        setGames((list) => {
            const next = list.map((r) => {
                if (r.id !== id)
                    return r;
                const c = Object.assign({}, r, { date: newDate });
                if (c.snapshot && c.snapshot.game)
                    c.snapshot = Object.assign({}, c.snapshot, { game: Object.assign({}, c.snapshot.game, { date: newDate }) });
                return c;
            });
            persistGames(next);
            return next;
        });
        setEditDate(null);
    };
    const deleteGame = (id) => {
        setGames((list) => {
            const next = list.filter((x) => x.id !== id);
            persistGames(next);
            return next;
        });
    };
    // ---- Season stats: aggregate every saved game by team name ----
    const lc = (s) => (s || "").trim().toLowerCase();
    const seasonTeamList = (typeFilter, eventFilter, yearFilter) => {
        const counts = {};
        games.forEach((rec) => {
            if (typeFilter && typeFilter !== "all" && recType(rec) !== typeFilter)
                return;
            if (eventFilter && eventFilter !== "all" && lc(recEvent(rec)) !== lc(eventFilter))
                return;
            if (yearFilter && yearFilter !== "all" && recYear(rec) !== yearFilter)
                return;
            ["away", "home"].forEach((side) => {
                const nm = ((rec[side] && rec[side].name) || "").trim();
                if (nm)
                    counts[nm] = (counts[nm] || 0) + 1;
            });
        });
        return Object.entries(counts)
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
            .map((e) => e[0]);
    };
    // Games carry a type (season / playoff / tournament / exhibition). Older saves
    // predate it and are treated as regular-season games.
    // Every game this pitcher threw in, across ALL teams — a player can be rostered
    // on both a co-ed club team and a girls team (handbook 2.7.3), and their arm
    // doesn't care which jersey they wore.
    const recDivision = (rec) => (rec && rec.snapshot && (rec.snapshot.division
        || (rec.snapshot.game && rec.snapshot.game.division))) || "";
    const pitcherHistory = (name, excludeId, rs) => {
        const key = lc(name);
        if (!key)
            return [];
        const out = [];
        games.forEach((rec) => {
            if (!rec || !rec.date || (excludeId && rec.id === excludeId))
                return;
            // only pool games governed by the same sanctioning body
            if (rs && ruleSet(recDivision(rec)) !== rs)
                return;
            const g = rec.snapshot && rec.snapshot.game;
            if (!g || !g.pitchers)
                return;
            ["away", "home"].forEach((sd) => {
                (g.pitchers[sd] || []).forEach((p) => {
                    if (lc(p.name) === key && (p.pitches || 0) > 0)
                        out.push({ date: rec.date, pitches: p.pitches || 0 });
                });
            });
        });
        return out;
    };
    // BNS 5.2.7.21 — once a player pitches they can't catch for the rest of the DAY,
    // so this spans games, not just the one being scored. One-directional: catching
    // first and pitching later is allowed.
    // pitches thrown today, by player, across every game that day
    const pitchesTodayByName = (side) => {
        const today = dayKey((game && game.date) || gameDate);
        const tot = {};
        const add = (n, v) => { if (n && v > 0) tot[lc(n)] = (tot[lc(n)] || 0) + v; };
        ((game && game.pitchers && game.pitchers[side]) || []).forEach((p) => add(p.name, p.pitches || 0));
        games.forEach((rec) => {
            if (!rec || dayKey(rec.date) !== today || (game && rec.id === game.id))
                return;
            const g2 = rec.snapshot && rec.snapshot.game;
            if (!g2 || !g2.pitchers)
                return;
            ["away", "home"].forEach((sd) => (g2.pitchers[sd] || []).forEach((p) => add(p.name, p.pitches || 0)));
        });
        return tot;
    };
    const catcherViolations = (side) => {
        const min = CATCH_AFTER_PITCH_MIN[division];
        if (!min || !game || !game.lineup)
            return []; // division has no published pitch-to-catch restriction
        const tot = pitchesTodayByName(side);
        const out = [];
        (game.lineup[side] || []).forEach((p) => {
            if (!p || !p.name || (p.pos || "").trim().toUpperCase() !== "C")
                return;
            const n = tot[lc(p.name)] || 0;
            if (n >= min)
                out.push(min > 1 ? `${p.name} (${n} pitches)` : p.name);
        });
        return out;
    };
    // The type/event live on the record, but older saves only have them on the
    // game object inside the snapshot — check both.
    // Tournament pitcher board: every arm that has thrown in this event, what
    // they've used, what's left today, and when they're next eligible.
    const tourneyPitchers = (evName, dv) => {
        const key = lc(evName);
        const today = dayKey((game && game.date) || gameDate);
        const byName = {};
        const note = (name, date, pitches, teamName) => {
            if (!name || !pitches)
                return;
            const k = lc(name);
            if (!byName[k])
                byName[k] = { name, team: teamName || "", total: 0, days: {} };
            byName[k].total += pitches;
            byName[k].days[dayKey(date)] = (byName[k].days[dayKey(date)] || 0) + pitches;
        };
        const rs = ruleSet(dv);
        games.forEach((rec) => {
            if (!rec || lc(recEvent(rec)) !== key)
                return;
            // the game being scored is often ALSO in the archive (saved, then
            // reopened) — counting both double-counted every pitcher
            if (game && rec.id === game.id)
                return;
            // and never pool a different sanctioning body's games
            if (rs && ruleSet(recDivision(rec)) !== rs)
                return;
            const g2 = rec.snapshot && rec.snapshot.game;
            if (!g2 || !g2.pitchers)
                return;
            ["away", "home"].forEach((sd) => (g2.pitchers[sd] || []).forEach((p) => note(p.name, rec.date, p.pitches || 0, rec[sd] && rec[sd].name)));
        });
        // ...then add the live game once
        if (game && game.pitchers && lc(eventName) === key)
            ["away", "home"].forEach((sd) => (game.pitchers[sd] || []).forEach((p) => note(p.name, today, p.pitches || 0, teams[sd].name)));
        return Object.values(byName).map((p) => {
            const hist = Object.entries(p.days).map(([date, pitches]) => ({ date, pitches }));
            const st = multiDayStatus(dv, hist.filter((h) => h.date !== today), today, p.days[today] || 0);
            // when can they next throw? walk forward until the rest they've earned is served
            let nextDay = "today";
            if (st.roomToday <= 0) {
                const rest = daysRestFor(dv, p.days[today] || 0);
                const lastDay = Object.keys(p.days).sort().pop();
                const d = new Date(Date.parse(lastDay + "T00:00:00") + (Math.max(1, rest) * 86400000));
                nextDay = isNaN(d) ? "\u2014" : d.toISOString().slice(0, 10);
            }
            return Object.assign({}, p, { st, nextDay, todayCount: p.days[today] || 0 });
        }).sort((a, b) => b.total - a.total);
    };
    const recType = (rec) => (rec && rec.gameType)
        || (rec && rec.snapshot && rec.snapshot.gameType)
        || (rec && rec.snapshot && rec.snapshot.game && rec.snapshot.game.gameType)
        || "season";
    const recEvent = (rec) => ((rec && rec.eventName)
        || (rec && rec.snapshot && rec.snapshot.eventName)
        || (rec && rec.snapshot && rec.snapshot.game && rec.snapshot.game.eventName)
        || "").trim();
    // A baseball season sits inside one calendar year, so the game date is the
    // season. Undated saves fall outside every year filter but still count in "All".
    const recYear = (rec) => { const d = (rec && rec.date) || ""; const m = String(d).match(/^(\d{4})/); return m ? m[1] : ""; };
    const yearList = () => {
        const seen = [];
        games.forEach((rec) => { const y = recYear(rec); if (y && seen.indexOf(y) === -1) seen.push(y); });
        return seen.sort((a, b) => b.localeCompare(a)); // newest first
    };
    // every distinct event name in the archive, for the season-stats picker
    const eventList = () => {
        const seen = [];
        games.forEach((rec) => { const e = recEvent(rec); if (e && !seen.some((x) => lc(x) === lc(e))) seen.push(e); });
        return seen.sort((a, b) => a.localeCompare(b));
    };
    // teamName === "*" aggregates every team matching the filters, tagging each
    // player with the club he played for so the table can be sorted by team.
    const computeSeason = (teamName, typeFilter, eventFilter, yearFilter) => {
        const tn = lc(teamName);
        const allTeams = teamName === "*";
        const bat = {}, pit = {};
        let gp = 0;
        games.forEach((rec) => {
            const g = rec.snapshot && rec.snapshot.game;
            if (!g || rec.resultOnly)
                return; // a manually-entered final has no at-bats to count
            if (typeFilter && typeFilter !== "all" && recType(rec) !== typeFilter)
                return;
            if (eventFilter && eventFilter !== "all" && lc(recEvent(rec)) !== lc(eventFilter))
                return;
            if (yearFilter && yearFilter !== "all" && recYear(rec) !== yearFilter)
                return;
            ["away", "home"].forEach((side) => {
                if (!allTeams && lc(rec[side] && rec[side].name) !== tn)
                    return;
                gp += 1;
                const lu = (g.lineup && g.lineup[side]) || [];
                const st = (g.stats && g.stats[side]) || [];
                const sideTeam = ((rec[side] && rec[side].name) || "").trim();
                const addBat = (name, num, s, ext) => {
                    const k = allTeams ? lc(sideTeam) + "|" + lc(name) : lc(name);
                    if (!lc(name))
                        return;
                    const pa = (s.ab || 0) + (s.bb || 0) + (s.hbp || 0) + (s.sac || 0);
                    if (pa === 0 && (s.r || 0) === 0)
                        return; // skip never-played placeholders
                    const b = bat[k] ||
                        (bat[k] = { name: (name || "").trim(), num: num || "", team: sideTeam, gp: 0, ab: 0, r: 0, h: 0, x2b: 0, x3b: 0, xhr: 0, rbi: 0, bb: 0, k: 0, hbp: 0, sac: 0 });
                    b.gp += 1;
                    b.ab += s.ab || 0;
                    b.r += s.r || 0;
                    b.h += s.h || 0;
                    b.rbi += s.rbi || 0;
                    b.bb += s.bb || 0;
                    b.k += s.k || 0;
                    if (ext) {
                        b.x2b += s.x2b || 0;
                        b.x3b += s.x3b || 0;
                        b.xhr += s.xhr || 0;
                        b.hbp += s.hbp || 0;
                        b.sac += s.sac || 0;
                    }
                    if (num)
                        b.num = num;
                };
                lu.forEach((p, i) => { if (st[i])
                    addBat(p.name, p.num, st[i], true); });
                ((g.subs && g.subs[side]) || []).forEach((p) => addBat(p.name, p.num, p, false));
                ((g.pitchers && g.pitchers[side]) || []).forEach((p) => {
                    const k = allTeams ? lc(sideTeam) + "|" + lc(p.name) : lc(p.name);
                    if (!lc(p.name))
                        return;
                    if ((p.outs || 0) === 0 && (p.bf || 0) === 0)
                        return;
                    const q = pit[k] || (pit[k] = { name: (p.name || "").trim(), num: p.num || "", team: sideTeam, app: 0, outs: 0, h: 0, r: 0, er: 0, bb: 0, hbp: 0, k: 0, hr: 0 });
                    if (!q.num && p.num)
                        q.num = p.num; // an early game may not have had it set
                    q.app += 1;
                    q.outs += p.outs || 0;
                    q.h += p.h || 0;
                    q.r += p.r || 0;
                    q.bb += p.bb || 0;
                    q.hbp += p.hbp || 0;
                    q.k += p.k || 0;
                    q.hr += p.hr || 0;
                    q.er += Math.max(0, (p.r || 0) - (p.uer || 0));
                });
            });
        });
        return { gp, bat: Object.values(bat), pit: Object.values(pit) };
    };
    const avg3 = (h, ab) => (ab > 0 ? (h / ab).toFixed(3).replace(/^0/, "") : ".000");
    const obp3 = (b) => {
        const d = b.ab + b.bb + b.hbp + b.sac;
        return d > 0 ? ((b.h + b.bb + b.hbp) / d).toFixed(3).replace(/^0/, "") : ".000";
    };
    // ERA scaled to the division's regulation game length (3 outs per inning).
    // 11U (6-inning games) uses 18 outs as the basis, 13U/15U/18U use 21, etc.
    // Falls back to the standard 9-inning (27-out) basis when no division is set.
    const era2 = (er, outs) => {
        if (!(outs > 0))
            return "—";
        const basisOuts = inningsBasisFor(game && game.division || division) * 3;
        return ((er * basisOuts) / outs).toFixed(2);
    };
    // Keep the archive in sync while a final game is open — the moment it goes
    // final AND after any later edit (names, play-by-play fixes, decisions),
    // so nothing is lost when the game is closed. Re-archiving preserves the
    // original saved date (see archiveGame).
    useEffect(() => {
        if (game && game.over && game.id) {
            archivedIdRef.current = game.id;
            archiveGame(game);
        }
    }, [game, teams]);
    useEffect(() => { if (!gamesOpen)
        setConfirmGameDel(null); }, [gamesOpen]);
    useEffect(() => { if (!teamPickSide)
        setConfirmRosterDel(null); }, [teamPickSide]);
    const saveRoster = (side) => {
        const name = teams[side].name.trim() || "My Team";
        const entry = { name, color: teams[side].color || "", logo: teams[side].logo || "",
            lineup: snapshot(teams[side].lineup) };
        // A tournament can involve a dozen-plus clubs; the old cap of 12 silently
        // dropped the oldest each time a new one was saved.
        const next = [entry, ...rosters.filter((r) => r.name !== name)].slice(0, 60);
        setRosters(next);
        persistRosters(next);
        setSetupMsg(`Saved "${name}" (${entry.lineup.length} batters) to My Teams`);
    };
    const loadRoster = (side, idx) => {
        const r = rosters[idx];
        if (!r)
            return;
        setTeams((t) => (Object.assign(Object.assign({}, t), { [side]: {
            name: r.name,
            // keep the crest with the roster — loading one used to wipe it
            color: r.color || t[side].color || "",
            logo: r.logo || t[side].logo || "",
            lineup: snapshot(r.lineup),
        } })));
        setTeamPickSide(null);
        setSetupMsg(`Loaded "${r.name}" into the ${side === "away" ? "visiting" : "home"} lineup`);
    };
    const deleteRoster = (idx) => {
        const next = rosters.filter((_, i) => i !== idx);
        setRosters(next);
        persistRosters(next);
    };
    /* --- drag-to-reorder the batting order on the setup screen --- */
    const ROW_H = 38; // row height incl. gap, px
    const [rowDrag, setRowDrag] = useState(null); // {side, from, dy}
    const rowDragRef = useRef(null);
    const setRowDragBoth = (v) => {
        rowDragRef.current = v;
        setRowDrag(v);
    };
    const reorderLineup = (side, from, to) => setTeams((t) => {
        const lineup = [...t[side].lineup];
        const [moved] = lineup.splice(from, 1);
        lineup.splice(to, 0, moved);
        return Object.assign(Object.assign({}, t), { [side]: Object.assign(Object.assign({}, t[side]), { lineup }) });
    });
    const orderTarget = (d, len) => Math.max(0, Math.min(len - 1, d.from + Math.round(d.dy / (d.rowH || ROW_H))));
    // `live` = the in-game lineup editor, where a reorder has to remap stats,
    // scorebook cells and runners rather than just shuffle an array.
    const rowHandleDown = (side, idx, live) => (e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        let rowH = ROW_H;
        try {
            const row = e.currentTarget.parentElement;
            const next = row && row.nextElementSibling;
            // distance between consecutive rows = height + whatever gap is in play
            if (row && next)
                rowH = Math.abs(next.getBoundingClientRect().top - row.getBoundingClientRect().top) || row.offsetHeight || ROW_H;
            else if (row)
                rowH = row.offsetHeight || ROW_H;
        }
        catch (_m) { }
        setRowDragBoth({ side, from: idx, startY: e.clientY, dy: 0, live: !!live, rowH });
    };
    /* --- press-and-hold anywhere on a lineup row to drag it ---------------
       A small handle is a poor target on a phone, so holding the row (the name
       bubble included) picks it up. A quick tap still focuses the field for
       editing, and a drag that starts as a scroll cancels the hold. --------- */
    const holdRef = useRef(null);
    const clearHold = () => {
        if (holdRef.current && holdRef.current.timer)
            clearTimeout(holdRef.current.timer);
        holdRef.current = null;
    };
    const rowPressDown = (side, idx, live) => (e) => {
        if (rowDragRef.current)
            return;
        const el = e.currentTarget, pid = e.pointerId;
        const startY = e.clientY, startX = e.clientX;
        const timer = setTimeout(() => {
            holdRef.current = null;
            try {
                el.setPointerCapture(pid);
            }
            catch (_c) { }
            try {
                if (document.activeElement && document.activeElement.blur)
                    document.activeElement.blur(); // drop the keyboard before dragging
            }
            catch (_b) { }
            try {
                if (navigator.vibrate)
                    navigator.vibrate(12); // it engaged
            }
            catch (_v) { }
            let rowH = ROW_H;
            try {
                const next = el.nextElementSibling;
                rowH = (next ? Math.abs(next.getBoundingClientRect().top - el.getBoundingClientRect().top) : el.offsetHeight) || ROW_H;
            }
            catch (_m) { }
            setRowDragBoth({ side, from: idx, startY, dy: 0, live: !!live, rowH });
        }, 320);
        holdRef.current = { timer, startX, startY };
    };
    const rowPressMove = (e) => {
        const h = holdRef.current;
        if (h) {
            // moved before the hold fired -> they're scrolling, not dragging
            if (Math.abs(e.clientY - h.startY) > 8 || Math.abs(e.clientX - h.startX) > 8)
                clearHold();
            return;
        }
        rowHandleMove(e);
    };
    const rowPressUp = (e) => {
        if (holdRef.current) {
            clearHold(); // short tap — leave the field to focus normally
            return;
        }
        rowHandleUp(e);
    };
    const rowHandleMove = (e) => {
        const d = rowDragRef.current;
        if (!d)
            return;
        setRowDragBoth(Object.assign(Object.assign({}, d), { dy: e.clientY - d.startY }));
    };
    const rowHandleUp = () => {
        const d = rowDragRef.current;
        if (!d)
            return;
        setRowDragBoth(null);
        const len = d.live
            ? ((game && game.lineup && game.lineup[d.side]) || []).length
            : teams[d.side].lineup.length;
        const to = orderTarget(d, len);
        if (to === d.from)
            return;
        if (d.live) {
            commitLineupNames(); // apply any typed names before the slots move
            moveInOrder(d.side, d.from, to);
        }
        else
            reorderLineup(d.side, d.from, to);
    };
    // visual shift for rows while one is being dragged
    const rowStyle = (side, i) => {
        const d = rowDrag;
        if (!d || d.side !== side)
            return undefined;
        if (i === d.from)
            return { transform: `translateY(${d.dy}px)`, position: "relative", zIndex: 5, transition: "none" };
        const t = orderTarget(d, teams[side].lineup.length);
        if (d.from < t && i > d.from && i <= t)
            return { transform: `translateY(-${(d.rowH || ROW_H)}px)` };
        if (t < d.from && i >= t && i < d.from)
            return { transform: `translateY(${(d.rowH || ROW_H)}px)` };
        return undefined;
    };
    const copyLineups = async () => {
        const code = JSON.stringify({
            dugoutiq: 1,
            away: teams.away,
            home: teams.home,
        });
        try {
            await navigator.clipboard.writeText(code);
            setSetupMsg("Lineups copied — paste them on any device running DugoutIQ");
        }
        catch (_a) {
            setSetupMsg("Couldn't access the clipboard on this device");
        }
    };
    const importLineups = () => {
        try {
            const data = JSON.parse(importText.trim());
            const ok = (t) => t &&
                typeof t.name === "string" &&
                Array.isArray(t.lineup) &&
                t.lineup.length >= MIN_BATTERS &&
                t.lineup.length <= MAX_BATTERS &&
                t.lineup.every((p) => typeof p.name === "string");
            if (!ok(data.away) || !ok(data.home))
                throw new Error("bad shape");
            setTeams({
                away: {
                    name: data.away.name,
                    lineup: data.away.lineup.map((p) => ({ name: p.name, pos: p.pos || "", num: p.num || "" })),
                },
                home: {
                    name: data.home.name,
                    lineup: data.home.lineup.map((p) => ({ name: p.name, pos: p.pos || "", num: p.num || "" })),
                },
            });
            setImportOpen(false);
            setImportText("");
            setSetupMsg("Lineups imported");
        }
        catch (_a) {
            setSetupMsg("That didn't look like a DugoutIQ lineup code — copy it with Export Lineups first");
            setImportOpen(false);
            setImportText("");
        }
    };
    const starterOf = (side) => {
        const p = teams[side].lineup.find((pl) => pl.pos === "P");
        return p && p.name.trim() ? { name: p.name, num: p.num || "" } : { name: "P1", num: "" };
    };
    /* --- game clock ---------------------------------------------------------
       Wall-clock length of the game, with stoppages taken out, so teams and
       conveners can see how long games actually run.
    ------------------------------------------------------------------------ */
    const elapsedMs = (g, nowMs) => {
        if (!g || !g.startedAt)
            return 0;
        const now = nowMs || Date.now();
        const end = g.endedAt || now;
        const inStoppage = g.pausedAt ? (end - g.pausedAt) : 0;
        return Math.max(0, end - g.startedAt - (g.pausedMs || 0) - inStoppage);
    };
    const fmtDur = (ms) => {
        const t = Math.max(0, Math.round(ms / 1000));
        const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60);
        return h ? `${h}:${String(m).padStart(2, "0")}` : `0:${String(m).padStart(2, "0")}`;
    };
    const pauseClock = (why) => mutate((g) => {
        if (g.pausedAt || g.endedAt)
            return;
        g.pausedAt = Date.now();
        g.pauseWhy = why || "Delay";
        logPlay(g, `${g.pauseWhy} \u2014 clock stopped`, "info");
    });
    const resumeClock = () => mutate((g) => {
        if (!g.pausedAt)
            return;
        const was = g.pauseWhy || "Delay";
        const mins = Math.round((Date.now() - g.pausedAt) / 60000);
        g.pausedMs = (g.pausedMs || 0) + (Date.now() - g.pausedAt);
        g.pausedAt = null;
        g.pauseWhy = "";
        logPlay(g, `Play resumed \u2014 ${was.toLowerCase()} of ${mins} min`, "info");
    });
    const playBall = () => {
        setGame({
            id: Date.now(),
            date: gameDate,
            gameType: gameType || "season",
            eventName: (eventName || "").trim(),
            gameTime: gameTime || "",
            fieldName: (fieldName || "").trim(),
            division: division || "",
            runCap: runCap || 0,
            capLastOpen: !!capLastOpen,
            noWalk: { away: !!noWalk.away, home: !!noWalk.home },
            extraRunner: extraRunner || "off",
            mercy: mercy || "",
            inning: 1,
            half: "top",
            balls: 0,
            strikes: 0,
            outs: 0,
            halfPA: 0, // plate appearances in the current half (to detect a home no-bat)
            bases: emptyBases(),
            scoring: [], // {i,h,side,batter,runs,kind} — every run-scoring play
            pb: { away: 0, home: 0 }, // passed balls charged to the fielding team's catcher
            errLog: [], // {side, pos, name, inning} — errors charged to a fielder
            lastOut: null, // {side, b} — the batter who made the most recent out
            card: { away: [], home: [] }, // scorebook cells: {b, inning, res, base 0-4}
            openHit: null,
            openPlay: null, // log index of the last batted-ball PA; a runner drag folds onto this line until the next pitch
            openK: null, // {b} — just-recorded strikeout where a dropped 3rd strike is legal
            openTag: null, // {b, conv, note} — fly out just made; runners may tag up // {b: batter idx, log: PA log index} of the just-recorded hit
            batter: { away: 0, home: 0 },
            stats: {
                away: freshStats(teams.away.lineup.length),
                home: freshStats(teams.home.lineup.length),
            },
            // active in-game lineup (sub-aware) + retired stat lines for the box score
            lineup: {
                away: teams.away.lineup.map((p) => ({ name: p.name, pos: p.pos || "", num: p.num || "", posHist: p.pos ? [p.pos] : [] })),
                home: teams.home.lineup.map((p) => ({ name: p.name, pos: p.pos || "", num: p.num || "", posHist: p.pos ? [p.pos] : [] })),
            },
            subs: { away: [], home: [] },
            orderLocked: { away: false, home: false }, // locks once the order turns over once
            // Game clock: wall time from first pitch, minus any stoppages.
            startedAt: Date.now(),
            pausedMs: 0,      // total time stopped
            pausedAt: null,   // when the current stoppage began
            pauseWhy: "",     // "Rain delay" etc, shown while stopped
            endedAt: null,
            decisions: { w: null, l: null, s: null }, // {side, idx} pitcher of record
            linescore: [{ away: 0, home: null }],
            hits: { away: 0, home: 0 },
            errors: { away: 0, home: 0 },
            pitchers: {
                away: [freshPitcher(starterOf("away").name, starterOf("away").num)],
                home: [freshPitcher(starterOf("home").name, starterOf("home").num)],
            },
            log: [{ type: "ev", i: 1, h: "top", t: "Play ball!", k: "info" }],
            openPA: null,
            over: false,
            lastPlay: "Play ball!",
        });
        setHistory([]);
        setPhase("game");
    };
    /* ---------------- game engine ---------------- */
    const battingSide = game ? (game.half === "top" ? "away" : "home") : "away";
    const fieldingSide = battingSide === "away" ? "home" : "away";
    const pushHistory = () => setHistory((h) => [...h.slice(-39), snapshot(game)]);
    const undo = () => {
        if (!history.length)
            return;
        setGame(history[history.length - 1]);
        setHistory((h) => h.slice(0, -1));
        setBaseMenu(null);
    };
    /* --- per-inning run limit -------------------------------------------
       Leagues cap runs per half-inning (BNS league play is 5, tournaments vary,
       and the last inning is usually open). Runs past the cap don't count and
       the half-inning is over the moment the cap is reached. --------------- */
    const scheduledInnings = () => DIVISION_INNINGS[division] || 9; // no division set -> full game
    const capOn = (g) => runCap > 0 && !(capLastOpen && g.inning >= scheduledInnings());
    const halfScored = (g) => { const r = g.linescore && g.linescore[g.inning - 1]; return (r && r[battingSide]) || 0; };
    // runs already counted this half, plus any credited earlier in THIS play
    const capRoom = (g) => Math.max(0, runCap - halfScored(g) - (g.pendRuns || 0));
    // Is the game decided? Scheduled length comes from the division (9 if none
    // is set). Play only continues past it while the score is tied.
    //   · bottom half of a scheduled-or-later inning with the home team ahead —
    //     they either don't need to bat, or just walked off
    //   · back at the top of a later inning means the previous bottom half
    //     finished, so anything but a tie is final
    const autoFinal = (g) => {
        if (g.over || !g.linescore)
            return false;
        const sched = scheduledInnings();
        if (g.inning < sched)
            return false;
        const sum = (side) => g.linescore.reduce((t, r) => t + (r[side] || 0), 0);
        const a = sum("away"), h = sum("home");
        // Home ahead in the bottom of a final-or-later inning: they've won it.
        if (g.half === "bottom" && h > a)
            return true;
        // Everything else is judged in endHalf, once a half is genuinely complete.
        return false;
    };
    const mutate = (fn) => {
        pushHistory();
        setGame((g) => {
            const n = snapshot(g);
            n.pendRuns = 0;
            const inn0 = n.inning, half0 = n.half;
            fn(n);
            n.pendRuns = 0;
            // Reaching the cap ends the half-inning — unless the play already
            // ended it (third out) or we're in an uncapped inning.
            if (capOn(n) && n.inning === inn0 && n.half === half0 && halfScored(n) >= runCap)
                endHalf(n);
            // ...then see whether that settled the game
            if (n.autoOver || autoFinal(n)) {
                n.autoOver = false;
                n.over = true;
                n.bases = emptyBases();
                if (!n.decisions)
                    n.decisions = { w: null, l: null, s: null };
                n.decisions = suggestDecisions(n);
                n.lastPlay = "Final";
            }
            return n;
        });
    };
    // Kinds driven by the batter at the plate. Everything else (balk, steal,
    // wild pitch) belongs to no batter, so the story doesn't name one.
    const BATTER_KINDS = ["1B", "2B", "3B", "HR", "walk", "hbp", "ibb", "error", "fc", "dp", "sacfly", "sacbunt", "groundout", "ci"];
    // `kind` names the play that drove the runs in. Recorded here rather than
    // in closePA because some plays (sac fly) score AFTER the PA is closed.
    const addRuns = (g, n, kind) => {
        if (n <= 0)
            return;
        if (capOn(g)) {
            const room = Math.max(0, runCap - halfScored(g));
            if (n > room)
                n = room; // runs past the cap don't count
            if (n <= 0)
                return;
        }
        const row = g.linescore[g.inning - 1];
        row[battingSide] = (row[battingSide] || 0) + n;
        if (!g.scoring)
            g.scoring = [];
        const k = (kind || "play").split(":")[0];
        // Batter-driven kinds (HR, hit, walk, sac...) belong to whoever is at the
        // plate RIGHT NOW — not whatever PA row happens to be open. On a
        // first-pitch home run no PA row exists yet, and g.openPA can still point
        // at the PREVIOUS batter's just-closed PA, which would misattribute the
        // run. Read the live batter from the lineup instead.
        let batter = null;
        let batterIdx = null;
        if (BATTER_KINDS.indexOf(k) >= 0) {
            const lu = g.lineup && g.lineup[battingSide];
            batterIdx = g.batter[battingSide];
            const cur = lu && lu[batterIdx];
            batter = cur ? cur.name : (g.openPA != null && g.log[g.openPA] ? g.log[g.openPA].batter : g.lastPAB || null);
        }
        g.scoring.push({ i: g.inning, h: g.half, side: battingSide, batter, bi: batterIdx, runs: n, kind: kind || "play" });
    };
    const nextBatter = (g) => {
        const wrapped = (g.batter[battingSide] + 1) % g.lineup[battingSide].length === 0;
        g.batter[battingSide] =
            (g.batter[battingSide] + 1) % g.lineup[battingSide].length;
        if (wrapped && g.orderLocked)
            g.orderLocked[battingSide] = true;
        g.balls = 0;
        g.strikes = 0;
    };
    const endHalf = (g) => {
        // A half-inning just finished — this is the only safe moment to call a
        // game on the away team's lead, because the home half is now over too.
        (() => {
            if (g.over || !g.linescore)
                return;
            const sched = scheduledInnings();
            if (g.inning < sched)
                return;
            const sum = (side) => g.linescore.reduce((t, r) => t + (r[side] || 0), 0);
            const a = sum("away"), h = sum("home");
            // top half done and home already ahead -> they don't need to bat
            if (g.half === "top" && h > a)
                g.autoOver = true;
            // bottom half done and someone leads -> final
            if (g.half === "bottom" && a !== h)
                g.autoOver = true;
        })();
        // Mercy rule (Provincials 1.10): "12 runs after 4 innings (3.5 with the
        // home team ahead)". A completed top half counts as the half-inning
        // variant, but ONLY when the home team is the one ahead — the visitors
        // leading after the top means the home team still bats.
        (() => {
            if (g.autoOver || g.over || !mercy)
                return;
            const rules = String(mercy).split(",").map((p) => {
                const m = p.trim().match(/^(\d+)\s*@\s*([\d.]+)$/);
                return m ? { runs: Number(m[1]), inn: Number(m[2]) } : null;
            }).filter(Boolean);
            if (!rules.length)
                return;
            const sum = (side) => g.linescore.reduce((t, r) => t + (r[side] || 0), 0);
            const a = sum("away"), h = sum("home");
            const lead = Math.abs(a - h);
            const homeAhead = h > a;
            // innings completed by the trailing side
            const done = g.half === "bottom" ? g.inning : g.inning - 1;
            const halfDone = g.half === "top" ? g.inning - 0.5 : g.inning;
            rules.forEach((r) => {
                if (lead < r.runs)
                    return;
                if (done >= r.inn)
                    g.autoOver = true;
                // the half-inning form only applies with the home team ahead
                else if (homeAhead && halfDone >= r.inn - 0.5)
                    g.autoOver = true;
            });
        })();
        // Half-inning summary line: what the side that just batted did, and who's
        // due up next. Gives the play-by-play natural breaks and the replay
        // chapter markers. Computed BEFORE the flip, while inning/half still
        // describe the half that just finished.
        try {
            const bs = g.half === "top" ? "away" : "home";
            const fs = bs === "away" ? "home" : "away";
            const mark = g.halfMark || { hits: 0, err: 0 };
            const row = g.linescore[g.inning - 1] || {};
            const R = (row[bs] || 0);
            const H = Math.max(0, (g.hits[bs] || 0) - (mark.hits || 0));
            const E = Math.max(0, (g.errors[fs] || 0) - (mark.err || 0));
            const P = ((g.pitchers && g.pitchers[fs]) || []).reduce((a, p) => a + ((p.pInn && p.pInn[g.inning]) || 0), 0);
            const nextLU = (g.lineup && g.lineup[fs]) || [];
            const start = (g.batter && g.batter[fs]) || 0;
            const due = nextLU.length
                ? [0, 1, 2].map((k) => { const p = nextLU[(start + k) % nextLU.length]; return p ? p.name : ""; }).filter(Boolean).join(", ")
                : "";
            const when = g.half === "top" ? `Middle of ${ordinal(g.inning)}` : `End of ${ordinal(g.inning)}`;
            const bat = (teams[bs] && teams[bs].name) || (bs === "away" ? "Visitors" : "Home");
            const fld = (teams[fs] && teams[fs].name) || (fs === "away" ? "Visitors" : "Home");
            g.log.push({ type: "ev", i: g.inning, h: g.half, k: "half",
                t: `${when} \u2014 ${bat} ${R}R ${H}H ${E}E on ${P} pitch${P === 1 ? "" : "es"}${due ? ` \u00B7 ${fld} due up: ${due}` : ""}` });
        }
        catch (_h) { }
        g.balls = 0;
        g.strikes = 0;
        g.outs = 0;
        g.bases = emptyBases();
        g.openHit = null;
        g.openPlay = null;
        // An at-bat cut short by a third out on the bases never closed. Release it,
        // or the next half-inning's first pitch lands on the previous batter's row.
        g.openPA = null;
        g.coachPitch = null;
        g.wpMark = null;
        g.pendRuns = 0;
        g.openK = null;
        g.openTag = null;
        // If that half ended the game, stop here. Flipping would add a phantom
        // inning to the linescore and — past the scheduled length — place an
        // extra-innings runner for a half that will never be played.
        if (g.autoOver) {
            g.halfPA = 0;
            return;
        }
        if (g.half === "top") {
            g.half = "bottom";
            const row = g.linescore[g.inning - 1];
            if (row.home === null)
                row.home = 0;
        }
        else {
            g.half = "top";
            g.inning += 1;
            if (!g.linescore[g.inning - 1])
                g.linescore.push({ away: 0, home: null });
        }
        g.halfPA = 0;
        // baseline for the next half's summary
        {
            const nbs = g.half === "top" ? "away" : "home";
            const nfs = nbs === "away" ? "home" : "away";
            g.halfMark = { hits: g.hits[nbs] || 0, err: g.errors[nfs] || 0 };
            // Extra-innings tiebreak: the half starts with a runner on 2nd — the
            // batter who made the last out, i.e. the one ahead of the leadoff
            // hitter. He's flagged `placed` (no plate appearance, so his scorebook
            // cell is left alone) and `ue`, because the pitcher didn't put him on:
            // a run he scores is unearned.
            // Provincials 1.13: round-robin extras start with runners on 1st AND
            // 2nd (the previous two batters). Elimination games are played under
            // normal rules, so the stage switches this off.
            // "Championship" contains no "final", so it must be matched explicitly —
            // missing it would put runners on in the game that decides the title.
            const elim = /final|champ|semi|quarter|bronze|elim/i.test(stage || "");
            if (extraRunner !== "off" && !elim && g.inning > scheduledInnings()) {
                const lu = (g.lineup && g.lineup[nbs]) || [];
                if (lu.length) {
                    const nextIdx = (g.batter && g.batter[nbs]) || 0;
                    const prev1 = (nextIdx - 1 + lu.length) % lu.length; // last batter
                    const prev2 = (nextIdx - 2 + lu.length) % lu.length; // the one before
                    const mk = (b) => ({ b, rp: curPIdx(g, nfs), ue: true, placed: true });
                    const nm = (b) => (lu[b] ? lu[b].name : "Runner");
                    if (extraRunner === "both") {
                        g.bases.second = mk(prev1);
                        g.bases.first = mk(prev2);
                        g.log.push({ type: "ev", i: g.inning, h: g.half, k: "half",
                            t: `Extra innings \u2014 ${nm(prev2)} at 1st, ${nm(prev1)} at 2nd` });
                    }
                    else {
                        g.bases.second = mk(prev1);
                        g.log.push({ type: "ev", i: g.inning, h: g.half, k: "half",
                            t: `Extra innings \u2014 ${nm(prev1)} starts at 2nd` });
                    }
                }
            }
        }
    };
    const recordOut = (g) => {
        g.outs += 1;
        if (g.outs >= 3) {
            endHalf(g);
            return true;
        }
        return false;
    };
    // "#12 Marcus B." for the play-by-play, matching the box score format.
    // The number is looked up live from the lineup, never baked into stored
    // log fields, so renames and number edits keep working.
    const numLabel = (name, num) => (num != null && String(num).trim() ? `#${String(num).trim()} ${name}` : name);
    const batterLabelAt = (g, side, idx) => {
        const p = g.lineup && g.lineup[side] && g.lineup[side][idx];
        return p ? numLabel(p.name, p.num) : "";
    };
    const currentBatterName = () => batterLabelAt(game, battingSide, game.batter[battingSide]);
    // Prefix a logged batter's jersey for display. The log stores the raw name
    // (so rename can match it); resolve the number from the half-inning's lineup
    // at render time, so number edits and renames both stay correct.
    const logBatterLabel = (e) => jerseyForLog(game.lineup, e);
    // current pitcher = last entry in the team's pitcher list
    const curP = (g, side) => g.pitchers[side][g.pitchers[side].length - 1];
    const pLabel = (pp) => (pp && pp.num ? `#${pp.num} ${pp.name}` : (pp && pp.name) || "");
    // who is playing position n (1-9) for the fielding team right now
    const fielderAt = (g, side, n) => {
        const fp = FPOS.find((p) => p.n === Number(n));
        if (!fp)
            return "";
        const pl = ((g.lineup && g.lineup[side]) || []).find((p) => p.pos === fp.l);
        return pl ? pl.name : "";
    };
    // charge an error to the fielding team, attributed to a fielder when known
    // `kind`: "t" = throwing error, "f" = fielding error, "" = unspecified.
    // Both are one error against the fielder; the distinction is what the book
    // says happened, and it's what tells you why runners took extra bases.
    // Ask fielding-or-throwing first, then who. Skipping the kind still works —
    // it just records a plain E, exactly as before.
    const askError = (title, onPick) => setErrKind({ title, onPick });
    const logError = (g, pos, kind) => {
        g.errors[fieldingSide] += 1;
        if (!g.errLog)
            g.errLog = [];
        const n = Number(pos);
        g.errLog.push({ side: fieldingSide, pos: n || null, kind: kind || "",
            name: n ? fielderAt(g, fieldingSide, n) : "", inning: g.inning });
        const tag = kind === "t" ? "th" : kind === "f" ? "f" : "";
        return n ? `E${n}${tag}` : "E";
    };
    const curPIdx = (g, side) => g.pitchers[side].length - 1;
    // Runners remember which pitcher put them on base ("rp"), so an inherited
    // runner's run is charged to the pitcher who allowed him, not the reliever.
    const mkRunner = (g, bIdx) => ({ b: bIdx, rp: curPIdx(g, fieldingSide) });
    const staffTotal = (g, side) => g.pitchers[side].reduce((s, p) => s + p.pitches, 0);
    // every pitch is charged to the fielding team's current pitcher
    const addPitch = (g, isStrike = true) => {
        // Once coach pitch is under way the coach is throwing, so nothing after
        // ball four counts on the pitcher's count. Guarding here covers every play
        // path (hit, out, FC, DP...) rather than 18 separate call sites.
        if (g.coachPitch)
            return;
        const p = curP(g, fieldingSide);
        p.pitches += 1;
        p.pInn = p.pInn || {};
        p.pInn[g.inning] = (p.pInn[g.inning] || 0) + 1;
        if (isStrike)
            p.strikes = (p.strikes || 0) + 1;
    };
    // charge a stat to the current pitcher of the fielding team
    const chargeP = (g, field, n = 1) => {
        if (n <= 0)
            return;
        const p = curP(g, fieldingSide);
        // a field added after this game was saved would otherwise go NaN
        if (typeof p[field] !== "number")
            p[field] = 0;
        p[field] += n;
    };
    // sets the ticker AND appends to the play-by-play log
    // kind: "pitch" (count events, shown dim) | "play" | "info"
    // Something that happened mid-at-bat (passed ball, wild pitch, steal, balk)
    // belongs to that plate appearance, not to a separate line after it — the
    // play-by-play otherwise reads as though it happened after the result.
    const logDuringPA = (g, text, kind = "play") => {
        const row = g.openPA != null ? g.log[g.openPA] : null;
        if (row && row.type === "pa" && !row.result) {
            // stamp the bases AS THEY NOW STAND — a steal mid-at-bat has already
            // moved the runner, and the replay needs that to animate on this beat
            // rather than waiting for the at-bat to finish.
            const b = g.bases;
            const rn = (r) => {
                if (!r)
                    return null;
                if (r.cr)
                    return r.cr.name;
                const p = r.b != null && g.lineup[battingSide] ? g.lineup[battingSide][r.b] : null;
                return p ? p.name : null;
            };
            (row.mid = row.mid || []).push({ t: text, at: (row.seq || []).length, outs: g.outs,
                on1: !!b.first, on2: !!b.second, on3: !!b.third,
                r1: rn(b.first), r2: rn(b.second), r3: rn(b.third) });
            g.lastPlay = text;
        }
        else if (g.openPlay != null && g.log[g.openPlay])
            amendPA(g, g.openPlay, text, text); // still part of the batted ball
        else
            logPlay(g, text, kind);
    };
    const logPlay = (g, text, kind = "play") => {
        g.lastPlay = text;
        g.log.push({ type: "ev", i: g.inning, h: g.half, t: text, k: kind });
    };
    /* --- plate-appearance grouping ---
       Each batter gets ONE log row: name + pitch sequence + result,
       e.g. "Jake M.  strike-ball-ball-foul-groundout" */
    const ensurePA = (g) => {
        if (g.openPA != null && g.log[g.openPA] && !g.log[g.openPA].result)
            return;
        g.openPlay = null; // a new plate appearance closes the previous play's drag window
        // Stamp the situation as the batter steps in — situational splits (RISP,
        // two-out, leadoff, runners-on) can only be computed from state captured
        // AT the plate appearance, never reconstructed from the final log.
        const b = g.bases;
        const on1 = !!b.first, on2 = !!b.second, on3 = !!b.third;
        const anyOn = on1 || on2 || on3;
        // who is on each base, for replay
        const rname = (r) => {
            if (!r)
                return null;
            if (r.cr)
                return r.cr.name;
            const p = r.b != null && g.lineup[battingSide] ? g.lineup[battingSide][r.b] : null;
            return p ? p.name : null;
        };
        // leadoff = first plate appearance of this half-inning
        const leadoff = !g.log.some((e) => e.type === "pa" && e.i === g.inning && e.h === g.half);
        g.log.push({
            type: "pa",
            i: g.inning,
            h: g.half,
            batter: g.lineup[battingSide][g.batter[battingSide]].name,
            bi: g.batter[battingSide],
            side: battingSide,
            sit: {
                outs: g.outs,
                on1, on2, on3,
                runnersOn: anyOn,
                risp: on2 || on3, // runner in scoring position (2nd or 3rd)
                loaded: on1 && on2 && on3,
                empty: !anyOn,
                leadoff,
                // running score as this batter steps in — lets a replay show the
                // scoreboard at any point without re-deriving it from the log
                aR: (g.linescore || []).reduce((n, r) => n + (r.away || 0), 0),
                hR: (g.linescore || []).reduce((n, r) => n + (r.home || 0), 0),
                r1: rname(b.first), r2: rname(b.second), r3: rname(b.third),
            },
            seq: [],
            result: null,
        });
        g.openPA = g.log.length - 1;
    };
    const logPitch = (g, label, ticker) => {
        g.wpMark = null; // a new pitch means any further advance is a new WP/PB
        ensurePA(g);
        g.log[g.openPA].seq.push(label);
        g.lastPlay = ticker;
    };
    // fold runner movement that's part of the open hit into that batter's PA row
    const amendOpenHit = (g, extra, ticker) => {
        const entry = g.log[g.openHit.log];
        if (entry && entry.type === "pa")
            entry.result += `; ${extra}`;
        g.lastPlay = ticker;
    };
    // index of the most recent plate-appearance row in the log (-1 if none)
    const lastPAIdx = (g) => {
        for (let i = g.log.length - 1; i >= 0; i--)
            if (g.log[i].type === "pa")
                return i;
        return -1;
    };
    // append something that happened during an at-bat onto that same PA row,
    // so a run/RBI shows on the batter's line instead of a separate event
    const amendPA = (g, idx, extra, ticker) => {
        if (idx >= 0 && g.log[idx] && g.log[idx].type === "pa")
            g.log[idx].result += `; ${extra}`;
        if (ticker)
            g.lastPlay = ticker;
    };
    // Something that happened as PART of the batted ball still resolving (an
    // error on the throw, obstruction) belongs on that play's line, not on a
    // line of its own. Outside that window it's a standalone event.
    // Deliberately NOT used for steals / caught stealing / wild pitch — those
    // happen on a pitch, so they really are their own events.
    const foldOrLog = (g, extra, ticker, standalone) => {
        if (g.openPlay != null && g.log[g.openPlay])
            amendPA(g, g.openPlay, extra, ticker);
        else
            logPlay(g, standalone);
    };
    const closePA = (g, result, ticker, oc) => {
        ensurePA(g);
        const row = g.log[g.openPA];
        row.result = result;
        // Count the batter finished in — supports count-based splits. On a ball
        // in play g.balls/g.strikes hold the count going INTO the deciding pitch
        // (the pitch itself isn't a called ball/strike), which is the count the
        // hitter was working in; on a walk/K it's the terminal 4/3.
        if (row.sit) {
            const balls = g.balls, strikes = g.strikes;
            row.sit.balls = balls;
            row.sit.strikes = strikes;
            row.sit.firstPitch = (balls === 0 && strikes === 0);
            row.sit.twoStrikes = strikes >= 2;
            row.sit.fullCount = (balls === 3 && strikes === 2);
            // ahead/behind from the hitter's view (more balls = ahead)
            row.sit.countState = balls > strikes ? "ahead" : strikes > balls ? "behind" : "even";
            if (oc)
                row.sit.oc = oc; // outcome category for AVG/OBP within a split
        }
        g.coachPitch = null;
        g.lastPAB = row.batter; // sac flies score after the PA closes
        g.openPA = null;
        g.lastPlay = ticker;
        const p = curP(g, fieldingSide);
        if (p)
            p.bf = (p.bf || 0) + 1;
        g.halfPA = (g.halfPA || 0) + 1;
    };
    // '' | 'warn' (within 10 of limit) | 'over' (at/past limit)
    const pitchStatus = (cur) => {
        if (!pitchLimit || pitchLimit <= 0)
            return "";
        if (cur >= pitchLimit)
            return "over";
        if (cur >= pitchLimit - 10)
            return "warn";
        return "";
    };
    /* --- baserunning --- */
    // Bases hold runner identity: false = empty, { b: lineupIdx | null } = runner
    // (b is null for manually-placed runners we can't attribute).
    const creditRun = (g, runner) => {
        if (!runner)
            return;
        if (capOn(g) && capRoom(g) <= 0)
            return; // half-inning already at its run limit — this runner doesn't score
        g.pendRuns = (g.pendRuns || 0) + 1;
        if (runner.b != null) {
            g.stats[battingSide][runner.b].r += 1;
            cardAdvance(g, runner, 4);
        }
        // charge the run to whoever put this runner on base (inherited runners)
        const staff = g.pitchers[fieldingSide];
        const i = runner.rp != null && staff[runner.rp] ? runner.rp : staff.length - 1;
        staff[i].r += 1;
        if (runner.ue)
            staff[i].uer = (staff[i].uer || 0) + 1;
    };
    /* --- scorebook card tracking --- */
    const cardMark = (g, bIdx, res, base, outNo) => {
        if (!g.card)
            g.card = { away: [], home: [] }; // resumed older save
        // outNo: which out of the inning this was (1-3). Every out-marking call
        // site runs before recordOut, so the pending out is g.outs + 1.
        const out = outNo != null ? outNo : base === 0 ? g.outs + 1 : null;
        if (base === 0)
            g.lastOut = { side: battingSide, b: bIdx }; // usual courtesy runner
        g.card[battingSide].push({ b: bIdx, inning: g.inning, res, base, out });
    };
    // a runner was retired on the bases — number the out in their own cell
    const cardOut = (g, runner, outNo) => {
        if (!g.card || !runner || runner.b == null)
            return;
        const list = g.card[battingSide];
        for (let i = list.length - 1; i >= 0; i--) {
            if (list[i].b === runner.b && list[i].base < 4) {
                list[i].out = outNo != null ? outNo : g.outs + 1;
                return;
            }
        }
    };
    // a runner moved up: update how far their scorebook diamond is drawn
    const cardAdvance = (g, runner, base) => {
        if (!g.card || !runner || runner.b == null || runner.placed)
            return;
        const list = g.card[battingSide];
        for (let i = list.length - 1; i >= 0; i--) {
            if (list[i].b === runner.b && list[i].base < 4) {
                if (base > list[i].base)
                    list[i].base = base;
                return;
            }
        }
    };
    // All runners advance n bases (station-to-station); batter (by lineup index)
    // takes base n. Returns runs scored.
    const advanceAll = (g, n, batterIdx) => {
        const order = [
            ["third", 3],
            ["second", 2],
            ["first", 1],
        ];
        let runs = 0;
        const next = emptyBases();
        const slot = (i) => (i === 1 ? "first" : i === 2 ? "second" : "third");
        for (const [base, pos] of order) {
            const runner = g.bases[base];
            if (!runner)
                continue;
            const target = pos + n;
            if (target >= 4) {
                runs += 1;
                creditRun(g, runner);
            }
            else {
                next[slot(target)] = runner;
                cardAdvance(g, runner, target);
            }
        }
        if (batterIdx != null) {
            if (n >= 4) {
                runs += 1;
                creditRun(g, mkRunner(g, batterIdx));
            }
            else
                next[slot(n)] = mkRunner(g, batterIdx);
        }
        g.bases = next;
        return runs;
    };
    // Forced advancement only (walk, HBP, reach on error): batter takes 1st,
    // each forced runner moves up; a runner forced from 3rd scores.
    const forceAdvance = (g, batterIdx) => {
        let runs = 0;
        if (g.bases.first) {
            if (g.bases.second) {
                if (g.bases.third) {
                    runs += 1;
                    creditRun(g, g.bases.third);
                }
                cardAdvance(g, g.bases.second, 3);
                g.bases.third = g.bases.second;
            }
            cardAdvance(g, g.bases.first, 2);
            g.bases.second = g.bases.first;
        }
        g.bases.first = mkRunner(g, batterIdx);
        return runs;
    };
    // Groundout advancement: the batter is OUT (unlike forceAdvance, which puts
    // him on first). Forced runners still have to move up — a runner is forced
    // only when every base behind him is occupied. So a runner on first with the
    // batter grounding out is forced to second; a runner on second with first
    // base empty is NOT forced and holds. A forced runner from third scores.
    const groundoutAdvance = (g) => {
        const b = g.bases;
        let runs = 0;
        const moves = []; // {name, to} for each runner that advanced — for the log
        const nameAt = (r) => (r && r.cr ? `${r.cr.name} (CR)` : (r && r.b != null ? g.lineup[battingSide][r.b].name : "Runner"));
        if (b.first) {
            if (b.second) {
                if (b.third) {
                    runs += 1;
                    moves.push({ name: nameAt(b.third), to: "home" });
                    creditRun(g, b.third);
                }
                cardAdvance(g, b.second, 3);
                moves.push({ name: nameAt(b.second), to: "3rd" });
                b.third = b.second;
            }
            cardAdvance(g, b.first, 2);
            moves.push({ name: nameAt(b.first), to: "2nd" });
            b.second = b.first;
        }
        b.first = false; // batter was retired
        return { runs, moves };
    };
    // Fielder's choice advancement. The runner at `outBase` is retired; every
    // OTHER forced runner moves up one base. A runner is forced when every base
    // behind them is occupied (the batter always forces 1st), so a 6-4 with
    // runners on 1st and 2nd leaves 1st and 3rd. Unforced runners hold — tap
    // the base to move them.
    const fcAdvance = (g, outBase, batterIdx) => {
        const b = g.bases;
        const forced = {
            first: !!b.first,
            second: !!b.first && !!b.second,
            third: !!b.first && !!b.second && !!b.third,
        };
        let runs = 0;
        const next = emptyBases();
        // deepest runner first so an advancing runner never clobbers a held one
        if (b.third && outBase !== "third") {
            if (forced.third) {
                runs += 1;
                creditRun(g, b.third);
            }
            else
                next.third = b.third;
        }
        if (b.second && outBase !== "second") {
            if (forced.second) {
                cardAdvance(g, b.second, 3);
                next.third = b.second;
            }
            else
                next.second = b.second;
        }
        if (b.first && outBase !== "first") {
            cardAdvance(g, b.first, 2);
            next.second = b.first;
        }
        next.first = mkRunner(g, batterIdx);
        g.bases = next;
        return runs;
    };
    /* --- count buttons --- */
    const tapBall = () => mutate((g) => {
        addPitch(g, false);
        g.openK = null;
        g.openHit = null;
        g.openTag = null;
        // BNS 12U Girls (5.4.2.8): no walks. On ball four the coach pitches and the
        // batter gets (3 - strikes) attempts to put it in play, or she's out. The
        // four balls still count on the pitcher's count; the coach's don't count
        // for anyone. Gated to the division so nothing else in the app changes.
        if (g.balls === 3 && noWalk[battingSide]) {
            g.balls = 4;
            g.coachPitch = { b: g.batter[battingSide], left: Math.max(1, 3 - g.strikes) };
            logPitch(g, "ball", `Ball 4 \u2014 coach pitch, ${g.coachPitch.left} attempt${g.coachPitch.left === 1 ? "" : "s"}`);
            return;
        }
        if (g.balls === 3) {
            const st = g.stats[battingSide][g.batter[battingSide]];
            st.bb += 1;
            chargeP(g, "bb");
            cardMark(g, g.batter[battingSide], "BB", 1);
            const runs = forceAdvance(g, g.batter[battingSide]);
            addRuns(g, runs, "walk");
            st.rbi += runs; // bases-loaded walk
            closePA(g, runs ? "walk, run forced in" : "walk", `${currentBatterName()} walks${runs ? ", run forced in" : ""}`, "BB");
            // Ball four is often also a wild pitch or passed ball — runners moving
            // on it belong on the walk's line, not as separate events afterwards.
            if (g.bases.first || g.bases.second || g.bases.third)
                g.openPlay = lastPAIdx(g);
            nextBatter(g);
        }
        else {
            g.balls += 1;
            logPitch(g, "ball", `Ball ${g.balls}`);
        }
    });
    const tapStrike = (kind) => mutate((g) => {
        addPitch(g);
        g.openK = null;
        g.openHit = null;
        g.openTag = null;
        if (g.strikes === 2) {
            const st = g.stats[battingSide][g.batter[battingSide]];
            st.ab += 1;
            st.k += 1;
            chargeP(g, "k");
            chargeP(g, "outs");
            // ꓘ (backwards K) for a called third strike, K for swinging
            const looking = kind === "looking";
            cardMark(g, g.batter[battingSide], looking ? "\uA4D8" : "K", 0);
            const d3kLegal = !g.bases.first || g.outs === 2;
            const kBatter = g.batter[battingSide];
            const verb = looking ? "strikes out looking" : kind === "swinging" ? "strikes out swinging" : "strikes out";
            closePA(g, looking ? "strikeout looking" : kind === "swinging" ? "strikeout swinging" : "strikeout", `${currentBatterName()} ${verb}`, "K");
            const flipped = recordOut(g);
            if (!flipped)
                nextBatter(g);
            else
                advanceOrder(g);
            if (d3kLegal)
                g.openK = { b: kBatter };
        }
        else {
            g.strikes += 1;
            const lbl = kind === "looking" ? "looking strike" : kind === "swinging" ? "swinging strike" : "strike";
            logPitch(g, lbl, `Strike ${g.strikes}${kind === "looking" ? " (looking)" : kind === "swinging" ? " (swinging)" : ""}`);
        }
    });
    const tapHBP = () => mutate((g) => {
        addPitch(g, false);
        g.openK = null;
        g.openHit = null;
        g.openTag = null;
        const bIdx = g.batter[battingSide];
        const st = g.stats[battingSide][bIdx];
        st.hbp = (st.hbp || 0) + 1;
        chargeP(g, "hbp"); // NOT "bb" — a hit batsman is not a base on balls
        cardMark(g, bIdx, "HP", 1);
        const runs = forceAdvance(g, bIdx);
        addRuns(g, runs, "hbp");
        st.rbi += runs;
        closePA(g, runs ? "hit by pitch, run forced in" : "hit by pitch", `${currentBatterName()} hit by pitch${runs ? ", run forced in" : ""}`, "HBP");
        nextBatter(g);
    });
    const tapFoul = () => mutate((g) => {
        addPitch(g);
        g.openK = null;
        g.openHit = null;
        g.openTag = null;
        if (g.strikes < 2)
            g.strikes += 1;
        logPitch(g, "foul", "Foul ball");
    });
    // Foul tip: caught by the catcher, so it's ALWAYS a strike — including
    // strike three (and no dropped-3rd-strike, since the tip was caught).
    const tapFoulTip = () => mutate((g) => {
        addPitch(g);
        g.openK = null;
        g.openHit = null;
        g.openTag = null;
        if (g.strikes === 2) {
            const st = g.stats[battingSide][g.batter[battingSide]];
            st.ab += 1;
            st.k += 1;
            chargeP(g, "k");
            chargeP(g, "outs");
            cardMark(g, g.batter[battingSide], "K", 0);
            closePA(g, "strikeout", `${currentBatterName()} strikes out on a foul tip`, "K");
            const flipped = recordOut(g);
            if (!flipped)
                nextBatter(g);
            else
                advanceOrder(g);
        }
        else {
            g.strikes += 1;
            logPitch(g, "foul tip", `Foul tip — strike ${g.strikes}`);
        }
    });
    // advance batting order without resetting the (already reset) count
    const advanceOrder = (g) => {
        const wrapped = (g.batter[battingSide] + 1) % g.lineup[battingSide].length === 0;
        g.batter[battingSide] =
            (g.batter[battingSide] + 1) % g.lineup[battingSide].length;
        if (wrapped && g.orderLocked)
            g.orderLocked[battingSide] = true;
    };
    /* --- play outcomes (one tap, auto baserunning) --- */
    // loc: fielder position number (1-9) where the ball was hit, or "" if skipped.
    // The scorebook cell reads "1B8" — a single to center.
    const playHit = (basesTaken, label, loc, over, hold, contact) => mutate((g) => {
        addPitch(g);
        g.openK = null;
        const bIdxForHit = g.batter[battingSide];
        const st = g.stats[battingSide][g.batter[battingSide]];
        const name = currentBatterName();
        st.ab += 1;
        st.h += 1;
        if (basesTaken === 2)
            st.x2b = (st.x2b || 0) + 1;
        else if (basesTaken === 3)
            st.x3b = (st.x3b || 0) + 1;
        else if (basesTaken >= 4)
            st.xhr = (st.xhr || 0) + 1;
        g.hits[battingSide] += 1;
        chargeP(g, "h");
        if (basesTaken >= 4)
            chargeP(g, "hr");
        const hitTag = ["1B", "2B", "3B", "HR"][Math.min(basesTaken, 4) - 1];
        const where = posLabel(loc);
        cardMark(g, bIdxForHit, hitTag + (loc ? String(loc) : ""), Math.min(basesTaken, 4));
        // On an infield hit the ball never leaves the infield, so runners hold
        // and the scorer moves whoever actually went. Everything else advances.
        let runs = 0;
        if (hold) {
            const b = g.bases;
            const nb = { first: mkRunner(g, g.batter[battingSide]), second: b.second, third: b.third };
            if (b.first) { // forced up only if first was occupied
                if (!b.second)
                    nb.second = b.first;
                else if (!b.third)
                    nb.third = b.first;
                else { runs += 1; creditRun(g, b.third); nb.third = b.second; nb.second = b.first; }
            }
            g.bases = nb;
        }
        else
            runs = advanceAll(g, basesTaken, g.batter[battingSide]);
        addRuns(g, runs, hitTag + (loc ? ":" + loc : ""));
        st.rbi += runs;
        // "over the CF fence" vs the (default) inside-the-park "to CF" — most
        // youth home runs never leave the yard, so plain HR keeps the old wording
        // and old games replay unchanged.
        const shape=CONTACT[contact?.kind]?.[0];
        const desc = `${label}${shape?" · "+shape.toLowerCase():""}${where ? (over ? ` over the ${where} fence` : ` to ${where}`) : ""}${runs ? ` — ${runs} score${runs > 1 ? "" : "s"}` : ""}`;
        closePA(g, desc, `${name}: ${desc}`, hitTag);
        const logIndex=lastPAIdx(g);
        const row=g.log[logIndex];
        if(contact?.kind) row.hitType=contact.kind;
        if(contact?.point) row.spray={...contact.point,tag:hitTag,num:g.lineup[battingSide][bIdxForHit].num};
        g.openHit = { b: bIdxForHit, log: logIndex };
        if (g.bases.first || g.bases.second || g.bases.third)
            g.openPlay = g.log.length - 1;
        nextBatter(g);
    });
    const playError = (pos, ek) => mutate((g) => {
        addPitch(g);
        g.openK = null;
        g.openHit = null;
        g.openTag = null;
        const st = g.stats[battingSide][g.batter[battingSide]];
        const name = currentBatterName();
        st.ab += 1;
        const enote = logError(g, pos, ek);
        cardMark(g, g.batter[battingSide], enote, 1);
        // a run forced home by the error is unearned — flag the runner so the
        // charge lands on whichever pitcher put him on base
        if (g.bases.first && g.bases.second && g.bases.third)
            g.bases.third.ue = true;
        const runs = forceAdvance(g, g.batter[battingSide]);
        addRuns(g, runs, "error"); // unearned, no RBI
        if (g.bases.first)
            g.bases.first.ue = true; // reached on error -> unearned if he scores
        closePA(g, `reached on ${enote}${runs ? ", run scores" : ""}`, `${name} reaches on error (${enote})${runs ? ", run scores" : ""}`, "ROE");
        // leave the drag/advance window open so another runner taking an extra
        // base on the same play folds onto this line instead of a new event
        if (g.bases.first || g.bases.second || g.bases.third)
            g.openPlay = lastPAIdx(g);
        nextBatter(g);
    });
    // Coach pitch: one attempt used (swing and miss, or a foul that counts).
    const coachPitchMiss = () => mutate((g) => {
        if (g.coachPitch && g.coachPitch.left > 0)
            g.coachPitch.left -= 1;
        g.lastPlay = `Coach pitch \u2014 ${g.coachPitch ? g.coachPitch.left : 0} attempt${g.coachPitch && g.coachPitch.left === 1 ? "" : "s"} left`;
    });
    // Out of attempts. Charged as an at-bat and an out, but NO strikeout — she
    // should have walked, and the coach threw the pitches, so neither the batter's
    // K column nor the pitcher's is touched.
    const coachPitchOut = () => mutate((g) => {
        const bIdx = g.batter[battingSide];
        const name = currentBatterName();
        g.stats[battingSide][bIdx].ab += 1;
        chargeP(g, "outs"); // counts toward innings pitched, not strikeouts
        cardMark(g, bIdx, "CP", 0, g.outs + 1);
        closePA(g, "out on coach pitch", `${name} \u2014 out on coach pitch`, "OUT");
        recordOut(g);
        nextBatter(g);
    });
    const playOut = (label, isK, fnote) => mutate((g) => {
        addPitch(g);
        g.openK = null;
        g.openHit = null;
        g.openTag = null;
        const bIdx = g.batter[battingSide];
        const st = g.stats[battingSide][bIdx];
        const name = currentBatterName();
        st.ab += 1;
        if (isK)
            st.k += 1;
        chargeP(g, "outs");
        if (isK)
            chargeP(g, "k");
        const note = (fnote && fnote.length)
            ? fnote
            : isK
                ? "K"
                : label === "groundout"
                    ? "GO"
                    : label === "popup"
                        ? "P"
                        : label === "infieldfly"
                            ? "IF"
                            : label === "lineout"
                                ? "L"
                                : "FO";
        cardMark(g, bIdx, note, 0);
        const d3kLegal = isK && (!g.bases.first || g.outs === 2);
        const flyType = label === "flyout" || label === "popup" || label === "lineout" || label === "infieldfly";
        const hadRunners = !!(g.bases.first || g.bases.second || g.bases.third);
        // On a groundout the forced runners must advance. Capture whether the
        // runner on third was FORCED (1st and 2nd also occupied) before we move
        // anyone — a forced run scores automatically; an unforced runner on
        // third is a judgment call left to the tag prompt below.
        const groundThirdForced = label === "groundout" && !!(g.bases.first && g.bases.second && g.bases.third);
        const groundThirdUnforced = label === "groundout" && !!g.bases.third && !groundThirdForced;
        const labelText = label === "infieldfly" ? "infield fly" : label;
        closePA(g, `${labelText}${fnote ? " " + fnote : ""}`, `${name}: ${labelText}${fnote ? " " + fnote : ""}`, "OUT");
        const flipped = recordOut(g);
        if (label === "groundout" && !flipped) {
            const adv = groundoutAdvance(g); // forced runners move; forced run from 3rd scores
            if (adv.runs)
                addRuns(g, adv.runs, "groundout");
            // Fold the advances onto this out's line, e.g.
            // "groundout 6-3; Batter 1 to 2nd" — runners that only score are
            // covered by the run text, so mention non-scoring advances here.
            const advanced = adv.moves.filter((m) => m.to !== "home");
            if (advanced.length) {
                const txt = advanced.map((m) => `${m.name} to ${m.to}`).join(", ");
                amendPA(g, lastPAIdx(g), txt, `${txt} on the play`);
            }
        }
        if (!flipped)
            nextBatter(g);
        else
            advanceOrder(g);
        if (d3kLegal)
            g.openK = { b: bIdx };
        if (flyType && hadRunners && !flipped)
            g.openTag = { b: bIdx, conv: false, note, log: lastPAIdx(g) };
        // only prompt for a manual RBI when the runner on 3rd was NOT forced —
        // a forced run already scored above
        if (groundThirdUnforced && g.bases.third && !flipped)
            g.openTag = { b: bIdx, kind: "ground", note, log: lastPAIdx(g) };
        // If runners are still on and the inning continues, a manual drag right
        // after this out folds onto this out's line ("groundout 3; X takes 3rd")
        // rather than spawning a separate play-by-play event.
        if (g.bases.first || g.bases.second || g.bases.third) {
            g.openPlay = lastPAIdx(g);
            // 9.04(a)(2) — a run scoring on an infield out is an RBI. Not on a
            // strikeout: a runner coming home there did it on his own.
            if (!isK)
                g.openHit = { b: bIdx, log: lastPAIdx(g) };
        }
    });
    // Fielder picker: choose fielder(s) -> 6-3, F8, 6-4-3, etc. Used by batted outs, DP and FC.
    const isAirOut = (lb) => lb === "flyout" || lb === "popup" || lb === "lineout" || lb === "infieldfly";
    const openFieldPick = (label, isK) => { setFieldSeq([]); setFieldPick({ label, isK }); };
    const openFieldSeq = (title, instr, onRecord) => { setFieldSeq([]); setFieldPick({ label: "seq", isK: false, title, instr, onRecord }); };
    // one tap, records immediately — used for charging an error to a fielder
    const openFieldOne = (title, instr, onRecord) => { setFieldSeq([]); setFieldPick({ label: "one", isK: false, single: true, title, instr, onRecord }); };
    const cancelFieldPick = () => { setFieldPick(null); setFieldSeq([]); };
    const finishFieldPick = (note) => {
        const fp = fieldPick;
        if (!fp)
            return;
        if (fp.onRecord)
            fp.onRecord(note);
        else
            playOut(fp.label, fp.isK, note);
        setFieldPick(null);
        setFieldSeq([]);
    };
    const pickField = (n) => {
        if (!fieldPick)
            return;
        if (fieldPick.single)
            finishFieldPick(String(n)); // one tap -> record the position number
        else if (isAirOut(fieldPick.label))
            finishFieldPick(fieldNote(fieldPick.label, [n])); // single fielder -> record now
        else
            setFieldSeq((seq) => [...seq, n]);
    };
    const recordFieldOut = () => { if (fieldPick) finishFieldPick(fieldNote(fieldPick.label, fieldSeq)); };
    const skipFieldOut = () => { if (fieldPick) finishFieldPick(""); };
    // Fielder's choice: batter reaches, the selected runner is forced out.
    // Remaining runners + batter advance on the force.
    const playFC = (outBase, fnote, interf) => {
        mutate((g) => {
            addPitch(g);
            g.openK = null;
            g.openHit = null;
            g.openTag = null;
            const bIdx = g.batter[battingSide];
            const st = g.stats[battingSide][bIdx];
            const name = currentBatterName();
            st.ab += 1;
            chargeP(g, "outs");
            cardOut(g, g.bases[outBase], g.outs + 1); // the forced runner's own cell
            cardMark(g, bIdx, fnote || "FC", 1);
            const fcTxt = interf
                ? `runner interference${fnote ? " " + fnote : ""} — runner from ${baseLabel(outBase)} out`
                : `fielder's choice${fnote ? " " + fnote : ""} — runner from ${baseLabel(outBase)} forced out`;
            closePA(g, fcTxt, `${name}: ${fcTxt}`, "FC");
            const flipped = recordOut(g);
            if (!flipped) {
                const runs = fcAdvance(g, outBase, bIdx);
                addRuns(g, runs, "fc");
                if (runs)
                    amendPA(g, lastPAIdx(g), runs === 1 ? "run forced in" : `${runs} runs forced in`, "Run forced in on the play");
                // Both must be set BEFORE nextBatter — it advances the batting
                // pointer, and the RBI belongs to the batter who just hit.
                // 9.04(a)(2): a run scoring on a fielder's choice is an RBI.
                {
                    const fcIdx = lastPAIdx(g);
                    if (g.bases.first || g.bases.second || g.bases.third) {
                        g.openPlay = fcIdx;
                        g.openHit = { b: bIdx, log: fcIdx };
                    }
                }
                nextBatter(g);
            }
            else
                advanceOrder(g);
        });
        setFcMenu(false);
    };
    // FC variant: the OUT is the batter at 1st; everyone else moves up
    // Fielder's choice, no out recorded — the defense went after a runner and
    // everyone was safe. Batter is charged an at-bat, no hit, no out.
    const playFCAllSafe = (fnote) => {
        mutate((g) => {
            addPitch(g);
            g.openK = null;
            g.openHit = null;
            g.openTag = null;
            const bIdx = g.batter[battingSide];
            const st = g.stats[battingSide][bIdx];
            const name = currentBatterName();
            st.ab += 1;
            cardMark(g, bIdx, fnote || "FC", 1);
            const runs = fcAdvance(g, null, bIdx); // nobody retired; forced runners move up
            addRuns(g, runs, "fc");
            st.rbi += runs;
            const tail = `${fnote ? " " + fnote : ""} — all safe${runs ? ` — ${runs} score${runs > 1 ? "" : "s"}` : ""}`;
            closePA(g, `fielder's choice${tail}`, `${name}: fielder's choice${tail}`, "FC");
            // Both must be set BEFORE nextBatter — it advances the batting
            // pointer, and the RBI belongs to the batter who just hit.
            // 9.04(a)(2): a run scoring on a fielder's choice is an RBI.
            {
                const fcIdx = lastPAIdx(g);
                if (g.bases.first || g.bases.second || g.bases.third) {
                    g.openPlay = fcIdx;
                    g.openHit = { b: bIdx, log: fcIdx };
                }
            }
            nextBatter(g);
        });
        setFcMenu(false);
    };
    const playFCBatterOut = (fnote) => {
        mutate((g) => {
            addPitch(g);
            g.openK = null;
            g.openHit = null;
            g.openTag = null;
            const bIdx = g.batter[battingSide];
            const st = g.stats[battingSide][bIdx];
            const name = currentBatterName();
            st.ab += 1;
            chargeP(g, "outs");
            cardMark(g, bIdx, fnote || "GO", 0);
            const willPlay = g.outs < 2; // runners only advance if this isn't the 3rd out
            closePA(g, `out at 1st${fnote ? " " + fnote : ""}${willPlay ? " — runners advance" : ""}`, `${name}: out at 1st${fnote ? " " + fnote : ""}${willPlay ? ", runners advance" : ""}`, "OUT");
            const flipped = recordOut(g);
            if (!flipped) {
                const runs = advanceAll(g, 1, null); // station-to-station, no batter
                addRuns(g, runs, "groundout");
                st.rbi += runs; // productive out — RBI credited
                if (runs)
                    amendPA(g, lastPAIdx(g), runs === 1 ? "run scores — RBI" : `${runs} score — RBI`, "Run scores on the play");
                // Both must be set BEFORE nextBatter — it advances the batting
                // pointer, and the RBI belongs to the batter who just hit.
                // 9.04(a)(2): a run scoring on a fielder's choice is an RBI.
                {
                    const fcIdx = lastPAIdx(g);
                    if (g.bases.first || g.bases.second || g.bases.third) {
                        g.openPlay = fcIdx;
                        g.openHit = { b: bIdx, log: fcIdx };
                    }
                }
                nextBatter(g);
            }
            else
                advanceOrder(g);
        });
        setFcMenu(false);
    };
    // Sacrifice bunt / fly: out recorded but NO at-bat charged
    // Sacrifice + fielding error. The batter is credited a sacrifice (no
    // at-bat) and reaches safely because of the error instead of being out.
    //
    // Two things happen and they're scored differently:
    //  1. The SACRIFICE: a runner on 3rd breaks and scores on the bunt itself
    //     (a squeeze). That run is EARNED and the batter gets the RBI — the
    //     error didn't cause it.
    //  2. The ERROR: every other runner takes one extra base, the batter reaches
    //     first, and any run that scores ONLY because of the error is unearned.
    const playSacError = (kind, pos, ek) => {
        mutate((g) => {
            addPitch(g);
            g.openK = null;
            g.openHit = null;
            g.openTag = null;
            const bIdx = g.batter[battingSide];
            const st = g.stats[battingSide][bIdx];
            const name = currentBatterName();
            st.sac = (st.sac || 0) + 1; // sacrifice credited, no at-bat
            const enote = logError(g, pos, ek);
            cardMark(g, bIdx, (kind === "fly" ? "SF" : "SAC") + " " + enote, 1);
            let sacRuns = 0; // scored on the sacrifice (earned, RBI)
            let errRuns = 0; // scored on the error (unearned, no RBI)
            // 1) the squeeze: runner on 3rd scores on the bunt
            if (g.bases.third) {
                creditRun(g, g.bases.third);
                g.bases.third = false;
                sacRuns += 1;
            }
            // 2) the error advances everyone else one extra base beyond their
            //    sacrifice advance (so 1st→3rd, 2nd→home). Flag them unearned;
            //    a runner from 2nd who scores here did so on the error.
            ["first", "second"].forEach((b) => { if (g.bases[b]) g.bases[b].ue = true; });
            errRuns = advanceAll(g, 2, null); // remaining runners up two bases
            g.bases.first = mkRunner(g, bIdx); // batter safe at first on the error
            if (g.bases.first) g.bases.first.ue = true; // reached on the miscue
            if (sacRuns) {
                addRuns(g, sacRuns, "sacbunt"); // earned, credits the batter
                st.rbi += sacRuns;
            }
            if (errRuns)
                addRuns(g, errRuns, "error"); // unearned, no RBI
            const totalRuns = sacRuns + errRuns;
            const tail = `${kind === "fly" ? "sacrifice fly" : "sacrifice bunt"}${sacRuns ? ", run scores" : ""} — ${enote}${errRuns ? `, ${errRuns} more score${errRuns > 1 ? "" : "s"}` : ""}, batter safe`;
            closePA(g, `sac ${kind === "fly" ? "fly" : "bunt"} — ${enote}${totalRuns ? `, ${totalRuns} score${totalRuns > 1 ? "" : "s"}` : ""}, batter safe`, `${name}: ${tail}`, "SACERR");
            // the error keeps the play alive — the run and the batter's extra base
            // belong on this line, not as events after it
            if (g.bases.first || g.bases.second || g.bases.third)
                g.openPlay = lastPAIdx(g);
            nextBatter(g);
        });
        setSacMenu(false);
    };
    const playSac = (kind, fnote) => {
        mutate((g) => {
            addPitch(g);
            g.openK = null;
            g.openHit = null;
            g.openTag = null;
            const bIdx = g.batter[battingSide];
            const st = g.stats[battingSide][bIdx];
            const name = currentBatterName();
            st.sac = (st.sac || 0) + 1;
            chargeP(g, "outs");
            const willPlay = g.outs < 2;
            const flyScores = kind === "fly" && willPlay && g.bases.third;
            cardMark(g, bIdx, kind === "fly" ? "SF" : "SAC", 0);
            const sn = fnote ? ` ${fnote}` : "";
            closePA(g, kind === "fly"
                ? `sac fly${sn}${flyScores ? " — run scores" : ""}`
                : `sac bunt${sn}${willPlay ? " — runners advance" : ""}`, kind === "fly"
                ? `${name}: sacrifice fly${sn}${flyScores ? " — run scores" : ""}`
                : `${name}: sacrifice bunt${sn}`, "SAC");
            const flipped = recordOut(g);
            if (!flipped) {
                if (kind === "fly") {
                    if (g.bases.third) {
                        creditRun(g, g.bases.third);
                        g.bases.third = false;
                        addRuns(g, 1, "sacfly");
                        st.rbi += 1;
                    }
                }
                else {
                    const runs = advanceAll(g, 1, null);
                    addRuns(g, runs, "sacbunt");
                    st.rbi += runs;
                }
                // On a sac fly the runner from 3rd scores automatically, but a
                // runner on 1st or 2nd may tag as well — leave the play open so
                // advancing them folds onto this line instead of a new event.
                if (g.bases.first || g.bases.second || g.bases.third)
                    g.openPlay = lastPAIdx(g);
                // 9.04(a)(2) — a run scoring on a fielder's choice or a
                // sacrifice is an RBI, same as on a hit.
                g.openHit = { b: bIdx, log: lastPAIdx(g) };
                nextBatter(g);
            }
            else
                advanceOrder(g);
        });
        setSacMenu(false);
    };
    // Dropped 3rd strike: rewind to the pre-K snapshot and replay it as
    // "strikeout, batter safe at 1st". K still counts for pitcher & batter; the out doesn't.
    // Uncaught third strike where the batter reaches. `errPos` charges the error
    // that let him reach — the classic K+E2 (catcher retrieves and throws wild)
    // or K+E3 (good throw, first baseman drops it). The batter is still charged
    // the at-bat and the strikeout either way, and the pitcher still gets the K:
    // an error never erases a strikeout.
    // Uncaught third strike where the batter is thrown out at first: the notation
    // is K 2-3 — assist to the catcher, putout to the first baseman. Stats don't
    // change (a strikeout is a strikeout); this records HOW he was retired.
    const kThrowNote = (note) => mutate((g) => {
        const idx = lastPAIdx(g);
        if (note && idx >= 0 && g.log[idx] && g.log[idx].result) {
            g.log[idx].result += ` ${note}`;
            g.lastPlay = `${g.log[idx].batter}: ${g.log[idx].result}`;
        }
        g.openK = null;
    });
    const d3kReach = (errPos) => {
        if (!history.length || !game || !game.openK)
            return;
        const g = snapshot(history[history.length - 1]); // state before the 3rd strike
        const side = g.half === "top" ? "away" : "home";
        const fSide = side === "away" ? "home" : "away";
        const bIdx = g.batter[side];
        const name = g.lineup[side][bIdx].name;
        const pit = g.pitchers[fSide][g.pitchers[fSide].length - 1];
        pit.pitches += 1; // the 3rd strike
        pit.pInn = pit.pInn || {};
        pit.pInn[g.inning] = (pit.pInn[g.inning] || 0) + 1;
        pit.k += 1;
        const st = g.stats[side][bIdx];
        st.ab += 1;
        st.k += 1;
        if (!g.card)
            g.card = { away: [], home: [] };
        g.card[side].push({ b: bIdx, inning: g.inning, res: "K", base: 1 });
        // close the plate appearance in the log
        if (g.openPA == null || !g.log[g.openPA] || g.log[g.openPA].result) {
            g.log.push({ type: "pa", i: g.inning, h: g.half, batter: name, seq: [], result: null });
            g.openPA = g.log.length - 1;
        }
        let enote = "";
        if (errPos) {
            const n = Number(errPos);
            g.errors[fSide] = (g.errors[fSide] || 0) + 1;
            if (!g.errLog)
                g.errLog = [];
            const who = (g.lineup[fSide] || []).find((p) => (p.pos || "").toUpperCase() === posLabel(n));
            g.errLog.push({ side: fSide, pos: n || null, name: who ? who.name : "", inning: g.inning });
            enote = n ? `E${n}` : "E";
        }
        const paIdx = g.openPA;
        g.log[paIdx].result = enote
            ? `strikeout \u2014 safe at 1st on ${enote}`
            : "strikeout \u2014 safe at 1st (dropped 3rd strike)";
        g.openPA = null;
        // leave the play open so "takes 2nd on the overthrow" folds onto this
        // line instead of spawning a separate event
        g.openPlay = paIdx;
        g.lastPlay = enote
            ? `${name} strikes out, reaches on ${enote}`
            : `${name} strikes out but reaches 1st — dropped 3rd strike`;
        // batter takes 1st; with 2 outs and 1st occupied, runners are forced up
        if (!g.bases.first) {
            g.bases.first = mkRunner(g, bIdx);
        }
        else {
            if (g.bases.second) {
                if (g.bases.third) {
                    const sc = g.bases.third;
                    if (sc && sc.b != null)
                        g.stats[side][sc.b].r += 1;
                    const row = g.linescore[g.inning - 1];
                    row[side] = (row[side] || 0) + 1;
                    pit.r += 1;
                    const list = g.card[side];
                    for (let i = list.length - 1; i >= 0; i--) {
                        if (sc && list[i].b === sc.b && list[i].base < 4) {
                            list[i].base = 4;
                            break;
                        }
                    }
                }
                g.bases.third = g.bases.second;
            }
            g.bases.second = g.bases.first;
            g.bases.first = mkRunner(g, bIdx);
        }
        g.balls = 0;
        g.strikes = 0;
        g.batter[side] = (bIdx + 1) % g.lineup[side].length;
        g.openK = null;
        g.openHit = null;
        setGame(g); // history untouched: Undo returns to the pre-K state
    };
    // Intentional walk — no pitches thrown (modern rule); batter to 1st.
    const tapIBB = () => mutate((g) => {
        g.openK = null;
        g.openHit = null;
        g.openTag = null;
        g.openTag = null;
        const bIdx = g.batter[battingSide];
        const st = g.stats[battingSide][bIdx];
        st.bb += 1;
        chargeP(g, "bb");
        cardMark(g, bIdx, "IBB", 1);
        const runs = forceAdvance(g, bIdx);
        addRuns(g, runs, "ibb");
        st.rbi += runs;
        closePA(g, runs ? "intentional walk, run forced in" : "intentional walk", `${currentBatterName()} — intentional walk${runs ? ", run forced in" : ""}`, "BB");
        nextBatter(g);
    });
    // Double play — batter is out plus one selected runner (two outs on the play).
    // Obstruction (OBR 6.01(h)) — a fielder without the ball impedes a runner,
    // who is awarded the base he would have reached. NOT an error: nothing is
    // charged to the defense, and a run that scores this way is earned.
    const obstruction = (base) => {
        const who = runnerLabel(base);
        if (base === "third") {
            mutate((g) => {
                creditRun(g, g.bases.third);
                g.bases.third = false;
                addRuns(g, 1, "obstruction");
                foldOrLog(g, `${who} awarded home (obstruction)`, `Obstruction \u2014 ${who} awarded home`, `Obstruction \u2014 ${who} awarded home`);
            });
            setBaseMenu(null);
            return;
        }
        const target = base === "first" ? "second" : "third";
        if (game.bases[target]) {
            mutate((g) => logPlay(g, `${baseLabel(target)} is occupied \u2014 award blocked`, "info"));
            setBaseMenu(null);
            return;
        }
        mutate((g) => {
            g.bases[target] = g.bases[base];
            g.bases[base] = false;
            cardAdvance(g, g.bases[target], target === "second" ? 2 : 3);
            foldOrLog(g, `${who} awarded ${baseLabel(target)} (obstruction)`, `Obstruction \u2014 ${who} awarded ${baseLabel(target)}`, `Obstruction \u2014 ${who} awarded ${baseLabel(target)}`);
        });
        setBaseMenu(null);
    };
    // Courtesy runner (catcher/pitcher, to speed the game along). The runner is
    // NOT in the batting order — he inherits the base but every stat stays with
    // the player he ran for, so the run and the scorebook diamond land on the
    // catcher's line, and the pitcher who allowed the runner still owns the run.
    const setCourtesyRunner = (base, player) => {
        mutate((g) => {
            const r = g.bases[base];
            if (!r)
                return;
            const forName = r.b != null && g.lineup[battingSide][r.b] ? g.lineup[battingSide][r.b].name : "runner";
            if (!player) {
                delete r.cr;
                logDuringPA(g, `Courtesy runner removed at ${baseLabel(base)} \u2014 ${forName} back in`, "info");
                return;
            }
            r.cr = { name: player.name, num: player.num || "" };
            logDuringPA(g, `Courtesy runner: ${player.name} runs for ${forName} at ${baseLabel(base)}`, "info");
        });
        setCrMenu(null);
        setBaseMenu(null);
    };
    // Everyone eligible to run: not the batter, not already on base.
    const crCandidates = () => {
        if (!game)
            return [];
        const onBase = ["first", "second", "third"]
            .map((b) => game.bases[b])
            .filter(Boolean)
            .map((r) => r.b);
        const batting = game.batter[battingSide];
        const lu = game.lineup[battingSide] || [];
        const out = [];
        lu.forEach((p, i) => {
            if (i === batting || onBase.includes(i))
                return;
            out.push({ i, name: p.name, num: p.num || "", last: !!(game.lastOut && game.lastOut.side === battingSide && game.lastOut.b === i) });
        });
        out.sort((a, b) => (b.last ? 1 : 0) - (a.last ? 1 : 0)); // last out first
        return out;
    };
    // Wild pitch / passed ball. One event no matter how many runners move:
    // everyone advances a base, a runner on third scores, no RBI. The pitch
    // itself is counted by the Ball/Strike tap, so nothing is added here.
    const playWildPitch = (kind) => {
        const isWP = kind === "wp";
        mutate((g) => {
            g.openK = null;
            g.openHit = null;
            g.openTag = null;
            if (isWP)
                curP(g, fieldingSide).wp = (curP(g, fieldingSide).wp || 0) + 1;
            else
                g.pb[fieldingSide] = (g.pb[fieldingSide] || 0) + 1;
            // Only the runner coming home on a passed ball is unearned (9.16(a)).
            // Runners merely advancing 1st->2nd keep their existing status: that
            // would need the whole inning reconstructed, which is the scorer's
            // judgment call, not ours.
            if (!isWP && g.bases.third)
                g.bases.third.ue = true;
            const runs = advanceAll(g, 1, null); // no batter — he stays at the plate
            addRuns(g, runs, isWP ? "wp" : "pb");
            const label = isWP ? "Wild pitch" : "Passed ball";
            logDuringPA(g, `${label} — runners advance${runs ? `, ${runs} score${runs > 1 ? "" : "s"}` : ""}`);
        });
        setMoreMenu(false);
    };
    // Catcher's interference — batter is awarded first, NO at-bat charged, and
    // the catcher is charged an error. Forced runners advance; a run forced in
    // is an RBI (OBR 9.04(a)(2)). The batter reached on a defensive miscue, so
    // any run he later scores is unearned.
    const playCatcherInt = () => {
        mutate((g) => {
            addPitch(g);
            g.openK = null;
            g.openHit = null;
            g.openTag = null;
            const bIdx = g.batter[battingSide];
            const st = g.stats[battingSide][bIdx];
            const name = currentBatterName();
            g.errors[fieldingSide] += 1; // E2
            cardMark(g, bIdx, "CI", 1);
            const runs = forceAdvance(g, bIdx);
            if (g.bases.first)
                g.bases.first.ue = true;
            addRuns(g, runs, "ci");
            st.rbi += runs;
            closePA(g, `catcher's interference${runs ? " — run forced in" : ""}`, `${name}: catcher's interference (E2) — awarded first${runs ? ", run forced in" : ""}`, "CI");
                // leave the drag/advance window open so another runner taking an extra
            // base on the same play folds onto this line instead of a new event
            if (g.bases.first || g.bases.second || g.bases.third)
                g.openPlay = lastPAIdx(g);
            nextBatter(g);
        });
        setMoreMenu(false);
    };
    // Batter's interference — batter is out, runners return to their bases.
    const playBatterInt = () => {
        mutate((g) => {
            addPitch(g);
            g.openK = null;
            g.openHit = null;
            g.openTag = null;
            const bIdx = g.batter[battingSide];
            const st = g.stats[battingSide][bIdx];
            const name = currentBatterName();
            st.ab += 1;
            chargeP(g, "outs");
            cardMark(g, bIdx, "BI", 0);
            closePA(g, "batter's interference — batter is out", `${name}: batter's interference — batter is out, runners return`, "OUT");
            const flipped = recordOut(g);
            if (!flipped)
                nextBatter(g);
            else
                advanceOrder(g);
        });
        setMoreMenu(false);
    };
    // Triple play — batter plus two runners retired on one play. All three outs
    // happen on the play, so the half ends and nobody can score. Out order:
    // on a ground ball the lead forced runner is retired first and the batter
    // last (5-4-3); on a caught liner the catch is the first out.
    const playTriplePlay = (runnerBases, fnote, kind = "ground") => {
        const caught = kind === "caught";
        mutate((g) => {
            addPitch(g);
            g.openK = null;
            g.openHit = null;
            g.openTag = null;
            const bIdx = g.batter[battingSide];
            const st = g.stats[battingSide][bIdx];
            const name = currentBatterName();
            st.ab += 1;
            const o0 = g.outs; // always 0 — the button requires a clean inning
            const order = ["third", "second", "first"].filter((b) => runnerBases.indexOf(b) >= 0);
            if (caught) {
                cardMark(g, bIdx, fnote || "TP", 0, o0 + 1); // the catch
                order.forEach((b, i) => cardOut(g, g.bases[b], o0 + 2 + i));
            }
            else {
                order.forEach((b, i) => cardOut(g, g.bases[b], o0 + 1 + i));
                cardMark(g, bIdx, fnote || "TP", 0, o0 + 1 + order.length);
            }
            chargeP(g, "outs", 3);
            const verb = caught ? "lines into a triple play" : "grounds into a triple play";
            closePA(g, `triple play${fnote ? " " + fnote : ""}`, `${name}: ${verb}${fnote ? " " + fnote : ""}`, "OUT");
            let flipped = false;
            for (let i = 0; i < 3 && !flipped; i++)
                flipped = recordOut(g);
            if (!flipped)
                nextBatter(g); // shouldn't happen, but never strand the order
            else
                advanceOrder(g);
        });
        setTpMenu(false);
        setTpSel([]);
    };
    // kind: "ground" — ball on the ground, batter forced the lead runner (6-4-3).
    //       "caught" — liner or fly caught, a runner doubled off. Nobody is
    //                  forced, so the other runners hold, and the batter is the
    //                  FIRST out (the catch) with the runner retired after.
    const playDoublePlay = (runnerBase, fnote, kind = "ground") => {
        const caught = kind === "caught";
        mutate((g) => {
            addPitch(g);
            g.openK = null;
            g.openHit = null;
            g.openTag = null;
            const bIdx = g.batter[battingSide];
            const st = g.stats[battingSide][bIdx];
            const name = currentBatterName();
            st.ab += 1;
            const outsBefore = g.outs;
            if (caught) {
                cardMark(g, bIdx, fnote || "DP", 0, outsBefore + 1); // the catch
                cardOut(g, g.bases[runnerBase], outsBefore + 2); // doubled off
            }
            else {
                // On a 6-4-3 the lead runner is retired first, then the batter.
                cardOut(g, g.bases[runnerBase], outsBefore + 1);
                cardMark(g, bIdx, fnote || "DP", 0, outsBefore + 2);
            }
            // snapshot the runners before the play resolves
            const had = {
                first: g.bases.first,
                second: g.bases.second,
                third: g.bases.third,
            };
            // two outs on the play: the batter, plus the selected runner
            chargeP(g, "outs"); // batter
            const verb = caught ? "lines into a double play" : "grounds into a double play";
            closePA(g, `double play${fnote ? " " + fnote : ""}`, `${name}: ${verb}${fnote ? " " + fnote : ""}`, "DP");
            recordOut(g); // batter out (DP offered only with < 2 outs)
            chargeP(g, "outs"); // runner
            const flipped = recordOut(g);
            if (!flipped) {
                // Rebuild the bases. The runner who was put out is gone; every OTHER
                // forced runner still advances one base (a forced runner from third scores).
                const nb = { first: false, second: false, third: false };
                let runs = 0;
                if (caught) {
                    // ball was caught — nobody was forced, survivors stay put
                    ["first", "second", "third"].forEach((b) => {
                        if (had[b] && runnerBase !== b)
                            nb[b] = had[b];
                    });
                }
                else {
                    // runner from first is always forced (the batter put the ball in play)
                    if (had.first && runnerBase !== "first") {
                        cardAdvance(g, had.first, 2);
                        nb.second = had.first;
                    }
                    // runner from second is forced only if first was occupied
                    if (had.second && runnerBase !== "second") {
                        if (had.first) {
                            cardAdvance(g, had.second, 3);
                            nb.third = had.second;
                        }
                        else {
                            nb.second = had.second; // not forced — holds at second
                        }
                    }
                    // runner from third is forced home only if first AND second were occupied
                    if (had.third && runnerBase !== "third") {
                        if (had.first && had.second) {
                            runs += 1;
                            creditRun(g, had.third); // forced in
                        }
                        else {
                            nb.third = had.third; // not forced — holds at third
                        }
                    }
                }
                g.bases = nb;
                if (runs) {
                    addRuns(g, runs, "dp");
                }
                // A runner who wasn't forced (1st and 3rd, 6-4-3) can still score at
                // his own risk. Leave the play open so scoring him folds onto the DP
                // line instead of spawning a separate event. openHit stays null, so
                // no RBI is credited — 9.04(b)(1) forbids it on a DP.
                if (g.bases.first || g.bases.second || g.bases.third)
                    g.openPlay = lastPAIdx(g);
                // prompt for the unforced runner from third, same as a groundout —
                // but NO RBI on a double play (9.04(b)(1))
                if (g.bases.third && !caught)
                    g.openTag = { b: bIdx, kind: "dp", note: fnote, log: lastPAIdx(g) };
                nextBatter(g);
            }
            else {
                advanceOrder(g);
            }
        });
        setDpMenu(false);
    };
    // Tag-up: runner from 3rd scores -> the fly out becomes a sacrifice fly.
    // Runner from third scores on a double play. Folds onto the DP line and
    // credits NO RBI — 9.04(b)(1) bars an RBI when the batter grounds into a
    // double play, even though the run counts.
    const dpScore = () => {
        mutate((g) => {
            if (!g.openTag || g.openTag.kind !== "dp" || !g.bases.third)
                return;
            const tlog = g.openTag.log;
            const r3 = g.bases.third;
            g.bases.third = false;
            creditRun(g, r3);
            addRuns(g, 1, "dp");
            g.openTag = null;
            amendPA(g, tlog, "run scores (no RBI)", "Run scores on the double play — no RBI");
        });
    };
    const groundScore = () => {
        mutate((g) => {
            if (!g.openTag || g.openTag.kind !== "ground" || !g.bases.third)
                return;
            const tlog = g.openTag.log;
            const r3 = g.bases.third;
            g.bases.third = false;
            creditRun(g, r3);
            addRuns(g, 1, "groundout");
            g.stats[battingSide][g.openTag.b].rbi += 1; // RBI groundout — at-bat stands
            g.openTag = null;
            amendPA(g, tlog, "run scores — RBI", "Run scores on the groundout — RBI");
        });
    };
    const tagUpScore = () => {
        mutate((g) => {
            if (!g.openTag || !g.bases.third)
                return;
            const r3 = g.bases.third;
            g.bases.third = false;
            creditRun(g, r3);
            addRuns(g, 1, "sacfly");
            const b = g.openTag.b;
            const st = g.stats[battingSide][b];
            st.rbi += 1;
            if (!g.openTag.conv) {
                st.ab -= 1; // sac fly: at-bat is removed
                if (g.card) {
                    const list = g.card[battingSide];
                    for (let i = list.length - 1; i >= 0; i--) {
                        if (list[i].b === b && list[i].base === 0) {
                            list[i].res = "SF";
                            break;
                        }
                    }
                }
                g.openTag.conv = true;
            }
            amendPA(g, g.openTag.log, "sac fly — run scores", "Sacrifice fly — run scores on the tag");
        });
    };
    // Tag-up with no run: 2nd->3rd or 1st->2nd on the catch.
    const tagUpAdvance = (from) => {
        mutate((g) => {
            if (!g.openTag)
                return;
            if (from === "second" && !g.bases.third && g.bases.second) {
                g.bases.third = g.bases.second;
                g.bases.second = false;
                cardAdvance(g, g.bases.third, 3);
                amendPA(g, g.openTag.log, "runner tags to 3rd", "Runner tags, 2nd to 3rd");
            }
            else if (from === "first" && !g.bases.second && g.bases.first) {
                g.bases.second = g.bases.first;
                g.bases.first = false;
                cardAdvance(g, g.bases.second, 2);
                amendPA(g, g.openTag.log, "runner tags to 2nd", "Runner tags, 1st to 2nd");
            }
        });
    };
    // Balk — every runner advances one base; no pitch is charged.
    const playBalk = () => {
        mutate((g) => {
            g.openK = null;
            g.openHit = null;
            g.openTag = null;
            g.openTag = null;
            const runs = advanceAll(g, 1, null);
            addRuns(g, runs, "balk");
            logDuringPA(g, `Balk — runners advance${runs ? ", run scores" : ""}`, "info");
        });
        setPitchMenuSide(null);
    };
    // Substitution / pinch hitter / pinch runner: a new player takes over a
    // batting-order slot. The original keeps their stats (retired to the box
    // score); the incoming player starts a fresh line in the same slot.
    const substitute = (side, slot, newName, newPos, newNum) => {
        const nm = (newName || "").trim();
        if (!nm)
            return;
        mutate((g) => {
            if (!g.subs)
                g.subs = { away: [], home: [] };
            const cur = g.lineup[side][slot];
            const st = g.stats[side][slot];
            g.subs[side].push({
                slot,
                name: cur.name,
                num: cur.num || "", // was dropped — the box score showed them numberless
                pos: cur.pos,
                ab: st.ab,
                h: st.h,
                r: st.r,
                rbi: st.rbi,
                bb: st.bb,
                k: st.k,
            });
            g.stats[side][slot] = { ab: 0, h: 0, r: 0, rbi: 0, bb: 0, k: 0 };
            const sp = ((newPos || cur.pos) || "").trim();
            g.lineup[side][slot] = { name: nm, pos: sp, num: (newNum || "").trim(), posHist: sp ? [sp] : [] };
            g.lastPlay = `Sub: ${nm} in for ${cur.name}`;
        });
        setSubMenu(false);
        setSubSlot(null);
        setSubName("");
        setSubPos("");
        setSubNum("");
    };
    // Correct a name or position in place — NOT a substitution.
    // Stats stay exactly where they are; nothing is retired.
    // Live inline lineup editing: update a single field as the user types
    // WITHOUT rewriting the play-by-play on every keystroke. The name's log
    // rewrite is deferred to blur via commitBatterName, mirroring how the
    // pitching log is edited. Number and position are pure data, safe live.
    const setBatterField = (side, slot, field, value) => setGame((g) => {
        const n = snapshot(g);
        const cur = n.lineup[side][slot];
        if (!cur)
            return n;
        if (field === "num")
            cur.num = value.replace(/[^0-9]/g, "").slice(0, 2);
        else if (field === "pos") {
            const np = value.trim();
            cur.pos = np;
            if (np) {
                const hist = Array.isArray(cur.posHist) ? cur.posHist : (cur.pos ? [cur.pos] : []);
                if (!hist.includes(np))
                    hist.push(np);
                cur.posHist = hist;
            }
        }
        else if (field === "name")
            cur.name = value; // raw while typing; committed (with log rewrite) on blur
        return n;
    });
    // On blur, propagate a finished name change through pitchers + play-by-play.
    // The original (pre-edit) name is captured in editNameRef on focus, so
    // editLineup can see the change and do its scoped rewrite.
    const editNameRef = useRef({});
    const commitBatterName = (side, slot) => {
        const cur = game.lineup[side][slot];
        if (!cur)
            return;
        const key = `${side}:${slot}`;
        const oldName = editNameRef.current[key];
        const to = (cur.name || "").trim();
        delete editNameRef.current[key];
        if (oldName == null)
            return;
        if (!to) {
            setBatterField(side, slot, "name", oldName); // don't allow a blank name
            return;
        }
        if (to === oldName)
            return;
        // put the old name back in state, then let editLineup rename through
        setGame((g) => { const n = snapshot(g); if (n.lineup[side][slot]) n.lineup[side][slot].name = oldName; return n; });
        editLineup(side, slot, to, cur.pos || "", cur.num != null ? cur.num : "");
    };
    // Names are edited freely (like the # field) and committed together when the
    // lineup editor closes, so the whole order can be typed in one pass instead
    // of the modal closing after each player.
    const nameBaseRef = useRef(null); // names as they were when the editor opened
    const captureNameBase = () => {
        if (!game || !game.lineup)
            return;
        const snap = {};
        ["away", "home"].forEach((sd) => (game.lineup[sd] || []).forEach((p, i) => { snap[`${sd}:${i}`] = p.name; }));
        nameBaseRef.current = snap;
    };
    const commitLineupNames = () => {
        const base = nameBaseRef.current;
        nameBaseRef.current = null;
        if (!base || !game || !game.lineup)
            return;
        const jobs = [];
        ["away", "home"].forEach((sd) => (game.lineup[sd] || []).forEach((p, i) => {
            const was = base[`${sd}:${i}`];
            const now = (p.name || "").trim();
            if (was != null && now && now !== was)
                jobs.push({ side: sd, slot: i, from: was, to: now });
        }));
        if (!jobs.length)
            return;
        mutate((g) => {
            jobs.forEach(({ side, slot, from, to }) => {
                const cur = g.lineup[side][slot];
                if (!cur)
                    return;
                cur.name = to;
                if (g.pitchers && g.pitchers[side])
                    g.pitchers[side].forEach((pp) => { if (pp.name === from) pp.name = to; });
                if (Array.isArray(g.log)) {
                    const myHalf = side === "away" ? "top" : "bottom";
                    g.log.forEach((e) => {
                        const eHalf = e.h === "top" ? "top" : "bottom";
                        const isChange = typeof e.t === "string" && e.t.indexOf("Pitching change") === 0;
                        const mine = isChange ? eHalf !== myHalf : eHalf === myHalf;
                        if (!mine)
                            return;
                        if (!isChange && e.batter === from)
                            e.batter = to;
                        if (e.t)
                            e.t = renameInLogText(e.t, from, to);
                        if (e.result)
                            e.result = renameInLogText(e.result, from, to);
                    });
                }
            });
            repairLogNames(g);
            g.lastPlay = jobs.length === 1
                ? `Lineup updated: ${jobs[0].to}`
                : `Lineup updated \u2014 ${jobs.length} names`;
        });
    };
    // Move a batter to a different spot in the order. Every structure that stores
    // a slot index has to move with him, or stats land on the wrong player:
    // lineup, stats, scorebook cells, runners on base, the scoring log, PA rows,
    // archived subs and the current batter pointer.
    const moveInOrder = (side, from, to) => {
        if (from === to)
            return;
        mutate((g) => {
            const lu = g.lineup[side];
            if (!lu || from < 0 || to < 0 || from >= lu.length || to >= lu.length)
                return;
            const order = lu.map((_, i) => i);
            order.splice(to, 0, order.splice(from, 1)[0]); // order[newIdx] = oldIdx
            const map = {};
            order.forEach((oldIdx, newIdx) => { map[oldIdx] = newIdx; });
            g.lineup[side] = order.map((i) => lu[i]);
            if (g.stats && g.stats[side])
                g.stats[side] = order.map((i) => g.stats[side][i]);
            const rm = (v) => (map[v] != null ? map[v] : v);
            if (g.card && g.card[side])
                g.card[side].forEach((c) => { if (c.b != null) c.b = rm(c.b); });
            if (g.subs && g.subs[side])
                g.subs[side].forEach((x) => { if (x.slot != null) x.slot = rm(x.slot); });
            if (g.batter && g.batter[side] != null)
                g.batter[side] = rm(g.batter[side]);
            const mySide = side === "away" ? "top" : "bottom";
            (g.log || []).forEach((e) => {
                if (e.type === "pa" && e.bi != null && (e.side === side || e.h === mySide))
                    e.bi = rm(e.bi);
            });
            (g.scoring || []).forEach((e) => { if (e.side === side && e.bi != null) e.bi = rm(e.bi); });
            // runners and open-play markers only belong to the batting team
            if (side === battingSide) {
                ["first", "second", "third"].forEach((b) => {
                    const r = g.bases[b];
                    if (r && r.b != null)
                        r.b = rm(r.b);
                });
                if (g.openHit && g.openHit.b != null)
                    g.openHit.b = rm(g.openHit.b);
                if (g.openK && g.openK.b != null)
                    g.openK.b = rm(g.openK.b);
                if (g.coachPitch && g.coachPitch.b != null)
                    g.coachPitch.b = rm(g.coachPitch.b);
            }
            const nm = g.lineup[side][to] ? g.lineup[side][to].name : "Batter";
            g.lastPlay = `${nm} moved to spot ${to + 1}`;
        });
    };
    const editLineup = (side, slot, newName, newPos, newNum) => {
        mutate((g) => {
            const cur = g.lineup[side][slot];
            const oldName = cur.name;
            const nm = (newName || "").trim() || cur.name;
            const np = (newPos || "").trim();
            const hist = Array.isArray(cur.posHist) ? cur.posHist.slice() : (cur.pos ? [cur.pos] : []);
            if (np && !hist.includes(np))
                hist.push(np); // record each new position played
            const nn = newNum != null ? (newNum || "").trim() : (cur.num || ""); // preserve number if not supplied
            g.lineup[side][slot] = { name: nm, pos: np, num: nn, posHist: hist };
            // Keep the pitching lines in step: any pitcher record on this side
            // that carries the player's old name is the same player — rename it.
            if (nm !== oldName && g.pitchers && g.pitchers[side]) {
                g.pitchers[side].forEach((pp) => {
                    if (pp.name === oldName)
                        pp.name = nm;
                });
            }
            // Rename through the play-by-play too, but ONLY in the half-innings
            // that belong to this player. Both teams can have a player with the
            // same default name, so an unscoped rewrite would rename the other
            // team's batter too. A batter appears in his own team's half; a
            // pitching change names the FIELDING side, i.e. the other half.
            if (nm !== oldName && Array.isArray(g.log)) {
                const fix = (txt) => renameInLogText(txt, oldName, nm);
                const myHalf = side === "away" ? "top" : "bottom";
                g.log.forEach((e) => {
                    const eHalf = e.h === "top" ? "top" : "bottom";
                    const isChange = typeof e.t === "string" && e.t.indexOf("Pitching change") === 0;
                    const mine = isChange ? eHalf !== myHalf : eHalf === myHalf;
                    if (!mine)
                        return;
                    if (!isChange && e.batter === oldName)
                        e.batter = nm;
                    if (e.t)
                        e.t = fix(e.t);
                    if (e.result)
                        e.result = fix(e.result);
                });
            }
            repairLogNames(g); // and heal any older number-placeholders via the # field
            g.lastPlay = `Lineup updated: ${nm}`;
        });
        setSubMenu(false);
        setSubSlot(null);
        setSubName("");
        setSubPos("");
        setSubNum("");
    };
    // Add a batter to the end of the order (e.g. a player who arrived late).
    // Appends a fresh slot + stat line; existing slots, runners and the
    // current batter are untouched.
    const orderOpen = (side) => !(game && game.orderLocked && game.orderLocked[side]);
    const slotRemovable = (side, slot) => {
        if (!game || !game.lineup)
            return false;
        if (game.lineup[side].length <= 2)
            return false;
        const st = game.stats[side][slot];
        if (st.ab || st.h || st.r || st.rbi || st.bb || st.k)
            return false;
        if (game.card && game.card[side].some((c) => c.b === slot))
            return false;
        if (side === battingSide) {
            if (slot === game.batter[battingSide])
                return false;
            if (["first", "second", "third"].some((b) => game.bases[b] && game.bases[b].b === slot))
                return false;
        }
        return true;
    };
    // Remove an unused order slot (only before the order turns over). Splices the
    // slot out and shifts every higher index in the batter pointer, runners,
    // scorecard and sub ledger so attribution stays correct.
    const removeBatter = (side, slot) => {
        if (!slotRemovable(side, slot))
            return;
        mutate((g) => {
            g.lineup[side].splice(slot, 1);
            g.stats[side].splice(slot, 1);
            if (g.batter[side] > slot)
                g.batter[side] -= 1;
            (g.card[side] || []).forEach((c) => {
                if (c.b > slot)
                    c.b -= 1;
            });
            (g.subs[side] || []).forEach((c) => {
                if (c.slot > slot)
                    c.slot -= 1;
            });
            const bs = g.half === "top" ? "away" : "home";
            if (side === bs) {
                ["first", "second", "third"].forEach((b) => {
                    if (g.bases[b] && g.bases[b].b > slot)
                        g.bases[b].b -= 1;
                });
                [g.openHit, g.openK, g.openTag].forEach((o) => {
                    if (o && o.b != null && o.b > slot)
                        o.b -= 1;
                });
            }
            g.lastPlay = `${teams[side].name}: spot removed`;
        });
        setSubSlot(null);
        setSubName("");
        setSubPos("");
        setSubNum("");
    };
    const addBatter = (side) => {
        if (!orderOpen(side))
            return;
        const newIdx = game.lineup[side].length;
        mutate((g) => {
            g.lineup[side].push({ name: `Batter ${g.lineup[side].length + 1}`, pos: "", num: "", posHist: [] });
            g.stats[side].push({ ab: 0, h: 0, r: 0, rbi: 0, bb: 0, k: 0 });
            g.lastPlay = `${teams[side].name}: batter added`;
        });
        setSubSlot(newIdx);
        setSubName("");
        setSubPos("");
        setSubNum("");
    };
    // Quick options for the batter at the plate (tap the at-bat card).
    const openBatterMenu = () => {
        if (!game || !game.lineup)
            return;
        const p = game.lineup[battingSide][game.batter[battingSide]];
        setBatName(p.name);
        setBatPos(p.pos || "");
        setBatNum(p.num || "");
        setBatterMenu(true);
    };
    /* --- diamond interactions: tap = menu/place, drag = move runner --- */
    const svgRef = useRef(null);
    const [drag, setDrag] = useState(null); // {from, x, y, moved, sx, sy}
    const dragRef = useRef(null); // synchronous mirror — guards against duplicate pointer events
    const baseMenuAt = useRef(0); // when the base menu opened, to swallow the trailing click
    const [menuArmed, setMenuArmed] = useState(false); // buttons live only after the opening gesture settles
    /* --- demo-replay mode (?demo in the URL): drives the real engine from a
       JSON play script for recording clean, repeatable feature footage.
       Hooks declared LAST so existing harness useState indices stay stable. --- */
    const [demoOpen, setDemoOpen] = useState(false);
    const [demoText, setDemoText] = useState("");
    const [demoPlaying, setDemoPlaying] = useState(false);
    const [demoSpeed, setDemoSpeed] = useState(1.6); // multiplier on every delay
    const [lineupCardSide, setLineupCardSide] = useState(null); // which team's lineup card to render
    const [sitOpen, setSitOpen] = useState(false); // situational stats modal
    const [sitSide, setSitSide] = useState("away"); // which team
    const [sitBi, setSitBi] = useState(null); // null = team total, else lineup slot
    /* --- replay: step a finished game back pitch by pitch --- */
    const [replay, setReplay] = useState(null); // {steps, teams, title} or null
    const [replayIdx, setReplayIdx] = useState(0);
    const [replayPlaying, setReplayPlaying] = useState(false);
    const [replaySpeed, setReplaySpeed] = useState(1);
    const [rpBgOk, setRpBgOk] = useState(false); // painted background exists?
    const [hrMenu, setHrMenu] = useState(false); // HR: over the fence or inside the park
    const [runCap, setRunCap] = useState(() => { const v = saved0 && saved0.runCap; return v == null ? 0 : v; }); // 0 = no limit
    const [capLastOpen, setCapLastOpen] = useState(() => (saved0 && saved0.capLastOpen != null) ? !!saved0.capLastOpen : true);
    // "off" | "second" (one runner) | "both" (1st and 2nd — BNS Provincials 1.13)
    const [extraRunner, setExtraRunner] = useState(() => {
        const v = saved0 && saved0.extraRunner;
        if (v === true)
            return "second"; // older saves stored a boolean
        return v || "off";
    });
    const [baseMode, setBaseMode] = useState(null); // base menu: null | "adv" | "out"
    const [gameType, setGameType] = useState(() => (saved0 && saved0.gameType) || "season"); // season | playoff | tournament | exhibition
    const [eventName, setEventName] = useState(() => (saved0 && saved0.eventName) || ""); // e.g. "Bridgewater Invitational"
    const [gameTime, setGameTime] = useState(() => (saved0 && saved0.gameTime) || "");
    const [fieldName, setFieldName] = useState(() => (saved0 && saved0.fieldName) || "");
    const [seasonType, setSeasonType] = useState("all"); // season-stats filter
    const [seasonEvent, setSeasonEvent] = useState("all"); // specific tournament/playoff
    const [seasonYear, setSeasonYear] = useState("all"); // baseball seasons sit inside one calendar year
    const [popMenu, setPopMenu] = useState(false); // pop-up: fair or foul territory
    const [tourneyOpen, setTourneyOpen] = useState(false); // tournament pitcher availability board
    const [resultForm, setResultForm] = useState(null); // manual result entry (games you didn't score)
    const [editDate, setEditDate] = useState(null); // {id, date} while correcting a saved game's date
    const [schedule, setSchedule] = useState(() => loadSchedule()); // tournament fixtures
    const [schedOpen, setSchedOpen] = useState(false);
    const [schedMode, setSchedMode] = useState("tournament"); // which kind of schedule is open
    const [schedRename, setSchedRename] = useState(false);
    const [showPlayed, setShowPlayed] = useState(false); // scored fixtures hidden by default
    const [setPane, setSetPane] = useState(null); // which settings panel is open
    const [clockTick, setClockTick] = useState(Date.now()); // re-renders the game clock
    // The IndexedDB autosave is authoritative: if localStorage stopped being
    // written (full), it holds innings the local copy never got.
    useEffect(() => {
        if (DG_SAFE)
            return;
        let gone = false;
        idbGetSave().then((row) => {
            if (gone || !row || !row.payload || !row.payload.game)
                return;
            const localG = saved0 && saved0.game;
            const idbG = row.payload.game;
            const depth = (g) => (g && Array.isArray(g.log) ? g.log.length : 0);
            if (localG && depth(localG) >= depth(idbG))
                return; // the copy we already loaded is at least as far along
            const ok = !localG || confirm(`A further-along save of this game was found (${depth(idbG)} events vs ${depth(localG)}).\n\nLoad it?`);
            if (!ok)
                return;
            const p = row.payload;
            setTeams(snapshot(p.teams));
            setGame(snapshot(p.game));
            if (p.pitchLimit != null)
                setPitchLimit(p.pitchLimit);
            if (p.division != null)
                setDivision(p.division);
            setPhase(p.phase || "score");
        });
        return () => { gone = true; };
    }, []);
    const [fixScore, setFixScore] = useState(null); // {id, a, h} while correcting a final score
    const [archiveView, setArchiveView] = useState(null); // a restored game being read
    const [retag, setRetag] = useState(null); // {id, ev, type, stage, gnum} while retagging
    const [rowMenu, setRowMenu] = useState(null); // which saved game has its actions open
    const [teams2, setTeams2] = useState(() => loadTeamsLS()); // PHASE 1: club records
    const [teamLinks, setTeamLinks] = useState(() => loadLinksLS());
    const [teamPage, setTeamPage] = useState(null); // club id whose page is open
    const [teamTab, setTeamTab] = useState("schedule");
    // The game sheet opened from a club's schedule. id === null is a new game.
    const [fxSheet, setFxSheet] = useState(null);
    const [fxDrag, setFxDrag] = useState(null); // {from, cur, y0} while dragging a batter
    // This install's hub. Every publish carries it, and the hub page filters by
    // it, so another city's scorer never sees these games on their own hub.
    const [hubId, setHubId] = useState(readHubId);
    const hubLink = (ev) => `${location.origin}/hub.html?h=${encodeURIComponent(hubId)}`
        + (ev ? `&event=${encodeURIComponent(ev)}` : "");
    // A club's season page is filtered by the club, not by an event tag —
    // league games never carried one, so the event link showed an empty page.
    const teamLink = (name) => `${location.origin}/hub.html?h=${encodeURIComponent(hubId)}`
        + `&team=${encodeURIComponent((name || "").trim())}`;
    const rosterToText = (lineup) => (lineup || [])
        .map((p) => `${String(p.num || "").trim()} ${String(p.name || "").trim()}`.trim())
        .filter(Boolean).join("\n");
    const textToRoster = (txt) => String(txt || "").split("\n")
        .map((ln) => ln.trim()).filter(Boolean)
        .map((ln) => { const m = ln.match(/^(\d+)\s+(.*)$/);
            return m ? { num: m[1], name: m[2].trim(), pos: "" } : { num: "", name: ln, pos: "" }; })
        .filter((p) => p.name);
    const openFxSheet = (club, row) => {
        const kk = lcName(club.name);
        const opp = row ? (lcName(row.home) === kk ? row.away : row.home) : "";
        const cr = opp ? teamCrest(opp, true) : { color: "", logo: "" };
        const saved = opp ? rosters.find((r) => lc(r.name) === lc(opp)) : null;
        setFxSheet({
            clubId: club.id,
            id: row ? row.id : null,
            opp: opp || "",
            date: (row && row.date) || gameDate,
            time: (row && row.time) || "",
            atHome: row ? lcName(row.home) === kk : true,
            field: (row && row.field) || "",
            type: (row && row.kind === "tournament") ? "tournament" : ((row && row.gtype) || "season"),
            event: (row && row.event) || "",
            logo: cr.logo || "", color: cr.color || "",
            lineup: saved && (saved.lineup || []).length
                ? saved.lineup.map((pl) => ({ num: pl.num || "", name: pl.name || "", pos: pl.pos || "" }))
                : [{ num: "", name: "", pos: "" }],
            rosterKnown: saved ? (saved.lineup || []).length : 0,
            finalMode: "none", aRuns: "", hRuns: "",
        });
    };
    const onSheetLogoPick = (e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = "";
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            const img = new Image();
            img.onload = () => {
                const max = 96;
                const scale = Math.min(max / img.width, max / img.height, 1);
                const w = Math.max(1, Math.round(img.width * scale));
                const h = Math.max(1, Math.round(img.height * scale));
                const cv = document.createElement("canvas");
                cv.width = w; cv.height = h;
                cv.getContext("2d").drawImage(img, 0, 0, w, h);
                try { setFxSheet((f) => (f ? Object.assign({}, f, { logo: cv.toDataURL("image/png") }) : f)); } catch (_a) { }
            };
            img.src = reader.result;
        };
        reader.readAsDataURL(file);
    };
    const saveFxSheet = (andScore) => {
        const f = fxSheet;
        if (!f) return null;
        const club = teams2.find((x) => x.id === f.clubId);
        if (!club) { setFxSheet(null); return null; }
        const opp = (f.opp || "").trim() || "TBD";
        // the opponent's crest and roster live under their name, so every game
        // against them picks them up without typing it again
        const lineup = (f.lineup || []).filter((pl) => (pl.name || "").trim())
            .map((pl) => ({ num: String(pl.num || "").trim(), name: pl.name.trim(), pos: pl.pos || "" }));
        if (f.logo || f.color || lineup.length) {
            const prev = rosters.find((r) => lc(r.name) === lc(opp));
            const entry = { name: opp, color: f.color || (prev && prev.color) || "",
                logo: f.logo || (prev && prev.logo) || "",
                lineup: lineup.length ? lineup : ((prev && prev.lineup) || []) };
            const nextR = [entry, ...rosters.filter((r) => lc(r.name) !== lc(opp))].slice(0, 60);
            setRosters(nextR);
            persistRosters(nextR);
        }
        const row = {
            id: f.id || (Date.now() + Math.floor(Math.random() * 999)),
            code: (f.id && (schedule.find((r) => r.id === f.id) || {}).code)
                || ("S" + Math.random().toString(36).slice(2, 7).toUpperCase()),
            away: f.atHome ? opp : club.name,
            home: f.atHome ? club.name : opp,
            date: f.date || "", time: f.time || "", field: (f.field || "").trim(),
            stage: "", gnum: (f.id && (schedule.find((r) => r.id === f.id) || {}).gnum) || "",
            event: (f.event || "").trim(), played: false,
            kind: f.type === "tournament" ? "tournament" : "season",
            gtype: f.type,
        };
        const next = f.id ? schedule.map((r) => (r.id === f.id ? Object.assign({}, r, row) : r))
            : schedule.concat([row]);
        saveSchedule(next);
        // a game you didn't score: keep the final for the record and the standings
        if (!andScore && f.finalMode === "score" && (f.aRuns !== "" || f.hRuns !== "")) {
            saveManualResult({
                awayName: row.away, homeName: row.home,
                awayRuns: Number(f.aRuns) || 0, homeRuns: Number(f.hRuns) || 0,
                date: row.date, time: row.time, field: row.field,
                gameType: row.kind, eventName: row.event, pitchers: [],
            });
            saveSchedule(next);
        }
        setFxSheet(null);
        return row;
    };
    // The add/edit-a-club screen. id === null means a club that doesn't exist yet.
    const [teamForm, setTeamForm] = useState(null);
    const blankTeamForm = (t) => ({
        id: t ? t.id : null,
        name: t ? t.name : "",
        color: (t && t.color) || "#1B57A0",
        color2: (t && t.color2) || "",
        logo: (t && t.logo) || "",
        season: (t && (t.seasons[t.seasons.length - 1] || {}).label) || `${new Date().getFullYear()} Season`,
        roster: t && t.roster.length ? t.roster.map((p) => ({ num: p.num || "", name: p.name || "", pos: p.pos || "" }))
            : [{ num: "", name: "", pos: "" }],
    });
    const onFormLogoPick = (e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = "";
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            const img = new Image();
            img.onload = () => {
                const max = 96;
                const scale = Math.min(max / img.width, max / img.height, 1);
                const w = Math.max(1, Math.round(img.width * scale));
                const h = Math.max(1, Math.round(img.height * scale));
                const cv = document.createElement("canvas");
                cv.width = w; cv.height = h;
                cv.getContext("2d").drawImage(img, 0, 0, w, h);
                try { setTeamForm((f) => (f ? Object.assign({}, f, { logo: cv.toDataURL("image/png") }) : f)); } catch (_a) { }
            };
            img.src = reader.result;
        };
        reader.readAsDataURL(file);
    };
    const saveTeamForm = () => {
        const f = teamForm;
        if (!f) return;
        const nm2 = (f.name || "").trim();
        if (!nm2) { alert("The club needs a name."); return; }
        const roster = (f.roster || [])
            .filter((p) => (p.name || "").trim())
            .map((p) => ({ num: String(p.num || "").trim(), name: p.name.trim(), pos: p.pos || "" }));
        const label = (f.season || "").trim() || `${new Date().getFullYear()} Season`;
        let openId = f.id;
        let next;
        if (f.id) {
            next = teams2.map((x) => {
                if (x.id !== f.id) return x;
                const seasons = x.seasons.length
                    ? x.seasons.map((sn, i) => (i === x.seasons.length - 1 ? Object.assign({}, sn, { label }) : sn))
                    : [{ id: "s" + Date.now(), label }];
                return Object.assign({}, x, { name: nm2, color: f.color || "", color2: f.color2 || "", logo: f.logo || "", roster, seasons });
            });
        } else {
            const t = freshTeam(nm2);
            t.color = f.color || "";
            t.color2 = f.color2 || "";
            t.logo = f.logo || "";
            t.roster = roster;
            t.seasons = [{ id: "s" + Date.now(), label }];
            t.isMine = true;
            openId = t.id;
            next = teams2.concat([t]);
        }
        setTeams2(next);
        persistTeams(next);
        setTeamForm(null);
        setTeamPage(openId);
        setTeamTab("schedule");
    };
    // One place to change a club, so every writer persists the same way.
    const patchTeam = (id, patch) => {
        const next = teams2.map((x) => (x.id === id ? Object.assign({}, x, patch) : x));
        setTeams2(next);
        persistTeams(next);
    };
    const onTeamLogoPick = (id, e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = "";
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            const img = new Image();
            img.onload = () => {
                const max = 96;                       // same cap as the scoring crests
                const scale = Math.min(max / img.width, max / img.height, 1);
                const w = Math.max(1, Math.round(img.width * scale));
                const h = Math.max(1, Math.round(img.height * scale));
                const cv = document.createElement("canvas");
                cv.width = w; cv.height = h;
                const ctx = cv.getContext("2d");
                ctx.drawImage(img, 0, 0, w, h);
                try { patchTeam(id, { logo: cv.toDataURL("image/png") }); } catch (_a) { }
            };
            img.src = reader.result;
        };
        reader.readAsDataURL(file);
    };
    // v264: the team-first home is the default. Only an explicit "0" — set by
    // tapping "Open game setup" — opens game setup by default.
    const [homeMode, setHomeMode] = useState(() => { try {
        return localStorage.getItem("dugoutiq-home-v1") !== "0";
    }
    catch (_a) {
        return true;
    } });
    // Build/refresh the team model from what already exists. Additive only, and
    // it runs after the games have loaded so it sees the full picture.
    useEffect(() => {
        if (!games.length && !rosters.length && !schedule.length)
            return;
        const built = inferTeams(games, rosters, schedule, teams2);
        const linked = linkGames(games, built, teamLinks);
        if (built.length !== teams2.length) {
            setTeams2(built);
            persistTeams(built);
        }
        if (Object.keys(linked).length !== Object.keys(teamLinks).length) {
            setTeamLinks(linked);
            persistLinks(linked);
        }
    }, [games, rosters, schedule]);
    const [bulkAdd, setBulkAdd] = useState(null); // weekly run of fixtures for a season
    const [delayMenu, setDelayMenu] = useState(false); // why is play stopped?
    useEffect(() => {
        const t = setInterval(() => setClockTick(Date.now()), 15000);
        return () => clearInterval(t);
    }, []);
    const [hubList, setHubList] = useState(null); // {loading, games} while managing hub listings
    const [pools, setPools] = useState(() => loadPools()); // { "team name": "A" }
    const [stage, setStage] = useState(""); // round robin / semi / championship
    // No-walk / coach pitch is a 12U Girls rule, but an exhibition can pit a
    // coach-pitch team against one that walks, so it's tracked per side.
    const [noWalk, setNoWalk] = useState(() => {
        const sv = saved0 && saved0.noWalk;
        if (sv)
            return { away: !!sv.away, home: !!sv.home };
        const on = (saved0 && saved0.division) === "12U Girls";
        return { away: on, home: on };
    });
    const [gameNum, setGameNum] = useState(""); // "Game 5" on the tournament sheet
    // Mercy rule as run/inning pairs, e.g. "12@4,10@5" — BNS Provincials 1.10.
    // Blank = no mercy rule.
    const [mercy, setMercy] = useState(() => (saved0 && saved0.mercy) || "");
    const [evLogo, setEvLogo] = useState(() => { try {
        return localStorage.getItem("dugoutiq-evlogo-v1") || "";
    }
    catch (_e) {
        return "";
    } });
    const [evTitle, setEvTitle] = useState(() => { try {
        return localStorage.getItem("dugoutiq-evtitle-v1") || "";
    }
    catch (_e) {
        return "";
    } });
    const saveEvBrand = (logo, title) => {
        try {
            if (logo != null) {
                setEvLogo(logo);
                localStorage.setItem("dugoutiq-evlogo-v1", logo);
            }
            if (title != null) {
                setEvTitle(title);
                localStorage.setItem("dugoutiq-evtitle-v1", title);
            }
        }
        catch (_e) { }
    };
    // same resize path as team crests, so the index stays small
    const onEventLogoPick = (e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = "";
        if (!file)
            return;
        const reader = new FileReader();
        reader.onload = () => {
            const img = new Image();
            img.onload = () => {
                const max = 128;
                const scale = Math.min(max / img.width, max / img.height, 1);
                const w = Math.max(1, Math.round(img.width * scale));
                const h = Math.max(1, Math.round(img.height * scale));
                const cv = document.createElement("canvas");
                cv.width = w;
                cv.height = h;
                cv.getContext("2d").drawImage(img, 0, 0, w, h);
                try {
                    saveEvBrand(cv.toDataURL("image/png"), null);
                }
                catch (_a) { }
            };
            img.src = reader.result;
        };
        reader.readAsDataURL(file);
    };
    const [schedEvent, setSchedEvent] = useState(() => {
        const l = loadSchedule();
        return (l.length && l[0].event) || "";
    });
    const [errKind, setErrKind] = useState(null); // {title, onPick} — fielding or throwing
    const replayTimer = useRef(null);
    const demoTimer = useRef(null);
    const demoMode = (() => { try { return /[?&]demo\b/.test(window.location.search); } catch (_a) { return false; } })();
    const openBaseMenu = (b) => {
        baseMenuAt.current = (typeof performance !== "undefined" ? performance.now() : Date.now());
        setMenuArmed(false);
        setBaseMode(null);
        setBaseMenu(b);
        // Arm the buttons only after the browser's synthesized click (fired
        // ~300ms after a touch tap) has passed, so that phantom click can't
        // land on a button like "Caught stealing 2nd".
        setTimeout(() => setMenuArmed(true), 400);
    };
    const closeBaseMenu = () => { setBaseMenu(null); setBaseMode(null); setMenuArmed(false); };
    const closeBaseMenuBackdrop = () => {
        // A tap on the diamond fires pointerup (which opens the menu) and then a
        // synthesized click that lands on the freshly-rendered backdrop. Ignore
        // dismiss clicks that arrive right after opening.
        const since = (typeof performance !== "undefined" ? performance.now() : Date.now()) - baseMenuAt.current;
        if (since > 350)
            closeBaseMenu();
    };
    const setDragBoth = (v) => {
        dragRef.current = v;
        setDrag(v);
    };
    const svgPoint = (e) => {
        const svg = svgRef.current;
        if (!svg)
            return { x: 0, y: 0 };
        const m = svg.getScreenCTM();
        if (!m)
            return { x: 0, y: 0 };
        const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
        return { x: p.x, y: p.y };
    };
    const baseLabel = (b) => b === "first" ? "1st" : b === "second" ? "2nd" : b === "third" ? "3rd" : "home";
    // display name for the runner on a base ("Runner" if manually placed)
    const runnerLabel = (base) => {
        const r = game.bases[base];
        if (!r)
            return "";
        if (r.cr)
            return `${r.cr.name} (CR)`;
        return r.b != null ? game.lineup[battingSide][r.b].name : "Runner";
    };
    const moveRunner = (from, to) => {
        const who = runnerLabel(from);
        if (to === "home") {
            mutate((g) => {
                creditRun(g, g.bases[from]);
                g.bases[from] = false;
                addRuns(g, 1, "advance");
                if (g.openHit != null) {
                    g.stats[battingSide][g.openHit.b].rbi += 1;
                    const batterName = g.lineup[battingSide][g.openHit.b].name;
                    amendOpenHit(g, `${who} scores`, `${who} scores on the play — RBI ${batterName}`);
                }
                else if (g.openRbi != null && g.openPlay != null && g.log[g.openPlay]) {
                    // 9.04(a)(3): a run scoring on an infield out, fielder's choice
                    // or sacrifice IS an RBI. Double plays and errors set no marker,
                    // so they correctly fall through to the no-RBI branch below.
                    g.stats[battingSide][g.openRbi].rbi += 1;
                    const rbiName = g.lineup[battingSide][g.openRbi].name;
                    amendPA(g, g.openPlay, `${who} scores \u2014 RBI ${rbiName}`, `${who} scores on the play \u2014 RBI ${rbiName}`);
                }
                else if (g.openPlay != null && g.log[g.openPlay]) {
                    // double play, error, interference — run counts, no RBI
                    amendPA(g, g.openPlay, `${who} scores`, `${who} scores on the play`);
                }
                else {
                    foldOrLog(g, `${who} scores`, `${who} scores from ${baseLabel(from)}`, `${who} scores from ${baseLabel(from)} (no RBI)`);
                }
            });
            return;
        }
        if (game.bases[to]) {
            mutate((g) => logPlay(g, `${baseLabel(to)} is occupied — move blocked`, "info"));
            return;
        }
        mutate((g) => {
            g.bases[to] = g.bases[from];
            g.bases[from] = false;
            cardAdvance(g, g.bases[to], to === "second" ? 2 : to === "third" ? 3 : 1);
            if (g.openHit != null) {
                amendOpenHit(g, `${who} to ${baseLabel(to)}`, `${who} takes ${baseLabel(to)} on the play`);
                g.openHit = null; // the play's advance is credited; further drags are manual moves
            }
            else if (g.openPlay != null && g.log[g.openPlay]) {
                // fold the advance onto the last play's line instead of a new event
                amendPA(g, g.openPlay, `${who} takes ${baseLabel(to)}`, `${who} takes ${baseLabel(to)} on the play`);
            }
            else {
                foldOrLog(g, `${who} to ${baseLabel(to)}`, `${who} takes ${baseLabel(to)} on the play`, `${who}: ${baseLabel(from)} → ${baseLabel(to)}`);
            }
        });
    };
    // Nearest base to an SVG point, or null if the point isn't near any bag.
    // Geometry-based hit-testing — robust on all touch devices, unlike
    // elementFromPoint (which misbehaves while a pointer is captured).
    const BASE_XY = { first:{x:554,y:259}, second:{x:400,y:158}, third:{x:246,y:259}, home:{x:400,y:364} };
    const nearestBase = (pt) => {
        let best = null, bd = 1e9;
        Object.keys(BASE_XY).forEach((b) => {
            const dx = pt.x - BASE_XY[b].x, dy = pt.y - BASE_XY[b].y;
            const d = dx * dx + dy * dy;
            if (d < bd) { bd = d; best = b; }
        });
        return bd <= 56 * 56 ? best : null; // within ~56 SVG units of a bag
    };
    const basePointerDown = (e) => {
        if (game.over)
            return;
        const p = svgPoint(e);
        const base = e.target.closest?.("[data-base]")?.getAttribute("data-base") || nearestBase(p);
        if (!base || base === "home") {
            dragRef.current = null; // clear any stale gesture
            return; // pressed empty infield or home plate — ignore
        }
        e.preventDefault();
        e.stopPropagation();
        // Record the press FIRST, so a tap always resolves even if pointer
        // capture fails. Some Android tablet browsers throw on setPointerCapture;
        // that must not abort the tap-to-menu path.
        setDragBoth({
            from: base,
            occupied: !!game.bases[base],
            x: p.x,
            y: p.y,
            sx: e.clientX,
            sy: e.clientY,
            pid: e.pointerId,
            t0: (typeof performance !== "undefined" ? performance.now() : Date.now()),
            touch: e.pointerType === "touch" || e.pointerType === "pen",
            moved: false,
        });
        try {
            e.currentTarget.setPointerCapture(e.pointerId);
        }
        catch (_a) { /* capture is optional; dragging still works via move/up */ }
    };
    const basePointerMove = (e) => {
        const d = dragRef.current;
        if (!d)
            return;
        e.preventDefault();
        e.stopPropagation();
        const p = svgPoint(e);
        // Touch needs a much larger slop than a mouse — fingers wobble on a
        // "tap." Only count it as a drag past a generous distance; a quick tap
        // is never a drag regardless of drift.
        const dist = Math.hypot(e.clientX - d.sx, e.clientY - d.sy);
        const slop = d.touch ? 22 : 8;
        const moved = d.moved || dist > slop;
        setDragBoth(Object.assign(Object.assign({}, d), { x: p.x, y: p.y, moved }));
    };
    const basePointerUp = (e) => {
        const d = dragRef.current;
        if (!d)
            return; // already resolved — duplicate event
        e.preventDefault();
        e.stopPropagation();
        try {
            e.currentTarget.releasePointerCapture(e.pointerId);
        }
        catch (_a) { }
        setDragBoth(null);
        // A quick press is always a tap, even if the finger drifted past the
        // slop — this is what keeps a tablet tap from being read as a drag.
        const dt = (typeof performance !== "undefined" ? performance.now() : Date.now()) - (d.t0 || 0);
        const quick = dt < 250 && !nearestBase(svgPoint(e));
        if (!d.moved || quick) {
            // plain tap → menu (occupied) or place a runner (empty)
            if (d.occupied)
                openBaseMenu(d.from);
            else
                mutate((g) => {
                    g.bases[d.from] = { b: null, rp: curPIdx(g, fieldingSide) };
                    logPlay(g, `Runner placed on ${baseLabel(d.from)}`);
                });
            return;
        }
        if (!d.occupied)
            return; // dragged from an empty base — nothing to move
        const to = nearestBase(svgPoint(e));
        if (!to || to === d.from)
            return; // released away from a base, or back on itself — cancel, no move
        moveRunner(d.from, to);
    };
    // A single runner scores with no RBI. `cause` is "wp" | "pb" | null; when
    // given, the wild pitch or passed ball is charged as well.
    const runnerScores = (base, cause) => {
        const who = runnerLabel(base);
        mutate((g) => {
            if (cause === "wp")
                curP(g, fieldingSide).wp = (curP(g, fieldingSide).wp || 0) + 1;
            else if (cause === "pb")
                g.pb[fieldingSide] = (g.pb[fieldingSide] || 0) + 1;
            // A run that scores on a passed ball is UNEARNED — 9.16(a) lists
            // wild pitches as earned but reconstructs the inning without passed
            // balls. The WP is the pitcher's miss; the PB is his catcher's.
            if (cause === "pb" && g.bases[base])
                g.bases[base].ue = true;
            creditRun(g, g.bases[base]);
            g.bases[base] = false;
            addRuns(g, 1, cause === "wp" ? "wp" : cause === "pb" ? "pb" : "advance");
            const tag = cause === "wp" ? "wild pitch" : cause === "pb" ? "passed ball" : "no RBI";
            foldOrLog(g, `${who} scores${cause ? ` (${tag})` : ""}`,
                `${who} scores from ${baseLabel(base)}`,
                `${who} scores from ${baseLabel(base)} (${tag}${cause ? " — no RBI" : ""})`);
        });
        setBaseMenu(null);
    };
    // One runner moves up on a wild pitch / passed ball. From third this is a
    // run. Charges one WP or PB — if several runners moved on the same pitch,
    // use More > Wild pitch instead so it's only charged once.
    const runnerAdvanceOn = (base, cause) => {
        if (base === "third") {
            runnerScores(base, cause);
            return;
        }
        const who = runnerLabel(base);
        const target = base === "first" ? "second" : "third";
        if (game.bases[target]) {
            mutate((g) => logPlay(g, `${baseLabel(target)} is occupied \u2014 move blocked`, "info"));
            setBaseMenu(null);
            return;
        }
        mutate((g) => {
            const label = cause === "wp" ? "wild pitch" : "passed ball";
            const pitchIdx = (g.openPA != null && g.log[g.openPA]) ? (g.log[g.openPA].seq || []).length : -1;
            // One wild pitch can move several runners, or one runner two bases.
            // Charge the pitcher ONCE per pitch and keep it on a single line —
            // each call used to charge a fresh WP and write another event.
            const same = !!(g.wpMark && g.wpMark.cause === cause && g.wpMark.pa === g.openPA && g.wpMark.pitch === pitchIdx);
            if (!same) {
                if (cause === "wp")
                    curP(g, fieldingSide).wp = (curP(g, fieldingSide).wp || 0) + 1;
                else
                    g.pb[fieldingSide] = (g.pb[fieldingSide] || 0) + 1;
                g.wpMark = { cause, pa: g.openPA, pitch: pitchIdx, idx: null };
            }
            g.bases[target] = g.bases[base];
            g.bases[base] = false;
            cardAdvance(g, g.bases[target], target === "second" ? 2 : 3);
            const moved = `${who} to ${baseLabel(target)}`;
            const row = g.openPA != null ? g.log[g.openPA] : null;
            const prior = same && g.wpMark && g.wpMark.idx != null && row && row.mid ? row.mid[g.wpMark.idx] : null;
            if (prior) {
                if (typeof prior === "string")
                    row.mid[g.wpMark.idx] = `${prior}, ${moved}`;
                else
                    prior.t = `${prior.t}, ${moved}`;
                g.lastPlay = typeof row.mid[g.wpMark.idx] === "string" ? row.mid[g.wpMark.idx] : row.mid[g.wpMark.idx].t;
            }
            else {
                logDuringPA(g, `${label} \u2014 ${moved}`);
                if (g.wpMark && row && row.mid && row.mid.length)
                    g.wpMark.idx = row.mid.length - 1;
            }
        });
        setBaseMenu(null);
    };
    // Runner takes home as part of the just-recorded hit — batter gets the RBI
    const runnerScoresOnPlay = (base) => {
        const who = runnerLabel(base);
        mutate((g) => {
            creditRun(g, g.bases[base]);
            g.bases[base] = false;
            addRuns(g, 1, "hit");
            if (g.openHit != null) {
                g.stats[battingSide][g.openHit.b].rbi += 1;
                const batterName = g.lineup[battingSide][g.openHit.b].name;
                amendOpenHit(g, `${who} scores`, `${who} scores on the play — RBI ${batterName}`);
            }
            else {
                logDuringPA(g, `${who} scores from ${baseLabel(base)}`);
            }
        });
        setBaseMenu(null);
    };
    // Stolen base: advance one base (3rd steals home and scores, no RBI)
    const stealBase = (base, di) => {
        const who = runnerLabel(base);
        if (base === "third") {
            mutate((g) => {
                creditRun(g, g.bases.third);
                g.bases.third = false;
                addRuns(g, 1, "steal");
                logDuringPA(g, di ? `${who} scores \u2014 defensive indifference` : `${who} steals home!`);
            });
            setBaseMenu(null);
            return;
        }
        const target = base === "first" ? "second" : "third";
        if (game.bases[target]) {
            mutate((g) => logDuringPA(g, `${baseLabel(target)} is occupied — steal blocked`, "info"));
            setBaseMenu(null);
            return;
        }
        mutate((g) => {
            g.bases[target] = g.bases[base];
            g.bases[base] = false;
            cardAdvance(g, g.bases[target], target === "second" ? 2 : 3);
            logDuringPA(g, di ? `${who} to ${baseLabel(target)} \u2014 defensive indifference` : `${who} steals ${baseLabel(target)}`);
        });
        setBaseMenu(null);
    };
    // Runner hit by a fair batted ball (OBR 5.09(b)(7)). The runner who was hit
    // is out, the ball is dead, and the batter is credited a single, reaching
    // first. Other runners hold unless forced by the batter's award to first.
    const playRunnerHit = (base) => {
        const who = runnerLabel(base);
        mutate((g) => {
            addPitch(g);
            g.openK = null;
            g.openHit = null;
            g.openTag = null;
            const bIdx = g.batter[battingSide];
            const st = g.stats[battingSide][bIdx];
            const name = currentBatterName();
            // the runner who was hit is out
            cardOut(g, g.bases[base], g.outs + 1);
            g.bases[base] = false;
            chargeP(g, "outs");
            const flipped = recordOut(g);
            // batter is credited a single and reaches first
            st.ab += 1;
            st.h += 1;
            g.hits[battingSide] += 1;
            chargeP(g, "h");
            cardMark(g, bIdx, "1B", 1);
            // batter awarded first; only runners forced by that award move up
            const runs = forceAdvance(g, bIdx);
            addRuns(g, runs, "1B");
            st.rbi += runs;
            closePA(g, `${who} hit by batted ball — out; ${name} single`, `${who} hit by the batted ball — out. ${name} credited a single`, "1B");
            if (!flipped)
                nextBatter(g);
            else
                advanceOrder(g);
            if (g.bases.first || g.bases.second || g.bases.third)
                g.openPlay = lastPAIdx(g);
        });
        setRhbMenu(false);
    };
    const runnerOut = (base, why) => {
        const who = runnerLabel(base);
        const txt = why ? `${who} ${why}` : `${who} out at ${baseLabel(base)}`;
        mutate((g) => {
            cardOut(g, g.bases[base], g.outs + 1);
            g.bases[base] = false;
            chargeP(g, "outs");
            // An out on the bases belongs to whatever play is still open — a
            // runner who reached on an error and is then thrown out advancing
            // is one play, not two. openHit only exists on RBI-eligible plays,
            // so checking it alone missed errors and dropped third strikes.
            if (g.openHit != null)
                amendOpenHit(g, txt, `${txt} on the play`);
            else
                foldOrLog(g, txt, `${txt} on the play`, txt);
            recordOut(g);
        });
        setBaseMenu(null);
    };
    const caughtStealing = (base, note) => {
        const who = runnerLabel(base);
        const targetTxt = base === "third" ? "home" : baseLabel(base === "first" ? "second" : "third");
        mutate((g) => {
            cardOut(g, g.bases[base], g.outs + 1);
            g.bases[base] = false;
            chargeP(g, "outs");
            logDuringPA(g, `${who} caught stealing ${targetTxt} (CS${note ? " " + note : ""})`);
            recordOut(g);
        });
        setBaseMenu(null);
    };
    const pickedOff = (base, note) => {
        const who = runnerLabel(base);
        mutate((g) => {
            cardOut(g, g.bases[base], g.outs + 1);
            g.bases[base] = false;
            chargeP(g, "outs");
            logDuringPA(g, `${who} picked off ${baseLabel(base)} (PO${note ? " " + note : ""})`);
            recordOut(g);
        });
        setBaseMenu(null);
    };
    // Overthrow / errant pickoff: the runner advances a base and the fielding
    // team is charged an error (shows in the E column).
    const advanceOnError = (base, pos, ek) => {
        const who = runnerLabel(base);
        if (base === "third") {
            mutate((g) => {
                if (g.bases.third)
                    g.bases.third.ue = true; // scored because of the error
                creditRun(g, g.bases.third);
                g.bases.third = false;
                addRuns(g, 1, "error");
                const enote = logError(g, pos, ek);
                foldOrLog(g, `${who} scores (${enote})`, `${who} scores from 3rd on the error`, `Throwing error \u2014 ${who} scores from 3rd (${enote})`);
            });
            setBaseMenu(null);
            return;
        }
        const target = base === "first" ? "second" : "third";
        if (game.bases[target]) {
            mutate((g) => logPlay(g, `${baseLabel(target)} is occupied \u2014 move blocked`, "info"));
            setBaseMenu(null);
            return;
        }
        mutate((g) => {
            g.bases[target] = g.bases[base];
            g.bases[base] = false;
            cardAdvance(g, g.bases[target], target === "second" ? 2 : 3);
            const enote = logError(g, pos, ek);
            foldOrLog(g, `${who} takes ${baseLabel(target)} (${enote})`, `${who} takes ${baseLabel(target)} on the error`, `Throw gets away \u2014 ${who} takes ${baseLabel(target)} (${enote})`);
        });
        setBaseMenu(null);
    };
    /* --- demo-replay: JSON script -> real engine calls, human-paced.
       Step: {"a":"<action>", ...args, "d":<ms delay override>}
       Every action maps 1:1 onto the same functions the buttons call, so a
       replay is indistinguishable from live scoring — because it IS live
       scoring, just on a timer. --- */
    const demoDispatch = (s) => {
        const A = {
            ball: () => tapBall(),
            strike: () => tapStrike(s.kind), // kind: "looking"|"swinging" for K3
            foul: () => tapFoul(),
            tip: () => tapFoulTip(),
            hbp: () => tapHBP(),
            ibb: () => tapIBB(),
            hit: () => playHit(s.bases || 1, s.bases === 4 ? "HOME RUN" : s.bases === 3 ? "triple" : s.bases === 2 ? "double" : "single", s.loc, s.over),
            out: () => playOut(s.label || "groundout", false, s.note || ""),
            fc: () => playFC(s.outBase || "first", s.note || ""),
            fcAllSafe: () => playFCAllSafe(s.note || ""),
            fcBatterOut: () => playFCBatterOut(s.note || ""),
            dp: () => playDoublePlay(s.runnerBase || "first", s.note || "", s.kind || "ground"),
            tp: () => playTriplePlay(s.runnerBases || ["first", "second"], s.note || "", s.kind || "ground"),
            sac: () => playSac(s.kind || "fly"),
            sacError: () => playSacError(s.kind || "bunt", s.pos || 1),
            error: () => playError(s.pos || 6),
            ci: () => playCatcherInt(),
            bi: () => playBatterInt(),
            runnerHit: () => playRunnerHit(s.base || "first"),
            wp: () => playWildPitch("wp"),
            pb: () => playWildPitch("pb"),
            balk: () => playBalk(),
            steal: () => stealBase(s.base || "first"),
            cs: () => caughtStealing(s.base || "first", s.note), po: () => pickedOff(s.base || "first", s.note),
            move: () => moveRunner(s.from, s.to),
            scores: () => runnerScores(s.base || "third", s.cause),
            advError: () => advanceOnError(s.base || "first", s.pos || 3),
            obstruction: () => obstruction(s.base || "first"),
            runnerOut: () => runnerOut(s.base || "first"),
            wait: () => { }, // pure pause; use "d" for the length
        };
        const fn = A[s.a];
        if (fn)
            fn();
    };
    const demoStop = () => {
        if (demoTimer.current)
            clearTimeout(demoTimer.current);
        demoTimer.current = null;
        setDemoPlaying(false);
    };
    const demoRun = (steps) => {
        demoStop();
        setDemoOpen(false);
        setDemoPlaying(true);
        let i = 0;
        const tick = () => {
            if (i >= steps.length) {
                setDemoPlaying(false);
                demoTimer.current = null;
                return;
            }
            const s = steps[i++];
            try {
                demoDispatch(s);
            }
            catch (_a) { } // a bad step never strands the replay
            const base = (s.d != null ? s.d : 850) * demoSpeed;
            const jitter = base * 0.3 * (Math.random() * 2 - 1); // human, not metronome
            demoTimer.current = setTimeout(tick, Math.max(140, base + jitter));
        };
        demoTimer.current = setTimeout(tick, 600);
    };
    const DEMO_SAMPLE = [
        { a: "strike" }, { a: "ball" }, { a: "hit", bases: 1, loc: "7" },
        { a: "steal", base: "first", d: 1400 },
        { a: "ball" }, { a: "out", label: "groundout", note: "6-3", d: 1200 },
        { a: "strike" }, { a: "strike" }, { a: "strike", kind: "swinging", d: 1100 },
        { a: "ball" }, { a: "hit", bases: 4, loc: "8", d: 1600 },
        { a: "out", label: "flyout", note: "F8", d: 1200 },
    ];
    const runnerClear = (base) => {
        const who = runnerLabel(base);
        mutate((g) => {
            g.bases[base] = false;
            logPlay(g, `${who} removed from ${baseLabel(base)}`, "info");
        });
        setBaseMenu(null);
    };
    const newPitcher = () => {
        commitPitcherName(); // flush a half-committed rename into the log first
        const side = pitchMenuSide || fieldingSide;
        const name = incomingName.trim() || `P${game.pitchers[side].length + 1}`;
        const roster = (game.lineup && game.lineup[side]) || teams[side].lineup;
        const match = roster.find((pl) => pl.name === name);
        mutate((g) => {
            const prev = curP(g, side);
            g.pitchers[side].push(freshPitcher(name, match ? match.num : ""));
            logPlay(g, `Pitching change (${teams[side].name}): ${name} in for ${prev.name} (${prev.pitches} pitches)`, "info");
        });
        setIncomingName("");
        setPitchMenuSide(null);
    };
    // rename / renumber the current pitcher without polluting undo history
    const pitcherAt = (n, side, idx) => {
        const arr = n.pitchers[side];
        return idx != null && arr[idx] ? arr[idx] : arr[arr.length - 1];
    };
    const renamePitcher = (value, idx) => setGame((g) => {
        const n = snapshot(g);
        pitcherAt(n, pitchMenuSide || fieldingSide, idx).name = value;
        return n;
    });
    // Commit an edited pitcher name back through the play-by-play, so a line
    // written as "P2 in for Diego F." reads with the real name. Called on blur
    // rather than per-keystroke so half-typed names never hit the log.
    const commitPitcherName = (idx) => setGame((g) => {
        const n = snapshot(g);
        const pp = pitcherAt(n, pitchMenuSide || fieldingSide, idx);
        const from = (pp.logName || "").trim();
        const to = (pp.name || "").trim();
        if (!from || !to || from === to)
            return n;
        const esc = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const rx = new RegExp(`(^|[^\\w])${esc}(?=$|[^\\w])`, "g");
        const swap = (t) => (typeof t === "string" ? t.replace(rx, (_m, lead) => lead + to) : t);
        n.log.forEach((e) => {
            if (e.t)
                e.t = swap(e.t);
            if (e.result)
                e.result = swap(e.result);
        });
        n.lastPlay = swap(n.lastPlay || "");
        pp.logName = to;
        return n;
    });
    const setPitcherNum = (value, idx) => setGame((g) => {
        const n = snapshot(g);
        pitcherAt(n, pitchMenuSide || fieldingSide, idx).num = value.replace(/[^0-9]/g, "").slice(0, 2);
        return n;
    });
    const adjustRun = (n) => mutate((g) => {
        const row = g.linescore[g.inning - 1];
        row[battingSide] = Math.max(0, (row[battingSide] || 0) + n);
        logPlay(g, n > 0 ? "Run added" : "Run removed", "info");
    });
    const manualEndHalf = () => mutate((g) => {
        g.openPA = null;
        endHalf(g);
        logPlay(g, "Side retired", "info");
    });
    // earned runs for a pitcher = total runs minus unearned
    const earnedOf = (pp) => Math.max(0, (pp.r || 0) - (pp.uer || 0));
    // sensible default W/L/S from the final line — always overrideable
    const suggestDecisions = (g) => {
        const aw = g.linescore.reduce((s2, r) => s2 + (r.away || 0), 0);
        const hm = g.linescore.reduce((s2, r) => s2 + (r.home || 0), 0);
        if (aw === hm)
            return { w: null, l: null, s: null };
        const winSide = aw > hm ? "away" : "home";
        const loseSide = winSide === "away" ? "home" : "away";
        const margin = Math.abs(aw - hm);
        const wp = g.pitchers[winSide];
        const lp = g.pitchers[loseSide];
        let wIdx = 0;
        wp.forEach((pp, i) => {
            if (pp.outs > wp[wIdx].outs)
                wIdx = i;
        }); // longest outing
        let lIdx = 0;
        lp.forEach((pp, i) => {
            if (pp.r > lp[lIdx].r)
                lIdx = i;
        }); // most runs allowed
        let sIdx = null;
        const lastW = wp.length - 1;
        if (wp.length > 1 && lastW !== wIdx && margin <= 3)
            sIdx = lastW; // closer in a tight game
        return {
            w: { side: winSide, idx: wIdx },
            l: { side: loseSide, idx: lIdx },
            s: sIdx != null ? { side: winSide, idx: sIdx } : null,
        };
    };
    const setDecision = (role, side, idx) => mutate((g) => {
        if (!g.decisions)
            g.decisions = { w: null, l: null, s: null };
        const cur = g.decisions[role];
        if (cur && cur.side === side && cur.idx === idx)
            g.decisions[role] = null;
        else
            g.decisions[role] = { side, idx };
    });
    const decisionTag = (side, i) => {
        const d = game && game.decisions;
        if (!d)
            return "";
        if (d.w && d.w.side === side && d.w.idx === i)
            return "W";
        if (d.l && d.l.side === side && d.l.idx === i)
            return "L";
        if (d.s && d.s.side === side && d.s.idx === i)
            return "S";
        return "";
    };
    const adjustUER = (delta) => mutate((g) => {
        const pp = curP(g, pitchMenuSide);
        pp.uer = Math.max(0, Math.min(pp.r, (pp.uer || 0) + delta));
    });
    // BNS 5.2.7.8 — "last batter" called: credit the pitcher with the count
    // at the time of the call; the live counter keeps counting actual pitches.
    const callLastBatter = () => mutate((g) => {
        const pp = curP(g, fieldingSide);
        if (pp.lastB || pp.pitches <= 0)
            return;
        pp.lastB = { at: pp.pitches, inning: g.inning };
        logPlay(g, `Last batter called — ${pp.name} credited with ${pp.pitches} pitches`, "info");
    });
    const clearLastBatter = () => mutate((g) => {
        const pp = curP(g, pitchMenuSide || fieldingSide);
        if (!pp.lastB)
            return;
        logPlay(g, `Last batter call cleared for ${pp.name}`, "info");
        pp.lastB = null;
    });
    // adjust the credited number (e.g. bump 33 -> the official 35 threshold)
    // without polluting undo history, like renamePitcher
    const editLastBatter = (v) => setGame((g) => {
        const n = snapshot(g);
        const pp = curP(n, pitchMenuSide || fieldingSide);
        if (pp.lastB)
            pp.lastB.at = Math.max(0, Math.min(200, parseInt(v || "0", 10) || 0));
        return n;
    });
    const endGame = () => mutate((g) => {
        // If "final" is called before anything happened in the current half
        // (no plate appearance, no pitch, no runs), the game really ended in
        // the previous half — roll the book back so a 6-inning game doesn't
        // read "Top 7".
        let rolledBack = false;
        if (g.half === "top" && g.inning > 1 && (g.halfPA || 0) === 0 && g.balls === 0 && g.strikes === 0) {
            const idx = g.inning - 1;
            const row = g.linescore[idx];
            const rowUntouched = row && (row.away || 0) === 0 && row.home == null;
            if (rowUntouched) {
                if (idx === g.linescore.length - 1)
                    g.linescore.pop(); // drop the untouched extra column
                g.inning -= 1;
                g.half = "bottom";
                rolledBack = true;
            }
        }
        g.over = true;
        // stop the game clock — length is measured to the final out
        if (g.startedAt && !g.endedAt) {
            if (g.pausedAt) { // called during a delay: don't count the delay
                g.pausedMs = (g.pausedMs || 0) + (Date.now() - g.pausedAt);
                g.pausedAt = null;
            }
            g.endedAt = Date.now();
        }
        g.bases = emptyBases();
        if (!g.decisions)
            g.decisions = { w: null, l: null, s: null };
        g.decisions = suggestDecisions(g);
        // If the home team never batted in the final inning, mark that cell 'X'.
        const ci = g.inning - 1;
        const row = g.linescore[ci];
        if (row && row.away != null) {
            const homeDidNotBat = rolledBack ? false : (g.half === "top" ? true : (g.halfPA || 0) === 0);
            if (homeDidNotBat)
                row.homeX = true;
        }
        logPlay(g, "Final", "info");
    });
    const startLogEdit = (idx) => {
        const e = game.log[idx];
        if (!e)
            return;
        setPbpText(e.type === "pa" ? (e.result || "") : (e.t || ""));
        setPbpEdit(idx);
    };
    const saveLogEdit = () => {
        const idx = pbpEdit;
        if (idx == null)
            return;
        mutate((g) => {
            const e = g.log[idx];
            if (!e)
                return;
            if (e.type === "pa")
                e.result = pbpText;
            else
                e.t = pbpText;
            if (idx === g.log.length - 1 && pbpText)
                g.lastPlay = pbpText;
        });
        setPbpEdit(null);
        setPbpText("");
    };
    const totals = (side) => game.linescore.reduce((sum, r) => sum + (r[side] || 0), 0);
    /* ---------------- live spectator (view-only) ---------------- */
    const LIVE_ENDPOINT = "/.netlify/functions/game";
    const liveLink = () => liveCode ? `${location.origin}/spectate.html?g=${liveCode}` : "";
    // Turn a pasted YouTube or StreamYard link (or full <iframe> embed) into a
    // SAFE embed URL. Allowlisted hosts only; we never inject pasted HTML.
    const parseStreamUrl = (input) => {
        if (!input) return null;
        let s = String(input).trim();
        const m = s.match(/<iframe[^>]*\ssrc=["']([^"']+)["']/i);
        if (m) s = m[1];
        const urlm = s.match(/https?:\/\/[^\s"'<>]+/i);
        if (urlm) s = urlm[0];
        s = s.replace(/^http:\/\//i, "https://");
        if (!/^https?:\/\//i.test(s)) s = "https://" + s.replace(/^\/+/, "");
        let u;
        try { u = new URL(s); } catch (e) { return null; }
        if (u.protocol !== "https:") return null;
        const host = u.hostname.replace(/^www\./, "").toLowerCase();
        const ytHost = host === "youtu.be" || host === "youtube.com" || host.endsWith(".youtube.com")
            || host === "youtube-nocookie.com" || host.endsWith(".youtube-nocookie.com");
        if (ytHost) {
            let id = "";
            if (host === "youtu.be") id = u.pathname.slice(1);
            else if (u.searchParams.get("v")) id = u.searchParams.get("v");
            else { const p = u.pathname.match(/\/(?:live|embed|shorts|v)\/([A-Za-z0-9_-]{6,})/); if (p) id = p[1]; }
            id = (id || "").split(/[/?&#]/)[0];
            if (/^[A-Za-z0-9_-]{6,}$/.test(id))
                return { type: "youtube", mode: "embed", src: "https://www.youtube-nocookie.com/embed/" + id + "?autoplay=1&playsinline=1" };
            const ch = u.pathname.match(/\/channel\/(UC[A-Za-z0-9_-]{10,})/);
            if (ch)
                return { type: "youtube", mode: "embed", src: "https://www.youtube-nocookie.com/embed/live_stream?channel=" + ch[1] + "&autoplay=1" };
            return { type: "youtube", mode: "link", src: u.href };
        }
        if (host === "streamyard.com" || host.endsWith(".streamyard.com"))
            return { type: "streamyard", mode: "embed", src: u.href };
        if (host === "facebook.com" || host === "fb.watch" || host.endsWith(".facebook.com")) {
            if (u.pathname.indexOf("/plugins/video.php") === 0)
                return { type: "facebook", mode: "embed", src: u.href };
            return { type: "facebook", mode: "embed", src: "https://www.facebook.com/plugins/video.php?show_text=false&href=" + encodeURIComponent(u.href) };
        }
        if (host === "instagram.com" || host.endsWith(".instagram.com"))
            return { type: "instagram", mode: "link", src: u.href };
        if (host === "tiktok.com" || host.endsWith(".tiktok.com"))
            return { type: "tiktok", mode: "link", src: u.href };
        return null;
    };
    const buildLiveSnap = () => {
        const g = game;
        const nm = (side) => (teams[side].name || "").trim() || (side === "away" ? "Visitors" : "Home");
        const bat = g.lineup[battingSide][g.batter[battingSide]];
        const lu = g.lineup[battingSide];
        const onDeck = lu && lu.length
            ? lu[(g.batter[battingSide] + 1) % lu.length]
            : null;
        const fp = curP(g, fieldingSide);
        // "Numbers only" on a club's season page means exactly that: no child's
        // name leaves the device for that club, in any field of the snapshot.
        const numsOnly = (side) => {
            const tm = teams2.find((x) => lcName(x.name) === lcName(nm(side)));
            return !!tm && tm.nameMode === "numbers";
        };
        const hideBat = numsOnly(battingSide), hideFld = numsOnly(fieldingSide);
        const numFor = (side, name) => {
            const pl = ((g.lineup && g.lineup[side]) || []).find((x) => x && x.name === name);
            const n2 = pl && pl.num != null ? String(pl.num).trim() : "";
            return n2 ? `#${n2}` : "Player";
        };
        const outName = (side, name, hide) => (!name ? "" : hide ? numFor(side, name) : name);
        // Play-by-play lines are free text with names written into them, so a
        // club on "Numbers only" needs its roster swapped out of the prose too.
        const scrubSide = (txt, side) => {
            if (!txt || !numsOnly(side)) return txt || "";
            let out = txt;
            ((g.lineup && g.lineup[side]) || []).forEach((pl) => {
                if (pl && pl.name) out = renameInLogText(out, pl.name, pl.num ? `#${pl.num}` : "Player");
            });
            ((g.pitchers && g.pitchers[side]) || []).forEach((pt) => {
                if (pt && pt.name) out = renameInLogText(out, pt.name, pt.num ? `#${pt.num}` : "Pitcher");
            });
            return out;
        };
        const scrub = (txt) => scrubSide(scrubSide(txt || "", "away"), "home");
        return {
            v: 1,
            av: APP_VERSION,
            over: !!g.over,
            away: { name: nm("away"), abbr: autoAbbr(nm("away")), runs: totals("away"), hits: g.hits.away, errors: g.errors.away, color: teamColor("away"), logo: teams.away.logo || "" },
            home: { name: nm("home"), abbr: autoAbbr(nm("home")), runs: totals("home"), hits: g.hits.home, errors: g.errors.home, color: teamColor("home"), logo: teams.home.logo || "" },
            inning: g.inning,
            half: g.half,
            balls: g.balls,
            strikes: g.strikes,
            outs: g.outs,
            bases: (() => {
                const bs = (k) => {
                    const r = g.bases[k];
                    if (!r)
                        return false;
                    if (r.cr)
                        return { n: `${hideBat ? outName(battingSide,r.cr.name,true) : numLabel(r.cr.name || "Runner", r.cr.num)} (CR)` };
                    const p = (r.b != null && g.lineup[battingSide][r.b]) || null;
                    return { n: p ? (hideBat ? outName(battingSide,p.name,true) : numLabel(p.name || "",p.num)) : "Runner" };
                };
                return { first: bs("first"), second: bs("second"), third: bs("third") };
            })(),
            batter: bat ? outName(battingSide, bat.name, hideBat) : "",
            onDeck: onDeck ? outName(battingSide, onDeck.name, hideBat) : "",
            pitches: fp ? fp.pitches || 0 : 0,
            pitcher: fp ? outName(fieldingSide, fp.name, hideFld) : "",
            lastPlay: scrub(g.lastPlay || ""),
            // Only broadcast the coordinates of the hit still on the ticker.
            landing: (()=>{
                const row=g.log[g.log.length-1];
                return row?.spray&&g.lastPlay===numLabel(row.batter,row.spray.num)+": "+row.result?[row.spray.x,row.spray.y]:null;
            })(),
            clock: g.startedAt ? {elapsed:elapsedMs(g, Date.now()), asOf:Date.now(), paused:!!g.pausedAt} : null,
            // tournament context for the hub — team-level only, no player names
            ev: (game && game.eventName) || eventName || "",
            evlogo: evLogo || "", evtitle: evTitle || "",
            stage: stage || "",
            gnum: gameNum || "",
            apool: poolOf(nm("away")),
            hpool: poolOf(nm("home")),
            gdate: (game && game.date) || gameDate || "",
            gtime: (game && game.gameTime) || gameTime || "",
            gfield: (game && game.fieldName) || fieldName || "",
            // The spectator Box score tab reads from `full`. Only the archived
            // final used to carry it, so a game in progress showed no box score
            // at all. This is the trimmed version: batting and pitching lines,
            // nothing else. It rides the private ?code= snapshot only — the
            // public hub index is built separately and stays team-level.
            full: {
                v: 1,
                lineup: {
                    away: (g.lineup.away || []).map((pl) => ({
                        name: numsOnly("away") ? (pl.num ? `#${pl.num}` : "Player") : pl.name, num: numsOnly("away") ? "" : (pl.num || ""),
                    })),
                    home: (g.lineup.home || []).map((pl) => ({
                        name: numsOnly("home") ? (pl.num ? `#${pl.num}` : "Player") : pl.name, num: numsOnly("home") ? "" : (pl.num || ""),
                    })),
                },
                stats: g.stats,
                pitchers: {
                    away: (g.pitchers.away || []).map((pt) => ({
                        name: numsOnly("away") ? (pt.num ? `#${pt.num}` : "Pitcher") : pt.name, num: numsOnly("away") ? "" : (pt.num || ""), outs: pt.outs || 0, h: pt.h || 0,
                        r: pt.r || 0, er: Math.max(0, (pt.r || 0) - (pt.uer || 0)),
                        bb: pt.bb || 0, hbp: pt.hbp || 0, k: pt.k || 0, pitches: pt.pitches || 0,
                    })),
                    home: (g.pitchers.home || []).map((pt) => ({
                        name: numsOnly("home") ? (pt.num ? `#${pt.num}` : "Pitcher") : pt.name, num: numsOnly("home") ? "" : (pt.num || ""), outs: pt.outs || 0, h: pt.h || 0,
                        r: pt.r || 0, er: Math.max(0, (pt.r || 0) - (pt.uer || 0)),
                        bb: pt.bb || 0, hbp: pt.hbp || 0, k: pt.k || 0, pitches: pt.pitches || 0,
                    })),
                },
                teams: { away: { name: teams.away.name, color: teams.away.color },
                    home: { name: teams.home.name, color: teams.home.color } },
            },
            linescore: g.linescore.map((r) => ({ away: r.away, home: r.home })),
            // Full game so spectators can scroll to the first inning. Capped
            // high only as a runaway guard — a 9-inning game is ~150 entries,
            // each a handful of short fields, so even 600 is a small payload.
            log: (g.log || []).slice(-600).map((e) => e.type === "pa"
                ? {
                    p: 1, i: e.i, h: e.h,
                    b: numsOnly(e.h === "top" ? "away" : "home")
                        ? numFor(e.h === "top" ? "away" : "home", e.batter)
                        : jerseyForLog(g.lineup, e),
                    r: scrub(e.result || ""),
                    q: (e.seq || []).join(" "),
                    // Mid-at-bat events (steals, wild pitch, passed ball, balk) with
                    // the pitch they happened on, so spectators see the play unfold in
                    // order rather than a walk appearing from nowhere.
                    m: (e.mid || []).map((x) => (typeof x === "string"
                        ? { t: scrub(x), at: (e.seq || []).length }
                        : { t: scrub(x.t), at: x.at == null ? (e.seq || []).length : x.at })),
                }
                : { i: e.i, h: e.h, t: scrub(e.t || ""), k: e.k || "" }),
            video: parseStreamUrl(liveVideo) || null,
        };
    };
    const startLive = () => {
        let code = liveCode;
        if (!code) {
            code = Math.random().toString(36).slice(2, 8).toUpperCase();
            setLiveCode(code);
        }
        setLiveOn(true);
        setShareOpen(false);
        setLiveOpen(true);
    };
    const stopLive = () => {
        setLiveOn(false);
    };
    // Persist the code + on-flag so a reload or accidental close keeps the same link.
    useEffect(() => {
        try {
            if (liveCode)
                localStorage.setItem(LIVE_KEY, JSON.stringify({ code: liveCode, on: liveOn, list: liveList, video: liveVideo }));
        }
        catch (_a) { }
    }, [liveCode, liveOn, liveList, liveVideo]);
    // Broadcast the game state: once on every change (debounced), plus a heartbeat
    // every few seconds so the viewer stays "live" during quiet stretches and
    // re-seeds instantly after a backgrounded tab or a signal blip.
    useEffect(() => {
        if (!liveOn || !liveCode || !game || phase !== "game")
            return;
        const send = () => {
            fetch(LIVE_ENDPOINT, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ code: liveCode, snap: buildLiveSnap(), list: liveList }),
            }).catch(() => { });
        };
        const id = setTimeout(send, 600); // publish this change
        const hb = setInterval(send, 5000); // heartbeat
        return () => {
            clearTimeout(id);
            clearInterval(hb);
        };
    }, [game, liveOn, liveCode, phase, liveList, liveVideo]);
    const setBatterIndex = (idx) => mutate((g) => {
        g.batter[battingSide] = idx;
        g.balls = 0;
        g.strikes = 0;
        g.openPA = null;
        g.lastPlay = `Now batting: ${g.lineup[battingSide][idx].name}`;
    });
    const buildRecap = () => {
        const line = (side) => `${teams[side].name.padEnd(14)} ${game.linescore
            .map((r) => (r[side] === null ? "-" : r[side]))
            .join(" ")}  |  R ${totals(side)}  H ${game.hits[side]}  E ${game.errors[side]}`;
        const batLines = (side) => teams[side].lineup
            .map((p, i) => {
            const st = game.stats[side][i];
            return `${i + 1}. ${p.name}${p.pos ? ` (${p.pos})` : ""}: ${st.h}-${st.ab}, ${st.r} R, ${st.rbi} RBI, ${st.bb} BB, ${st.k} K`;
        })
            .join("\n");
        const pitLines = (side) => game.pitchers[side]
            .map((pp) => {
            const base = `${pLabel(pp)}: ${ipDisplay(pp.outs)} IP, ${pp.h} H, ${pp.r} R, ${pp.bb} BB, ${pp.k} K, ${pp.hr} HR, ${pp.pitches} NP${pp.wp ? `, ${pp.wp} WP` : ""}`;
            const bi = pInnStr(pp);
            return bi ? `${base} (by inning ${bi})` : base;
        })
            .join("\n  ");
        const scoring = game.log
            .filter((e) => (e.type === "pa" && e.result && /score|run forced/i.test(e.result)) ||
            (e.type === "ev" && /scores/i.test(e.t)))
            .map((e) => e.type === "pa"
            ? `${e.h === "top" ? "T" : "B"}${e.i} — ${jerseyForLog(game.lineup, e)}: ${e.result}`
            : `${e.h === "top" ? "T" : "B"}${e.i} — ${e.t}`)
            .join("\n");
        return (`${game.over ? "FINAL" : `LIVE (${game.half === "top" ? "T" : "B"}${game.inning})`} — ` +
            `${teams.away.name} ${totals("away")}, ${teams.home.name} ${totals("home")}\n\n` +
            `${line("away")}\n${line("home")}\n\n` +
            `SCORING PLAYS\n${scoring || "None"}\n\n` +
            `PITCHING — ${teams.away.name}\n  ${pitLines("away")}\n` +
            `PITCHING — ${teams.home.name}\n  ${pitLines("home")}\n\n` +
            `BATTING — ${teams.away.name}\n${batLines("away")}\n\n` +
            `BATTING — ${teams.home.name}\n${batLines("home")}\n\n` +
            `— scored with DugoutIQ`);
    };
    // Branded score-graphic recap (1080x1080 PNG)
    const drawRecapCanvas = () => new Promise((resolve) => {
        const W = 1080;
        const H = 1080;
        const c = document.createElement("canvas");
        c.width = W;
        c.height = H;
        const ctx = c.getContext("2d");
        if (typeof ctx.roundRect !== "function") {
            ctx.roundRect = function (x, y, w, h) {
                this.rect(x, y, w, h);
            };
        }
        const finish = (logoImg, awayLogo, homeLogo) => {
            // background
            const grad = ctx.createLinearGradient(0, 0, 0, H);
            grad.addColorStop(0, "#1D2D5C");
            grad.addColorStop(1, "#101A3D");
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, W, H);
            ctx.strokeStyle = "#2B5AA0";
            ctx.lineWidth = 6;
            ctx.strokeRect(20, 20, W - 40, H - 40);
            // logo
            let y = 70;
            if (logoImg) {
                const lw = 360;
                const lh = (logoImg.height / logoImg.width) * lw;
                ctx.drawImage(logoImg, (W - lw) / 2, y, lw, lh);
                y += lh + 26;
            }
            else {
                ctx.fillStyle = "#FFFFFF";
                ctx.font = "800 64px 'Saira Condensed', sans-serif";
                ctx.textAlign = "center";
                ctx.fillText("DUGOUTIQ", W / 2, y + 60);
                y += 110;
            }
            // status badge
            const status = game.over
                ? "FINAL"
                : `LIVE · ${game.half === "top" ? "TOP" : "BOT"} ${game.inning}`;
            ctx.font = "800 34px 'Saira Condensed', sans-serif";
            ctx.textAlign = "center";
            const bw = ctx.measureText(status).width + 60;
            ctx.fillStyle = game.over ? "#E8291C" : "#F5C518";
            ctx.beginPath();
            ctx.roundRect((W - bw) / 2, y, bw, 54, 10);
            ctx.fill();
            ctx.fillStyle = game.over ? "#FFFFFF" : "#1D2D5C";
            ctx.fillText(status, W / 2, y + 39);
            y += 110;
            // teams + scores
            const aWin = totals("away") > totals("home");
            const hWin = totals("home") > totals("away");
            const teamRow = (name, score, win, ty, accent, logo) => {
                let nx = 110;
                if (logo) {
                    const ls = 78;
                    try {
                        ctx.drawImage(logo, 110, ty - 58, ls, ls);
                    }
                    catch (_a) { }
                    nx = 110 + ls + 18;
                }
                ctx.textAlign = "left";
                ctx.fillStyle = win && game.over ? "#F5C518" : (accent || "#FFFFFF");
                // Fit the name to the space before the score instead of cutting
                // characters: measure the score's width, then shrink the name
                // font until the full name fits the gap.
                const nm = name.toUpperCase();
                ctx.font = "700 96px 'Saira Condensed', sans-serif";
                const scoreW = ctx.measureText(String(score)).width;
                const avail = (W - 110 - scoreW - 30) - nx; // gap between name start and score
                let fs = 58;
                ctx.font = `700 ${fs}px 'Saira Condensed', sans-serif`;
                while (fs > 30 && ctx.measureText(nm).width > avail) {
                    fs -= 2;
                    ctx.font = `700 ${fs}px 'Saira Condensed', sans-serif`;
                }
                ctx.fillText(nm, nx, ty);
                ctx.textAlign = "right";
                ctx.font = "700 96px 'Saira Condensed', sans-serif";
                ctx.fillStyle = win && game.over ? "#F5C518" : "#FFFFFF";
                ctx.fillText(String(score), W - 110, ty + 10);
            };
            teamRow(teams.away.name, totals("away"), aWin, y + 60, teamColor("away"), awayLogo);
            teamRow(teams.home.name, totals("home"), hWin, y + 180, teamColor("home"), homeLogo);
            y += 250;
            // linescore grid
            const maxInn = 12;
            const innings = game.linescore.slice(-maxInn);
            const skipped = game.linescore.length - innings.length;
            const cols = innings.length + 3;
            const gridW = W - 220;
            const colW = Math.min(70, gridW / cols);
            const startX = (W - (colW * cols + 110)) / 2 + 110;
            ctx.font = "500 30px 'Saira Condensed', sans-serif";
            ctx.textAlign = "center";
            ctx.fillStyle = "#A9C5E8";
            innings.forEach((_, i) => {
                ctx.fillText(String(skipped + i + 1), startX + colW * i + colW / 2, y);
            });
            ["R", "H", "E"].forEach((hh, i) => {
                ctx.fillText(hh, startX + colW * (innings.length + i) + colW / 2, y);
            });
            const lsRow = (side, ry) => {
                ctx.textAlign = "left";
                ctx.fillStyle = "#A9C5E8";
                ctx.font = "700 30px 'Saira Condensed', sans-serif";
                ctx.fillText(teams[side].name.toUpperCase().slice(0, 6), startX - 105, ry);
                ctx.textAlign = "center";
                ctx.font = "700 32px 'Saira Condensed', sans-serif";
                ctx.fillStyle = "#FFFFFF";
                innings.forEach((r, i) => {
                    ctx.fillText(side === "home" && r.homeX ? "X" : r[side] == null ? "-" : String(r[side]), startX + colW * i + colW / 2, ry);
                });
                ctx.fillStyle = "#F5C518";
                [totals(side), game.hits[side], game.errors[side]].forEach((v, i) => {
                    ctx.fillText(String(v), startX + colW * (innings.length + i) + colW / 2, ry);
                });
            };
            ctx.strokeStyle = "#2B5AA0";
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(90, y + 18);
            ctx.lineTo(W - 90, y + 18);
            ctx.stroke();
            lsRow("away", y + 62);
            lsRow("home", y + 112);
            y += 170;
            // footer
            ctx.textAlign = "center";
            ctx.fillStyle = "#A9C5E8";
            ctx.font = "700 26px 'Saira Condensed', sans-serif";
            ctx.fillText(`${new Date().toLocaleDateString()}  ·  DUGOUTIQ — MANAGE THE GAME`, W / 2, H - 60);
            resolve(c);
        };
        const loadImg = (src) => new Promise((res) => {
            if (!src)
                return res(null);
            const im = new Image();
            im.onload = () => res(im);
            im.onerror = () => res(null);
            im.src = src;
        });
        Promise.all([
            loadImg(LOGO),
            loadImg(teams.away.logo),
            loadImg(teams.home.logo),
        ]).then(([brand, al, hl]) => finish(brand, al, hl));
    });
    // Classic paper-scorebook page: batters down, innings across, a diamond per cell
    const drawScorebookCanvas = (side) => new Promise((resolve) => {
        const lineup = (game.lineup && game.lineup[side]) || teams[side].lineup;
        const entries = (game.card && game.card[side]) || [];
        const maxInn = 12;
        const allInns = Math.max(game.linescore.length, 7);
        const innCount = Math.min(allInns, maxInn);
        const skipped = Math.max(0, game.linescore.length - innCount);
        const W = 1080;
        const nameW = 230; // widened to fit "#12 Longname" without truncating
        const statW = 44;
        const statCols = ["AB", "R", "H", "BB"];
        const gridX = 40 + nameW;
        const cellW = (W - 40 - nameW - statCols.length * statW - 40) / innCount;
        const cellH = 92;
        const headerH = 190;
        const rowsTop = headerH + 56;
        const H = rowsTop + lineup.length * cellH + 120;
        const c = document.createElement("canvas");
        c.width = W;
        c.height = H;
        const ctx = c.getContext("2d");
        const finish = (logoImg) => {
            // paper
            ctx.fillStyle = "#FAF6EC";
            ctx.fillRect(0, 0, W, H);
            // header band
            ctx.fillStyle = "#1D2D5C";
            ctx.fillRect(0, 0, W, headerH);
            if (logoImg) {
                const lw = 200;
                const lh = (logoImg.height / logoImg.width) * lw;
                ctx.drawImage(logoImg, 40, (headerH - lh) / 2, lw, lh);
            }
            ctx.fillStyle = "#FFFFFF";
            ctx.font = "700 44px 'Saira Condensed', sans-serif";
            ctx.textAlign = "left";
            ctx.fillText("OFFICIAL SCORECARD", 270, 80);
            ctx.font = "600 30px 'Saira Condensed', sans-serif";
            ctx.fillStyle = "#A9C5E8";
            ctx.fillText(`${teams[side].name.toUpperCase().slice(0, 18)}  ·  ${side === "away" ? "VISITORS" : "HOME"}`, 270, 124);
            ctx.fillText(`${teams.away.name} ${totals("away")} — ${teams.home.name} ${totals("home")}  ·  ${game.over ? "FINAL" : "IN PROGRESS"}  ·  ${new Date().toLocaleDateString()}`, 270, 160);
            const ink = "#1D2D5C";
            const grid = "#9A938A";
            // column headers
            ctx.textAlign = "center";
            ctx.font = "700 26px 'Saira Condensed', sans-serif";
            ctx.fillStyle = "#4A443C";
            for (let i = 0; i < innCount; i++) {
                ctx.fillText(String(skipped + i + 1), gridX + cellW * i + cellW / 2, rowsTop - 18);
            }
            statCols.forEach((h, i) => {
                ctx.fillText(h, gridX + cellW * innCount + statW * i + statW / 2, rowsTop - 18);
            });
            // rows
            lineup.forEach((p, r) => {
                const y = rowsTop + r * cellH;
                // name cell: "1. #6 Marcus B." — batting-order number as the row
                // label, jersey number in front of the name like the box score.
                ctx.textAlign = "left";
                ctx.fillStyle = ink;
                ctx.font = "700 28px 'Saira Condensed', sans-serif";
                const jersey = p.num != null && String(p.num).trim() ? `#${String(p.num).trim()} ` : "";
                let nameStr = `${r + 1}. ${jersey}${p.name}`;
                // keep it inside the name column (nameW) — trim the name, not the number
                while (nameStr.length > 4 && ctx.measureText(nameStr).width > nameW - 12)
                    nameStr = nameStr.slice(0, -1);
                ctx.fillText(nameStr, 48, y + 40);
                ctx.font = "500 20px 'Saira Condensed', sans-serif";
                ctx.fillStyle = "#7A746B";
                ctx.fillText(p.pos || "", 48, y + 68);
                // inning cells with diamonds. A batter can come up more than once
                // in an inning (batting around, or twice around with no run rule),
                // so a cell may hold 2, 3, or 4 plate appearances — split it into
                // that many smaller diamonds side by side, each with its own result.
                const drawOnePA = (e0, cx, cy, rR, rightX, bottomY) => {
                    const pts = {
                        home: [cx, cy + rR],
                        first: [cx + rR, cy],
                        second: [cx, cy - rR],
                        third: [cx - rR, cy],
                    };
                    // faint diamond outline
                    ctx.strokeStyle = "#CFC8BC";
                    ctx.lineWidth = 2;
                    ctx.beginPath();
                    ctx.moveTo(...pts.home);
                    ctx.lineTo(...pts.first);
                    ctx.lineTo(...pts.second);
                    ctx.lineTo(...pts.third);
                    ctx.closePath();
                    ctx.stroke();
                    if (!e0)
                        return;
                    if (e0.base >= 4) {
                        // scored: fill the diamond
                        ctx.fillStyle = ink;
                        ctx.beginPath();
                        ctx.moveTo(...pts.home);
                        ctx.lineTo(...pts.first);
                        ctx.lineTo(...pts.second);
                        ctx.lineTo(...pts.third);
                        ctx.closePath();
                        ctx.fill();
                    }
                    else if (e0.base > 0) {
                        // bold the basepaths travelled
                        const path = [pts.home, pts.first, pts.second, pts.third, pts.home];
                        ctx.strokeStyle = ink;
                        ctx.lineWidth = 4;
                        ctx.beginPath();
                        ctx.moveTo(...path[0]);
                        for (let b = 1; b <= e0.base; b++)
                            ctx.lineTo(...path[b]);
                        ctx.stroke();
                    }
                    // result notation
                    ctx.fillStyle = e0.base === 0 ? "#8A4A3C" : ink;
                    ctx.font = `700 ${Math.round(rR * 0.92)}px 'Saira Condensed', sans-serif`;
                    ctx.textAlign = "center";
                    if (e0.base === 0) {
                        if (e0.res === "\uA4D8") {
                            // called strikeout — draw a horizontally-flipped K
                            // so it renders regardless of font glyph coverage
                            ctx.save();
                            ctx.translate(cx, cy + rR * 0.33);
                            ctx.scale(-1, 1);
                            ctx.fillText("K", 0, 0);
                            ctx.restore();
                        }
                        else {
                            ctx.fillText(e0.res, cx, cy + rR * 0.33);
                        }
                    }
                    else {
                        // keep the label inside the sub-cell
                        const w = ctx.measureText(e0.res).width;
                        const lx = Math.max(cx - rR - 2, cx - rR + w / 2);
                        ctx.fillText(e0.res, lx, cy + rR + 16);
                    }
                    // circled out number, bottom-right corner of the (sub-)cell
                    if (e0.out) {
                        const oR = Math.min(11, rR * 0.5);
                        const ox = rightX - oR - 3;
                        const oy = bottomY - oR - 11;
                        ctx.beginPath();
                        ctx.arc(ox, oy, oR, 0, Math.PI * 2);
                        ctx.fillStyle = "#FAF6EC";
                        ctx.fill();
                        ctx.strokeStyle = "#9A938A";
                        ctx.lineWidth = 1.5;
                        ctx.stroke();
                        ctx.fillStyle = "#4A443C";
                        ctx.font = `700 ${Math.round(oR * 1.5)}px 'Saira Condensed', sans-serif`;
                        ctx.textAlign = "center";
                        ctx.fillText(String(e0.out), ox, oy + oR * 0.55);
                    }
                };
                for (let i = 0; i < innCount; i++) {
                    const ccx = gridX + cellW * i + cellW / 2;
                    const ccy = y + cellH / 2 + 4;
                    const cell = entries.filter((e) => e.b === r && e.inning === skipped + i + 1);
                    const paCount = Math.max(1, cell.length);
                    const cellLeft = gridX + cellW * i;
                    const cellBottom = y + cellH;
                    if (paCount === 1) {
                        const rR = Math.min(24, cellW * 0.32);
                        drawOnePA(cell[0], ccx, ccy, rR, cellLeft + cellW, cellBottom);
                    }
                    else {
                        // split the inning cell into paCount sub-diamonds, left→right
                        const n = Math.min(paCount, 4); // 4 trips through in one inning is the practical ceiling
                        const subW = cellW / n;
                        const rR = Math.max(5, Math.min(subW * 0.34, cellH * 0.26, 18));
                        for (let k = 0; k < n; k++) {
                            const sx = cellLeft + subW * k + subW / 2;
                            drawOnePA(cell[k], sx, ccy, rR, cellLeft + subW * (k + 1), cellBottom);
                            // thin divider between sub-cells
                            if (k > 0) {
                                ctx.strokeStyle = "#E2DBCE";
                                ctx.lineWidth = 1;
                                ctx.beginPath();
                                ctx.moveTo(cellLeft + subW * k, y + 8);
                                ctx.lineTo(cellLeft + subW * k, y + cellH - 8);
                                ctx.stroke();
                            }
                        }
                    }
                }
                // stat columns
                const st = game.stats[side][r] || { ab: 0, r: 0, h: 0, bb: 0 };
                ctx.fillStyle = ink;
                ctx.font = "700 24px 'Saira Condensed', sans-serif";
                ctx.textAlign = "center";
                [st.ab, st.r, st.h, st.bb].forEach((v, i) => {
                    ctx.fillText(String(v), gridX + cellW * innCount + statW * i + statW / 2, y + cellH / 2 + 8);
                });
            });
            // grid lines
            ctx.strokeStyle = grid;
            ctx.lineWidth = 1.5;
            for (let r = 0; r <= lineup.length; r++) {
                const y = rowsTop + r * cellH;
                ctx.beginPath();
                ctx.moveTo(40, y);
                ctx.lineTo(W - 40, y);
                ctx.stroke();
            }
            for (let i = 0; i <= innCount; i++) {
                const x = gridX + cellW * i;
                ctx.beginPath();
                ctx.moveTo(x, rowsTop);
                ctx.lineTo(x, rowsTop + lineup.length * cellH);
                ctx.stroke();
            }
            for (let i = 1; i <= statCols.length; i++) {
                const x = gridX + cellW * innCount + statW * i;
                ctx.beginPath();
                ctx.moveTo(x, rowsTop);
                ctx.lineTo(x, rowsTop + lineup.length * cellH);
                ctx.stroke();
            }
            ctx.beginPath();
            ctx.moveTo(40, rowsTop);
            ctx.lineTo(40, rowsTop + lineup.length * cellH);
            ctx.stroke();
            // runs-by-inning footer
            const fy = rowsTop + lineup.length * cellH + 44;
            ctx.textAlign = "left";
            ctx.fillStyle = ink;
            ctx.font = "700 26px 'Saira Condensed', sans-serif";
            ctx.fillText("RUNS", 48, fy);
            ctx.textAlign = "center";
            ctx.font = "700 26px 'Saira Condensed', sans-serif";
            for (let i = 0; i < innCount; i++) {
                const rv = game.linescore[skipped + i] ? game.linescore[skipped + i][side] : null;
                ctx.fillText(rv === null || rv === undefined ? "-" : String(rv), gridX + cellW * i + cellW / 2, fy);
            }
            ctx.fillStyle = "#7A746B";
            ctx.font = "600 20px 'Saira Condensed', sans-serif";
            ctx.textAlign = "center";
            ctx.fillText("DUGOUTIQ — YOUR SCOREBOOK JUST UPGRADED", W / 2, H - 28);
            resolve(c);
        };
        const img = new Image();
        img.onload = () => finish(img);
        img.onerror = () => finish(null);
        img.src = LOGO;
    });
    // Tall, branded box score — visitor (batting then pitching) then home.
    const drawBoxScoreCanvas = () => new Promise((resolve) => {
        const W = 1080, M = 40;
        const navy = "#1D2D5C", amber = "#F5C518", ink = "#1C2438", linec = "#E1E5EE";
        const headerH = 210;
        const aLU = game.lineup.away, hLU = game.lineup.home;
        const aP = game.pitchers.away, hP = game.pitchers.home;
        const innN = Math.max(game.linescore.length, 1);
        const battH = (n) => 142 + 40 * n;
        const lsH = 34 + 2 * 38 + 28;
        const H = headerH + 36 + lsH +
            battH(aLU.length) + battH(aP.length) + battH(hLU.length) + battH(hP.length) + 760;
        const c = document.createElement("canvas");
        c.width = W;
        c.height = H;
        const ctx = c.getContext("2d");
        const finish = (logoImg) => {
            ctx.fillStyle = "#FFFFFF";
            ctx.fillRect(0, 0, W, H);
            ctx.fillStyle = navy;
            ctx.fillRect(0, 0, W, headerH);
            ctx.fillStyle = amber;
            ctx.fillRect(0, headerH, W, 6);
            if (logoImg) {
                const lw = 150, lh = (logoImg.height / logoImg.width) * lw;
                ctx.drawImage(logoImg, 40, 40, lw, lh);
            }
            ctx.textAlign = "left";
            ctx.fillStyle = amber;
            ctx.font = "700 30px 'Saira Condensed', sans-serif";
            ctx.fillText("OFFICIAL BOX SCORE", 210, 72);
            ctx.fillStyle = "#FFFFFF";
            ctx.font = "700 42px 'Saira Condensed', sans-serif";
            ctx.fillText(`${teams.away.name}  ${totals("away")} — ${totals("home")}  ${teams.home.name}`, 210, 118);
            ctx.fillStyle = "#A9C5E8";
            ctx.font = "400 24px 'Saira Condensed', sans-serif";
            const dstr = (game.date ? new Date(game.date + "T00:00:00") : new Date()).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
            ctx.fillText(`${game.over ? "Final" : "Live"}  ·  ${dstr}`, 210, 158);
            let y = headerH + 36;
            // linescore
            const lsNameW = 170;
            const lsCols = [];
            for (let i = 1; i <= innN; i++)
                lsCols.push(String(i));
            lsCols.push("R", "H", "E");
            const lsCW = (W - 2 * M - lsNameW) / lsCols.length;
            ctx.fillStyle = navy;
            ctx.fillRect(M, y, W - 2 * M, 34);
            ctx.textAlign = "center";
            ctx.font = "700 18px 'Saira Condensed', sans-serif";
            lsCols.forEach((cn, i) => {
                ctx.fillStyle = (cn === "R" || cn === "H" || cn === "E") ? amber : "#FFFFFF";
                ctx.fillText(cn, M + lsNameW + lsCW * i + lsCW / 2, y + 22);
            });
            y += 34;
            const lsRow = (nm, side) => {
                ctx.textAlign = "left";
                ctx.fillStyle = ink;
                ctx.font = "700 20px 'Saira Condensed', sans-serif";
                ctx.fillText(nm.toUpperCase().slice(0, 16), M + 10, y + 25);
                ctx.textAlign = "center";
                for (let i = 0; i < innN; i++) {
                    const cell = game.linescore[i] || {};
                    const v = cell[side];
                    const disp = side === "home" && cell.homeX ? "X" : v == null ? "-" : String(v);
                    ctx.font = "400 19px 'Saira Condensed', sans-serif";
                    ctx.fillStyle = ink;
                    ctx.fillText(disp, M + lsNameW + lsCW * i + lsCW / 2, y + 25);
                }
                [totals(side), game.hits[side], game.errors[side]].forEach((v, j) => {
                    ctx.font = "700 20px 'Saira Condensed', sans-serif";
                    ctx.fillStyle = navy;
                    ctx.fillText(String(v), M + lsNameW + lsCW * (innN + j) + lsCW / 2, y + 25);
                });
                ctx.strokeStyle = linec;
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(M, y + 37);
                ctx.lineTo(W - M, y + 37);
                ctx.stroke();
                y += 38;
            };
            lsRow(teams.away.name, "away");
            lsRow(teams.home.name, "home");
            y += 28;
            const nameW = 360;
            const drawTable = (title, cols, rows, totalsRow) => {
                ctx.textAlign = "left";
                ctx.fillStyle = navy;
                ctx.font = "700 24px 'Saira Condensed', sans-serif";
                ctx.fillText(title, M, y + 22);
                y += 34;
                const cw = (W - 2 * M - nameW) / cols.length;
                ctx.fillStyle = navy;
                ctx.fillRect(M, y, W - 2 * M, 36);
                ctx.textAlign = "center";
                ctx.font = "700 19px 'Saira Condensed', sans-serif";
                ctx.fillStyle = "#FFFFFF";
                cols.forEach((cn, i) => ctx.fillText(cn, M + nameW + cw * i + cw / 2, y + 24));
                y += 36;
                rows.forEach((r) => {
                    ctx.textAlign = "left";
                    ctx.fillStyle = ink;
                    ctx.font = "400 23px 'Saira Condensed', sans-serif";
                    ctx.fillText(String(r.label).slice(0, 26), M + 10, y + 27);
                    ctx.textAlign = "center";
                    ctx.font = "400 22px 'Saira Condensed', sans-serif";
                    r.vals.forEach((v, i) => ctx.fillText(String(v), M + nameW + cw * i + cw / 2, y + 27));
                    ctx.strokeStyle = linec;
                    ctx.lineWidth = 1;
                    ctx.beginPath();
                    ctx.moveTo(M, y + 40);
                    ctx.lineTo(W - M, y + 40);
                    ctx.stroke();
                    y += 40;
                });
                ctx.textAlign = "left";
                ctx.fillStyle = navy;
                ctx.font = "700 23px 'Saira Condensed', sans-serif";
                ctx.fillText("Totals", M + 10, y + 27);
                ctx.textAlign = "center";
                ctx.font = "700 22px 'Saira Condensed', sans-serif";
                totalsRow.forEach((v, i) => ctx.fillText(String(v), M + nameW + cw * i + cw / 2, y + 27));
                y += 50;
            };
            const posLabel = (p) => {
                const h = Array.isArray(p.posHist) && p.posHist.length ? p.posHist : (p.pos ? [p.pos] : []);
                return h.join("-");
            };
            // A slot can hold several players over a game. Show the starter, then
            // everyone who replaced him indented beneath (MLB box score style) —
            // each keeps his own line, nobody's at-bats disappear.
            const battingRows = (lineup, side) => {
                const subs = (game.subs && game.subs[side]) || [];
                const out = [];
                lineup.forEach((p, i) => {
                    const s = game.stats[side][i] || { ab: 0, r: 0, h: 0, rbi: 0, bb: 0, k: 0 };
                    // everyone who held this spot, in the order they batted:
                    // the starter first, then each replacement
                    const held = subs.filter((x) => x.slot === i)
                        .map((x) => ({ name: x.name, num: x.num, pos: x.pos, v: [x.ab || 0, x.r || 0, x.h || 0, x.rbi || 0, x.bb || 0, x.k || 0] }))
                        .concat([{ name: p.name, num: p.num, pos: posLabel(p), v: [s.ab, s.r, s.h, s.rbi, s.bb, s.k] }]);
                    held.forEach((h, k) => {
                        const hn = h.num ? `#${h.num} ` : "";
                        const lead = k === 0 ? "" : "  \u21B3 "; // starter flush, replacements indented
                        out.push({ label: `${lead}${hn}${h.name}${h.pos ? `  ${h.pos}` : ""}`, vals: h.v });
                    });
                });
                return out;
            };
            const battingTot = (side, n) => {
                const t = [0, 0, 0, 0, 0, 0];
                // players who were replaced still batted — count them
                ((game.subs && game.subs[side]) || []).forEach((x) => {
                    t[0] += x.ab || 0; t[1] += x.r || 0; t[2] += x.h || 0;
                    t[3] += x.rbi || 0; t[4] += x.bb || 0; t[5] += x.k || 0;
                });
                for (let i = 0; i < n; i++) {
                    const s = game.stats[side][i] || {};
                    t[0] += s.ab || 0;
                    t[1] += s.r || 0;
                    t[2] += s.h || 0;
                    t[3] += s.rbi || 0;
                    t[4] += s.bb || 0;
                    t[5] += s.k || 0;
                }
                return t;
            };
            const pitchingRows = (arr) => arr.map((p) => ({
                label: pLabel(p), vals: [ipDisplay(p.outs), p.h, p.r, Math.max(0, p.r - (p.uer || 0)), p.bb, p.k, p.hr],
            }));
            const pitchingTot = (arr) => {
                let o = 0, h = 0, r = 0, er = 0, bb = 0, k = 0, hr = 0;
                arr.forEach((p) => { o += p.outs; h += p.h; r += p.r; er += Math.max(0, p.r - (p.uer || 0)); bb += p.bb; k += p.k; hr += p.hr; });
                return [ipDisplay(o), h, r, er, bb, k, hr];
            };
            const BAT = ["AB", "R", "H", "RBI", "BB", "SO"];
            const PIT = ["IP", "H", "R", "ER", "BB", "SO", "HR"];
            const noteCat = (players, label, alwaysCount) => {
                const parts = players
                    .filter((p) => p.n > 0)
                    .map((p) => (p.n > 1 || alwaysCount ? `${p.name} ${p.n}` : p.name));
                return parts.length ? `${label}: ${parts.join(", ")}` : "";
            };
            // errors charged to this team's fielders, plus passed balls
            const defenseNotes = (side) => {
                const lines = [];
                const errs = (game.errLog || []).filter((e) => e.side === side);
                if (errs.length) {
                    const tally = {};
                    errs.forEach((e) => {
                        const key = e.name || (e.pos ? `Position ${e.pos}` : "Unassigned");
                        tally[key] = (tally[key] || 0) + 1;
                    });
                    lines.push(`E: ${Object.entries(tally).map(([k, v]) => (v > 1 ? `${k} ${v}` : k)).join(", ")}`);
                }
                const pb = (game.pb && game.pb[side]) || 0;
                if (pb) {
                    const c = ((game.lineup && game.lineup[side]) || []).find((p) => p.pos === "C");
                    lines.push(`PB: ${c ? c.name : "Catcher"}${pb > 1 ? ` ${pb}` : ""}`);
                }
                return lines;
            };
            const battingNotes = (lineup, side) => {
                const col = (key) => lineup.map((p, i) => ({ name: p.name, n: (game.stats[side][i] || {})[key] || 0 }));
                const tb = lineup.map((p, i) => {
                    const s = game.stats[side][i] || {};
                    return { name: p.name, n: (s.h || 0) + (s.x2b || 0) + 2 * (s.x3b || 0) + 3 * (s.xhr || 0) };
                });
                return [
                    noteCat(col("x2b"), "2B"),
                    noteCat(col("x3b"), "3B"),
                    noteCat(col("xhr"), "HR"),
                    noteCat(tb, "TB", true),
                    noteCat(col("sac"), "SAC"),
                    noteCat(col("hbp"), "HBP"),
                ].filter(Boolean);
            };
            const pitchingNotes = (arr) => {
                const ps = arr.filter((p) => (p.pitches || 0) > 0).map((p) => `${p.name} ${p.pitches || 0}-${p.strikes || 0}`);
                const bf = arr.filter((p) => (p.bf || 0) > 0).map((p) => `${p.name} ${p.bf || 0}`);
                const wps = arr.filter((p) => (p.wp || 0) > 0).map((p) => (p.wp > 1 ? `${p.name} ${p.wp}` : p.name));
                const lines = [];
                if (ps.length)
                    lines.push(`P-S: ${ps.join(", ")}`);
                if (bf.length)
                    lines.push(`BF: ${bf.join(", ")}`);
                if (wps.length)
                    lines.push(`WP: ${wps.join(", ")}`);
                return lines;
            };
            const drawNotes = (lines) => {
                if (!lines.length) {
                    y += 8;
                    return;
                }
                ctx.textAlign = "left";
                ctx.font = "400 19px 'Saira Condensed', sans-serif";
                ctx.fillStyle = "#5A6478";
                const maxW = W - 2 * M;
                lines.forEach((line) => {
                    const words = line.split(" ");
                    let cur = "";
                    const flush = () => { ctx.fillText(cur, M, y + 15); y += 24; cur = ""; };
                    words.forEach((w) => {
                        const t = cur ? cur + " " + w : w;
                        if (ctx.measureText(t).width > maxW) {
                            flush();
                            cur = w;
                        }
                        else
                            cur = t;
                    });
                    if (cur)
                        flush();
                });
                y += 12;
            };
            drawTable(`${teams.away.name.toUpperCase()} — BATTING`, BAT, battingRows(aLU, "away"), battingTot("away", aLU.length));
            drawNotes(battingNotes(aLU, "away").concat(defenseNotes("away")));
            drawTable(`${teams.away.name.toUpperCase()} — PITCHING`, PIT, pitchingRows(aP), pitchingTot(aP));
            drawNotes(pitchingNotes(aP));
            drawTable(`${teams.home.name.toUpperCase()} — BATTING`, BAT, battingRows(hLU, "home"), battingTot("home", hLU.length));
            drawNotes(battingNotes(hLU, "home").concat(defenseNotes("home")));
            drawTable(`${teams.home.name.toUpperCase()} — PITCHING`, PIT, pitchingRows(hP), pitchingTot(hP));
            drawNotes(pitchingNotes(hP));
            const footerTop = y + 6;
            ctx.fillStyle = navy;
            ctx.fillRect(0, footerTop, W, 70);
            ctx.fillStyle = amber;
            ctx.fillRect(0, footerTop, W, 4);
            ctx.textAlign = "left";
            ctx.fillStyle = "#FFFFFF";
            ctx.font = "700 22px 'Saira Condensed', sans-serif";
            ctx.fillText("DugoutIQ — Manage the Game", M, footerTop + 44);
            ctx.textAlign = "right";
            ctx.fillStyle = "#A9C5E8";
            ctx.font = "400 20px 'Saira Condensed', sans-serif";
            ctx.fillText("DugoutIQ.ca", W - M, footerTop + 44);
            const finalH = footerTop + 70;
            const out = document.createElement("canvas");
            out.width = W;
            out.height = finalH;
            out.getContext("2d").drawImage(c, 0, 0);
            resolve(out);
        };
        const img = new Image();
        img.onload = () => finish(img);
        img.onerror = () => finish(null);
        img.src = LOGO;
    });
    const shareScorebook = async (side) => {
        setBookChoose(false);
        try {
            const c = await drawScorebookCanvas(side);
            const dataUrl = c.toDataURL("image/png");
            const blob = await new Promise((res) => c.toBlob(res, "image/png"));
            const file = new File([blob], `dugoutiq-scorebook-${side}.png`, { type: "image/png" });
            const canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));
            setRecapPreview({
                dataUrl,
                canShare,
                title: `${teams[side].name} — scorebook page`,
                fname: `dugoutiq-scorebook-${side}.png`,
            });
        }
        catch (_a) {
            mutate((g) => (g.lastPlay = "Couldn't create the scorebook on this device"));
        }
    };
    const shareImageRecap = async () => {
        setShareOpen(false);
        try {
            const c = await drawRecapCanvas();
            const dataUrl = c.toDataURL("image/png");
            const blob = await new Promise((res) => c.toBlob(res, "image/png"));
            const file = new File([blob], "dugoutiq-recap.png", { type: "image/png" });
            const canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));
            setRecapPreview({ dataUrl, canShare });
        }
        catch (_a) {
            mutate((g) => (g.lastPlay = "Couldn't create the score graphic on this device"));
        }
    };
    const shareBoxScore = async () => {
        setShareOpen(false);
        try {
            const c = await drawBoxScoreCanvas();
            const dataUrl = c.toDataURL("image/png");
            const blob = await new Promise((res) => c.toBlob(res, "image/png"));
            const file = new File([blob], "dugoutiq-boxscore.png", { type: "image/png" });
            const canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));
            setRecapPreview({
                dataUrl,
                canShare,
                title: `${teams.away.name} ${totals("away")}, ${teams.home.name} ${totals("home")} — box score`,
                fname: "dugoutiq-boxscore.png",
            });
        }
        catch (_a) {
            mutate((g) => (g.lastPlay = "Couldn't create the box score on this device"));
        }
    };
    // BNS-style pitch count sheet as a printable image
    const drawPitchSheetCanvas = () => {
        const dv = (game.division || division) || "";
        const innCount = Math.min(Math.max(game.linescore.length, 7), 9);
        const W = 1600;
        const m = 60;
        const nameW = 300;
        const restW = 150;
        const innW = (W - m * 2 - nameW - restW) / innCount;
        const rowH = 44;
        const headH = 44;
        const blockGap = 46;
        const rowsFor = (side) => Math.max(game.pitchers[side].length, 6);
        const blockH = (side) => 34 + headH + rowsFor(side) * rowH;
        const blocksTop = 254; // below the header rows (teams, date/division, time/field)
        const refTop = blocksTop + blockH("home") + blockGap + blockH("away") + blockGap;
        const H = refTop + 300;
        const c = document.createElement("canvas");
        c.width = W;
        c.height = H;
        const ctx = c.getContext("2d");
        const ink = "#141414";
        const grid = "#444";
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = ink;
        ctx.textAlign = "center";
        ctx.font = "700 42px 'Saira Condensed', sans-serif";
        ctx.fillText("PITCH COUNT SHEET", W / 2, 78);
        ctx.fillStyle = ink;
        ctx.font = "600 26px 'Saira Condensed', sans-serif";
        // Two columns: left grows right from the margin, right grows LEFT from
        // the margin, so a long club name can never run off the sheet.
        const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + "\u2026" : s);
        const rowL = (label, value, y) => {
            ctx.textAlign = "left";
            ctx.fillText(`${label}  ${value}`, m, y);
        };
        const rowR = (label, value, y) => {
            ctx.textAlign = "right";
            ctx.fillText(`${label}  ${value}`, W - m, y);
        };
        rowL("Home Team:", clip(teams.home.name, 28), 158);
        rowR("Visiting Team:", clip(teams.away.name, 28), 158);
        rowL("Game Date:", game.date || new Date().toISOString().slice(0, 10), 194);
        rowR("Division:", dv || "______", 194);
        rowL("Game Time:", gameTime || "__________", 230);
        rowR("Field:", clip(fieldName || "__________", 24), 230);
        ctx.textAlign = "left";
        const drawBlock = (side, top) => {
            ctx.textAlign = "left"; // drawBlock leaves textAlign centered — reset on entry
            ctx.font = "700 26px 'Saira Condensed', sans-serif";
            ctx.fillStyle = ink;
            ctx.fillText(side === "home" ? "HOME TEAM" : "VISITING TEAM", m, top + 24);
            const t0 = top + 34;
            const rows = rowsFor(side);
            const cols = [nameW];
            for (let i = 0; i < innCount; i++)
                cols.push(innW);
            cols.push(restW);
            // grid
            ctx.strokeStyle = grid;
            ctx.lineWidth = 1.5;
            let x = m;
            const tableW = W - m * 2;
            const tableH = headH + rows * rowH;
            ctx.strokeRect(m, t0, tableW, tableH);
            cols.slice(0, -1).forEach((w) => {
                x += w;
                ctx.beginPath();
                ctx.moveTo(x, t0);
                ctx.lineTo(x, t0 + tableH);
                ctx.stroke();
            });
            for (let r = 0; r <= rows; r++) {
                const y = t0 + headH + r * rowH;
                if (r < rows) {
                    ctx.beginPath();
                    ctx.moveTo(m, y);
                    ctx.lineTo(m + tableW, y);
                    ctx.stroke();
                }
            }
            // header labels
            ctx.font = "700 22px 'Saira Condensed', sans-serif";
            ctx.fillStyle = ink;
            ctx.textAlign = "left";
            ctx.fillText("Pitcher", m + 12, t0 + 30);
            ctx.textAlign = "center";
            for (let i = 0; i < innCount; i++) {
                const label = i < 7 ? String(i + 1) : `Extra (${i + 1})`;
                ctx.fillText(label, m + nameW + innW * i + innW / 2, t0 + 30);
            }
            ctx.fillText("Days Rest", m + tableW - restW / 2, t0 + 30);
            // rows
            game.pitchers[side].forEach((pp, r) => {
                const yTxt = t0 + headH + r * rowH + 30;
                const row = pitchSheetRow(pp, innCount);
                ctx.textAlign = "left";
                ctx.font = "600 22px 'Saira Condensed', sans-serif";
                ctx.fillText((pp.num ? `#${pp.num} ${pp.name}` : pp.name).slice(0, 24), m + 12, yTxt);
                ctx.textAlign = "center";
                ctx.font = "500 22px 'Saira Condensed', sans-serif";
                for (let i = 0; i < innCount; i++) {
                    const txt = sheetCellText(pp, row, i);
                    if (txt)
                        ctx.fillText(txt, m + nameW + innW * i + innW / 2, yTxt);
                }
                const rest = dv ? String(daysRestFor(dv, creditedOf(pp))) : "";
                if (rest)
                    ctx.fillText(rest, m + tableW - restW / 2, yTxt);
            });
        };
        const homeTop = blocksTop;
        drawBlock("home", homeTop);
        drawBlock("away", homeTop + blockH("home") + blockGap);
        // reference table — only the rule set the current division belongs to,
        // so the sheet shows relevant thresholds rather than all 17 divisions.
        const rTop = refTop;
        const rCols = [150, 145, 145, 145, 145, 145, 100];
        const rW = rCols.reduce((a, b) => a + b, 0);
        const rRowH = 36;
        const heads = ["Division", "No Rest", "1 Day Rest", "2 Days Rest", "3 Days Rest", "4 Days Rest", "Max"];
        ctx.strokeStyle = grid;
        const grp = DIVISION_GROUPS.find((g) => g.keys.includes(dv));
        const divs = grp ? grp.keys : DIVISION_GROUPS[0].keys;
        ctx.strokeRect(m, rTop, rW, rRowH * (divs.length + 1));
        let rx = m;
        rCols.slice(0, -1).forEach((w) => {
            rx += w;
            ctx.beginPath();
            ctx.moveTo(rx, rTop);
            ctx.lineTo(rx, rTop + rRowH * (divs.length + 1));
            ctx.stroke();
        });
        ctx.textAlign = "center";
        ctx.font = "700 19px 'Saira Condensed', sans-serif";
        ctx.fillStyle = ink;
        heads.forEach((h, i) => {
            const cx = m + rCols.slice(0, i).reduce((a, b) => a + b, 0) + rCols[i] / 2;
            ctx.fillText(h, cx, rTop + 25);
        });
        divs.forEach((d, r) => {
            const y0 = rTop + rRowH * (r + 1);
            if (d === dv) {
                ctx.fillStyle = "rgba(43,90,160,.15)";
                ctx.fillRect(m + 1, y0 + 1, rW - 2, rRowH - 2);
            }
            ctx.beginPath();
            ctx.moveTo(m, y0);
            ctx.lineTo(m + rW, y0);
            ctx.stroke();
            const t = PITCH_DIVISIONS[d];
            const vals = [d, `1 - ${t[0]}`, `${t[0] + 1} - ${t[1]}`, `${t[1] + 1} - ${t[2]}`, `${t[2] + 1} - ${t[3]}`, `${t[3] + 1} - ${t[4]}`, String(t[4])];
            ctx.fillStyle = ink;
            ctx.font = d === dv ? "700 19px 'Saira Condensed', sans-serif" : "500 19px 'Saira Condensed', sans-serif";
            vals.forEach((v, i) => {
                const cx = m + rCols.slice(0, i).reduce((a, b) => a + b, 0) + rCols[i] / 2;
                ctx.fillText(v, cx, y0 + 25);
            });
        });
        // signatures
        const sx = m + rW + 60;
        const sw = W - m - sx;
        ctx.textAlign = "left";
        ctx.font = "600 24px 'Saira Condensed', sans-serif";
        ctx.fillStyle = ink;
        ctx.fillText("Home Coach Signature:", sx, rTop + 60);
        ctx.beginPath();
        ctx.moveTo(sx, rTop + 90);
        ctx.lineTo(sx + sw, rTop + 90);
        ctx.stroke();
        ctx.fillText("Visiting Coach Signature:", sx, rTop + 150);
        ctx.beginPath();
        ctx.moveTo(sx, rTop + 180);
        ctx.lineTo(sx + sw, rTop + 180);
        ctx.stroke();
        return c;
    };
    // Lineup card image — the classic two-column "System 17" layout: numbered
    // batting order (No. / Name / Pos) on the left, subs on the right, notes box.
    // Filled fields render in the app's own condensed face for legibility.
    const drawLineupCardCanvas = (side) => {
        const lineup = game.lineup[side] || [];
        const subs = (game.subs && game.subs[side]) || [];
        const teamName = teams[side].name || (side === "away" ? "Visitors" : "Home");
        const oppName = teams[side === "away" ? "home" : "away"].name || "";
        const STARTER_ROWS = Math.max(lineup.length, 15);
        const SUB_ROWS = Math.max(subs.length, 8);
        const W = 1100;
        const m = 46;
        const rowH = 56;
        const headerH = 300;
        const colGap = 40;
        const leftW = (W - m * 2) * 0.56;
        const rightX = m + leftW + colGap;
        const rightW = W - m - rightX;
        const H = headerH + STARTER_ROWS * rowH + 80;
        const c = document.createElement("canvas");
        c.width = W;
        c.height = H;
        const ctx = c.getContext("2d");
        const ink = "#141414";
        const grid = "#555";
        const shade = "#ECECEC";
        const block = "'Saira Condensed', sans-serif";
        // Filled fields use a PRINT handwriting face (not script), so the card
        // reads like a neatly filled paper lineup card. Patrick Hand ships a
        // single weight, so the weight drawn always matches the weight loaded —
        // the mismatch that silently broke the handwriting the first time.
        const haveHand = (() => { try { return document.fonts && document.fonts.check && document.fonts.check("36px 'Patrick Hand'"); } catch (_c) { return false; } })();
        const hand = haveHand ? "'Patrick Hand', " + block : block;
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, W, H);

        // --- header: brand + title ---
        ctx.fillStyle = ink;
        ctx.textAlign = "left";
        ctx.font = `800 30px ${block}`;
        ctx.fillText("DugoutIQ", m, 56);
        ctx.font = `600 20px ${block}`;
        ctx.fillStyle = "#C1440E";
        ctx.fillText("MANAGE THE GAME", m, 82);
        ctx.fillStyle = ink;
        ctx.textAlign = "right";
        ctx.font = `800 62px ${block}`;
        ctx.fillText("LINE-UP", W - m, 74);

        // --- info band: team / opponent / date ---
        const bandY = 110;
        const bandH = 192; // three rows: teams, coaches, date/notes
        ctx.strokeStyle = grid;
        ctx.lineWidth = 2;
        ctx.strokeRect(m, bandY, W - m * 2, bandH);
        const bandR = bandH / 3;
        ctx.beginPath();
        ctx.moveTo(m, bandY + bandR);
        ctx.lineTo(W - m, bandY + bandR);
        ctx.moveTo(m, bandY + bandR * 2);
        ctx.lineTo(W - m, bandY + bandR * 2);
        ctx.moveTo(W / 2, bandY);
        ctx.lineTo(W / 2, bandY + bandH);
        ctx.stroke();
        const label = (t, x, y) => { ctx.textAlign = "left"; ctx.fillStyle = "#666"; ctx.font = `600 16px ${block}`; ctx.fillText(t, x + 10, y + 22); };
        const handwrite = (t, x, y, size, maxW) => {
            ctx.textAlign = "left";
            ctx.fillStyle = "#1B3A6B";
            ctx.font = `${size}px ${hand}`;
            let s = t || "";
            while (s && ctx.measureText(s).width > maxW)
                s = s.slice(0, -1);
            ctx.fillText(s, x + 12, y + Math.round(size * 1.25) + 8);
        };
        const oppSide = side === "away" ? "home" : "away";
        label("OUR TEAM", m, bandY);
        handwrite(teamName, m, bandY, 34, W / 2 - m - 24);
        label("OPPOSING TEAM", W / 2, bandY);
        handwrite(oppName, W / 2, bandY, 34, W / 2 - m - 24);
        label("COACH", m, bandY + bandR);
        handwrite((teams[side] && teams[side].coach) || "", m, bandY + bandR, 32, W / 2 - m - 24);
        label("COACH", W / 2, bandY + bandR);
        handwrite((teams[oppSide] && teams[oppSide].coach) || "", W / 2, bandY + bandR, 32, W / 2 - m - 24);
        label("DATE", m, bandY + bandR * 2);
        handwrite(game.date || new Date().toISOString().slice(0, 10), m, bandY + bandR * 2, 30, W / 2 - m - 24);
        label("GAME NOTES", W / 2, bandY + bandR * 2);

        // --- column headers ---
        const colTop = bandY + bandH + 26;
        const drawColHead = (x, w, numLbl, nameLbl, posLbl) => {
            ctx.fillStyle = shade;
            ctx.fillRect(x, colTop, w, 46);
            ctx.strokeStyle = grid;
            ctx.strokeRect(x, colTop, w, 46);
            ctx.fillStyle = ink;
            ctx.textAlign = "center";
            ctx.font = `700 22px ${block}`;
            ctx.fillText(numLbl, x + 46, colTop + 31);
            ctx.textAlign = "left";
            ctx.fillText(nameLbl, x + 92, colTop + 31);
            if (posLbl) {
                ctx.textAlign = "center";
                ctx.fillText(posLbl, x + w - 34, colTop + 31);
            }
        };
        drawColHead(m, leftW, "NO.", "STARTERS", "POS");
        drawColHead(rightX, rightW, "NO.", "SUBSTITUTES", "");

        // --- rows ---
        const numColW = 78;
        const posColW = 68;
        const drawRows = (x, w, rows, data, withPos) => {
            const bodyTop = colTop + 46;
            for (let i = 0; i < rows; i++) {
                const y = bodyTop + i * rowH;
                ctx.strokeStyle = grid;
                ctx.lineWidth = 1.5;
                ctx.strokeRect(x, y, w, rowH);
                // number cell divider
                ctx.beginPath();
                ctx.moveTo(x + numColW, y);
                ctx.lineTo(x + numColW, y + rowH);
                if (withPos) {
                    ctx.moveTo(x + w - posColW, y);
                    ctx.lineTo(x + w - posColW, y + rowH);
                }
                ctx.stroke();
                // row index
                ctx.fillStyle = "#222";
                ctx.textAlign = "center";
                ctx.font = `700 24px ${block}`;
                ctx.fillText(String(i + 1), x + numColW / 2, y + rowH / 2 + 9);
                const p = data[i];
                if (p) {
                    ctx.fillStyle = "#1B3A6B";
                    // jersey number (handwritten)
                    if (p.num != null && String(p.num).trim()) {
                        ctx.textAlign = "center";
                        ctx.font = `34px ${hand}`;
                        ctx.fillText(String(p.num).trim(), x + numColW + 34, y + rowH / 2 + 12);
                    }
                    // name (handwritten)
                    ctx.textAlign = "left";
                    ctx.font = `36px ${hand}`;
                    const nameX = x + numColW + 74;
                    const nameMax = (withPos ? x + w - posColW : x + w) - nameX - 10;
                    let nm = p.name || "";
                    while (nm && ctx.measureText(nm).width > nameMax)
                        nm = nm.slice(0, -1);
                    ctx.fillText(nm, nameX, y + rowH / 2 + 12);
                    // position (handwritten)
                    if (withPos && p.pos) {
                        ctx.textAlign = "center";
                        ctx.font = `30px ${hand}`;
                        ctx.fillText(p.pos, x + w - posColW / 2, y + rowH / 2 + 11);
                    }
                }
            }
        };
        drawRows(m, leftW, STARTER_ROWS, lineup, true);
        drawRows(rightX, Math.min(rightW, W - rightX - m), SUB_ROWS, subs, false);

        // --- game notes box under the subs column ---
        const notesTop = colTop + 46 + SUB_ROWS * rowH + 20;
        const notesBottom = colTop + 46 + STARTER_ROWS * rowH;
        if (notesBottom - notesTop > 60) {
            ctx.strokeStyle = grid;
            ctx.lineWidth = 2;
            ctx.strokeRect(rightX, notesTop, rightW, notesBottom - notesTop);
            ctx.fillStyle = "#666";
            ctx.textAlign = "left";
            ctx.font = `600 16px ${block}`;
            ctx.fillText("GAME NOTES", rightX + 12, notesTop + 24);
        }

        // --- footer ---
        ctx.fillStyle = "#999";
        ctx.textAlign = "center";
        ctx.font = `500 16px ${block}`;
        ctx.fillText("app.dugoutiq.ca", W / 2, H - 24);
        return c;
    };
    const shareLineupCard = async (side) => {
        setLineupCardSide(null);
        try {
            // make sure the handwriting font is ready before the canvas draws,
            // or the first render silently falls back to a default face
            // Patrick Hand is only ever used on canvas, so the browser won't fetch
            // it on its own — load it explicitly at the size/weight actually drawn.
            try {
                if (document.fonts && document.fonts.load)
                    await document.fonts.load("36px 'Patrick Hand'").catch(() => { });
                if (document.fonts && document.fonts.ready)
                    await document.fonts.ready;
            }
            catch (_f) { }
            const c = drawLineupCardCanvas(side);
            const dataUrl = c.toDataURL("image/png");
            const blob = await new Promise((res) => c.toBlob(res, "image/png"));
            const file = new File([blob], "dugoutiq-lineup.png", { type: "image/png" });
            const canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));
            setRecapPreview({
                dataUrl,
                canShare,
                title: `${teams[side].name} — lineup card`,
                fname: "dugoutiq-lineup.png",
            });
        }
        catch (_a) {
            mutate((g) => (g.lastPlay = "Couldn't build the lineup card"));
        }
    };
    const sharePitchSheet = async () => {
        setSheetOpen(false);
        try {
            const c = drawPitchSheetCanvas();
            const dataUrl = c.toDataURL("image/png");
            const blob = await new Promise((res) => c.toBlob(res, "image/png"));
            const file = new File([blob], "dugoutiq-pitchcount.png", { type: "image/png" });
            const canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));
            setRecapPreview({
                dataUrl,
                canShare,
                title: `${teams.home.name} vs ${teams.away.name} — pitch count sheet`,
                fname: "dugoutiq-pitchcount.png",
            });
        }
        catch (_a) {
            mutate((g) => (g.lastPlay = "Couldn't create the pitch count sheet on this device"));
        }
    };
    const shareRecapFile = async () => {
        if (!recapPreview)
            return;
        try {
            const blob = await (await fetch(recapPreview.dataUrl)).blob();
            const file = new File([blob], (recapPreview && recapPreview.fname) || "dugoutiq-recap.png", { type: "image/png" });
            await navigator.share({
                files: [file],
                title: `${teams.away.name} ${totals("away")}, ${teams.home.name} ${totals("home")} — DugoutIQ`,
            });
            setRecapPreview(null);
            mutate((g) => (g.lastPlay = "Score graphic shared"));
        }
        catch (err) {
            if (err && err.name === "AbortError")
                return; // user closed the share sheet
            mutate((g) => (g.lastPlay = "Sharing failed — long-press the image to save it instead"));
        }
    };
    const downloadRecapFile = () => {
        if (!recapPreview)
            return;
        const a = document.createElement("a");
        a.href = recapPreview.dataUrl;
        a.download = (recapPreview && recapPreview.fname) || "dugoutiq-recap.png";
        document.body.appendChild(a);
        a.click();
        a.remove();
        mutate((g) => (g.lastPlay = "Saved to your Downloads folder (Files app on iPhone)"));
    };
    const shareRecap = async () => {
        setShareOpen(false);
        const text = buildRecap();
        const title = `${teams.away.name} ${totals("away")}, ${teams.home.name} ${totals("home")} — DugoutIQ`;
        if (navigator.share) {
            try {
                await navigator.share({ title, text });
                mutate((g) => (g.lastPlay = "Recap shared"));
                return;
            }
            catch (err) {
                if (err && err.name === "AbortError")
                    return; // user closed the share sheet
            }
        }
        try {
            await navigator.clipboard.writeText(text);
            mutate((g) => (g.lastPlay = "Recap copied — paste into any message"));
        }
        catch (_a) {
            mutate((g) => (g.lastPlay = "Sharing isn't available on this device"));
        }
    };
    /* ---------------- small components ---------------- */
    // Team name that shrinks to fit its fixed-width box. Measures the rendered
    // text against the container and scales the font down (never up past the CSS
    // size) so a long name never stretches the scoreboard cell.
    const FitName = ({ name }) => {
        const ref = useRef(null);
        const [scale, setScale] = useState(1);
        useLayoutEffect(() => {
            const el = ref.current;
            if (!el)
                return;
            const parent = el.parentElement;
            if (!parent)
                return;
            el.style.transform = "scale(1)";
            const avail = parent.clientWidth;
            const needed = el.scrollWidth;
            const s = needed > 0 && avail > 0 ? Math.min(1, avail / needed) : 1;
            setScale(s < 0.5 ? 0.5 : s);
        }, [name]);
        return React.createElement("span", { ref, className: "fit-name", style: { transform: `scale(${scale})` } }, name);
    };
    const Lamp = ({ on, color, mini }) => (React.createElement("span", { className: `lamp ${mini ? "mini" : ""} ${on ? "on " + color : ""}`, "aria-hidden": "true" }));
    // Game Day interface. The scoring, saving, relay and report handlers stay in DugoutScorecard.
    const [gdMenu, gdSetMenu] = useState("");
    const [gdTab, gdSetTab] = useState(0);
    const [gdLarge, gdSetLarge] = useState(false);
    const [gdNight, gdSetNight] = useState(()=>{try{return localStorage.getItem("dugoutiq-night-v1")==="1"}catch{return false}});
    useEffect(()=>{document.documentElement.dataset.mode=gdNight?"night":"day";try{localStorage.setItem("dugoutiq-night-v1",gdNight?"1":"0")}catch{}},[gdNight]);
    useEffect(()=>{gdSetMenu(""); gdSetTab(0);gdSetLarge(false)},[phase,game?.id]);
    useEffect(()=>{if(!gdMenu)return; const close=e=>{if(e.key==="Escape")gdSetMenu("")};window.addEventListener("keydown",close);return ()=>window.removeEventListener("keydown",close)},[gdMenu]);
    const gdEl=React.createElement;
    const gdIcon=(name,size=19)=>gdEl("svg",{width:size,height:size,viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",strokeWidth:name==="dots"?4:1.9,strokeLinecap:"round",strokeLinejoin:"round","aria-hidden":true},gdEl("path",{d:GD_PATHS[name]}));
    const gdBtn=(txt,fn,cls="",ic="",disabled=false,title="")=>gdEl("button",{type:"button",className:"u-btn "+cls,onClick:fn,disabled,title:title||undefined,"aria-label":title||undefined},ic&&gdIcon(ic),txt);
    const gdHome=()=>{                        setFxSheet(null); setTeamForm(null);
                        if (phase !== "setup") setPhase("setup");
                        setHomeMode(true);
                        try { localStorage.setItem("dugoutiq-home-v1", "1"); } catch (_a) { }
                        // If this game belongs to one of your clubs, Home means that
                        // club's page — not the top menu two taps away from it.
                        const mineNow = teams2.filter((x) => x.isMine);
                        const own = mineNow.find((x) => lcName(x.name) === lcName(teams.away.name)
                            || lcName(x.name) === lcName(teams.home.name));
                        setTeamPage(own ? own.id : null);
                        if (own) setTeamTab("schedule");
    };
    const fanPanel = useRef(null), fanFrame = useRef(null);
    const showFans = () => {
        setLiveOpen(false); setShareOpen(false);
        gdSetMenu("fans");
    };
    const sendFanView = () => {
        const view=fanFrame.current?.contentWindow;
        if (view && game && typeof view.showGamePreview==="function") {
            const snap=buildLiveSnap();
            view.showGamePreview(snap);
        }
    };
    useEffect(()=>{
        if(gdMenu!=="fans" || !fanPanel.current) return;
        const panel=fanPanel.current;
        panel.showModal();
        const hist=window.history;
        let pushed=false;
        const leave=()=>{pushed=false;gdSetMenu("")};
        try{
            hist.pushState({gdSpectator:true},"",location.href);
            pushed=true;
            window.addEventListener("popstate",leave);
        }catch{}
        return ()=>{
            window.removeEventListener("popstate",leave);
            panel.close();
            if(pushed&&hist.state?.gdSpectator)hist.back();
        };
    },[gdMenu]);
    useEffect(()=>{if(gdMenu==="fans") sendFanView()},[gdMenu,game,teams,liveVideo]);
    // Pre-game workspace. These controls use the same lineup, rules and import
    // handlers as the team hub and the scorer.
    const [setupSide,chooseSetupSide]=useState("away");
    const [setupDetails,showSetupDetails]=useState(true);
    const [setupRules,toggleSetupRules]=useState(false);
    const [setupStyle,toggleSetupStyle]=useState(false);
    const inSetup=licensed && phase==="setup" && !homeMode;
    useEffect(()=>{
        if(!inSetup)return;
        chooseSetupSide("away");showSetupDetails(true);
        toggleSetupRules(false);toggleSetupStyle(false);setSetupMsg("");
        window.scrollTo(0,0);
    },[inSetup]);
    useEffect(()=>{
        if(!setupMsg)return;
        const t=setTimeout(()=>setSetupMsg(""),5200);
        return ()=>clearTimeout(t);
    },[setupMsg]);
    const setupLayout=useRef(null);
    const resetSetupScroll=()=>{
        const grid=setupLayout.current;
        if(!grid||!window.matchMedia("(max-width: 760px)").matches)return;
        const header=grid.closest(".shell")?.querySelector(".u-header");
        const offset=(header?.offsetHeight||57)+grid.previousElementSibling.offsetHeight+14;
        if(grid.getBoundingClientRect().top<offset)
            window.scrollBy(0,grid.getBoundingClientRect().top-offset);
    };
    const startSetupGame=()=>{
        if(game){setConfirmNew(true);return}
        playBall();window.scrollTo(0,0);
    };
    const gdSetup=()=>{
        const h=gdEl, ico=gdIcon, btn=gdBtn, side=setupSide, team=teams[side], both=["away","home"];
        const label=sd=>sd==="away"?"Away":"Home";
        const name=sd=>teams[sd].name.trim()||label(sd);
        const changeSide=sd=>{
            resetSetupScroll();
            if(sd!==side)toggleSetupStyle(false);
            chooseSetupSide(sd);showSetupDetails(false);
        };
        const setCoach=coach=>setTeams(t=>({...t,[side]:{...t[side],coach}}));
        const chooseDivision=dv=>{
            setDivision(dv);
            setNoWalk({away:dv==="12U Girls",home:dv==="12U Girls"});
            if(dv&&PITCH_DIVISIONS[dv])setPitchLimit(PITCH_DIVISIONS[dv][4]);
        };
        const setStarter=(sd,v)=>{
            const index=v===""?-1:Number(v);
            setTeams(t=>{
                const lu=t[sd].lineup;
                const previous=lu.findIndex(pl=>pl.pos==="P");
                const oldPos=lu[index]?.pos||"";
                const lineup=lu.map((pl,i)=>i===index?{...pl,pos:"P"}:pl.pos==="P"?{...pl,pos:i===previous&&oldPos!=="P"?oldPos:""}:pl);
                return {...t,[sd]:{...t[sd],lineup}};
            });
        };
        const mark=(sd,small=false)=>{
            const t=teams[sd];
            return t.logo?h("img",{className:"gs-mark",src:t.logo,alt:""}):
                h("span",{className:"gs-mark gs-initial",style:{background:teamColor(sd)}},autoAbbr(name(sd)).slice(0,small?2:3).toUpperCase());
        };
        const club=sd=>h("button",{type:"button",className:"gs-club gs-"+sd,onClick:()=>changeSide(sd),"aria-label":"Edit "+label(sd)+" lineup for "+name(sd)},
            mark(sd),h("div",null,h("small",null,label(sd)),h("strong",null,name(sd)),h("span",null,teams[sd].lineup.length+" batters")));
        const field=(caption,node,cls="")=>h("label",{className:"gs-field "+cls},h("span",null,caption),node);
        const input=(value,set,props={})=>h("input",{className:"dg-in",value:value??"",onChange:e=>set(e.target.value),...props});
        const option=(v,title)=>h("option",{key:String(v),value:v},title);
        const select=(value,set,opts,aria)=>h("select",{className:"dg-sel",value,onChange:e=>set(e.target.value),"aria-label":aria},opts.map(([v,title])=>option(v,title)));
        const heading=(icon,title,tail)=>h("div",{className:"gs-heading"},ico(icon,20),h("h2",null,title),tail);
        const tab=(sd,txt)=>h("button",{key:sd,type:"button","aria-pressed":sd==="details"?setupDetails:!setupDetails&&sd===side,onClick:()=>sd==="details"?(resetSetupScroll(),showSetupDetails(true)):changeSide(sd)},txt);
        const toggle=(checked,set,text)=>h("label",{className:"gs-toggle"},h("input",{type:"checkbox",checked,onChange:e=>set(e.target.checked)}),h("span",null,text));
        const files=h("div",{className:"gs-files"},
            btn("Import",()=>{setImportText("");setImportOpen(true)},"gs-tool","upload",false,"Import lineups"),
            btn("Export",copyLineups,"gs-tool","download",false,"Export lineups"));
        const hero=h("section",{className:"gs-match","aria-label":"Matchup"},club("away"),
            h("div",{className:"gs-vs"},h("span",null,"VS")),club("home"));
        const info=h("section",{className:"gs-card gs-info"},
            heading("calendar","Game details"),
            h("div",{className:"gs-form"},
                field("Date",input(gameDate,setGameDate,{type:"date","aria-label":"Game date"})),
                field("Start time",input(gameTime,setGameTime,{type:"time","aria-label":"Game time"})),
                field("Field",input(fieldName,setFieldName,{placeholder:"Field or diamond","aria-label":"Field or diamond"}),"wide"),
                field("Game type",select(gameType,setGameType,[["season","Season"],["playoff","Playoff"],["tournament","Tournament"],["exhibition","Exhibition"]],"Game type")),
                field("Division",h("select",{className:"dg-sel",value:division,onChange:e=>chooseDivision(e.target.value),"aria-label":"Age division for pitch count rules"},
                    option("","Off"),DIVISION_GROUPS.map(g=>h("optgroup",{key:g.label,label:g.label},g.keys.map(d=>option(d,d)))))),
                (gameType==="tournament"||gameType==="playoff")&&field(gameType==="tournament"?"Tournament name":"Playoff name",input(eventName,setEventName,{placeholder:"Event name",list:"dg-events","aria-label":"Tournament or playoff name"}),"wide"),
                h("datalist",{id:"dg-events"},eventList().map(n=>option(n,n)))));
        const starters=h("section",{className:"gs-card gs-starters"},heading("ball","Starting pitchers"),
            both.map(sd=>{
                const lu=teams[sd].lineup, idx=lu.findIndex(p=>p.pos==="P");
                return h("div",{key:sd,className:"gs-pitcher"},mark(sd,true),h("span",null,h("small",null,label(sd)),h("b",null,name(sd))),
                    select(idx<0?"":String(idx),v=>setStarter(sd,v),[["","Select pitcher"],...lu.map((p,i)=>[String(i),numLabel(p.name||"Batter "+(i+1),p.num)])],label(sd)+" starting pitcher"));
            }),
            h("p",{className:"gs-note"},"Changing starters swaps the two players’ field positions."));
        const rules=h("section",{className:"gs-card gs-rules"},heading("tune","Game rules"),
            h("div",{className:"gs-limit"},h("div",null,h("b",null,"Pitch limit"),h("span",null,pitchLimit>0?"Warning at "+Math.max(0,pitchLimit-10)+" pitches":"Limit off")),
                h("div",null,input(pitchLimit,v=>setPitchLimit(Math.max(0,parseInt(v||"0",10))),{type:"number",min:0,max:200,inputMode:"numeric","aria-label":"Pitch limit per pitcher",onFocus:e=>e.target.select()}),h("span",null,"per pitcher"))),
            division&&PITCH_DIVISIONS[division]&&h("p",{className:"gs-thresholds"},division.startsWith("LL ")?"Little League":division.startsWith("USSSA ")?"Pitch Smart":"BNS"," thresholds · ",PITCH_DIVISIONS[division].join(" / ")),
            h("button",{className:"gs-disclosure",type:"button",onClick:()=>toggleSetupRules(v=>!v),"aria-expanded":setupRules},"Additional rules",ico(setupRules?"minus":"plus",17)),
            setupRules&&h("div",{className:"gs-form gs-extra"},
                field("Runs per half-inning",select(String(runCap),v=>setRunCap(Number(v)),[["0","No limit"],...[3,4,5,6,7,8,10].map(n=>[String(n),n+" runs"])],"Runs allowed per inning")),
                field("Mercy rule",select(mercy,setMercy,[["","Off"],["12@4,10@5","12@4, 10@5"],["15@3,10@4,8@5","15@3, 10@4, 8@5"],["10@4","10@4"],["15@4","15@4"]],"Mercy rule")),
                runCap>0&&toggle(capLastOpen,setCapLastOpen,"No run limit in the last inning ("+scheduledInnings()+"+)"),
                field("Extra-inning runners",select(extraRunner,setExtraRunner,[["off","None"],["second","On second"],["both","First and second"]],"Extra innings baserunners"),"wide"),
                h("p",{className:"gs-note wide"},"Set the pitch limit to 0 to turn it off. Mercy rules show runs @ innings. Extra runners are off in elimination games."),
                h("b",{className:"wide"},"Coach pitch on ball four"),
                both.map(sd=>h("div",{key:sd,className:"wide"},toggle(!!noWalk[sd],v=>setNoWalk(n=>({...n,[sd]:v})),label(sd)+" · "+name(sd))))));
        const styleTools=setupStyle&&h("div",{className:"gs-custom"},
            h("div",{className:"gs-palette"},PRESET_TEAM_COLORS.map(c=>h("button",{key:c,type:"button","aria-label":"Use team colour "+c,style:{background:c},"aria-pressed":teamColor(side)===c,onClick:()=>setTeamColor(side,c)},teamColor(side)===c&&ico("check",15))),
                h("input",{type:"color",value:teamColor(side),onChange:e=>setTeamColor(side,e.target.value),"aria-label":"Custom team colour"})),
            h("div",{className:"gs-logo-controls"},h("label",{className:"u-btn gs-tool"},ico("upload",16),team.logo?"Replace logo":"Add logo",
                h("input",{type:"file",accept:"image/*",onChange:e=>onLogoPick(side,e),"aria-label":"Upload team logo"})),
                team.logo&&btn("Remove logo",()=>setTeamLogo(side,""),"u-link","close")));
        const teamInfo=h("div",{className:"gs-team-info"},
            h("div",{className:"gs-form"},
                field("Team name",input(team.name,v=>setTeamName(side,v),{placeholder:label(side)+" team","aria-label":side+" team name",onFocus:e=>{if(["HOME","VISITORS"].includes(e.target.value))e.target.select()}})),
                field("Coach",input(team.coach,setCoach,{placeholder:"Optional","aria-label":side+" coach name"}))),
            h("div",{className:"gs-team-tools"},
                h("button",{type:"button",className:"gs-style-toggle","aria-expanded":setupStyle,onClick:()=>toggleSetupStyle(v=>!v)},h("i",{style:{background:teamColor(side)}}),"Colour & logo"),
                btn("Save roster",()=>saveRoster(side),"u-link","save")),
            styleTools);
        const order=h("section",{className:"gs-card gs-order",key:side},
            h("div",{className:"gs-team-tabs"},both.map(sd=>h("button",{key:sd,type:"button","aria-pressed":side===sd,onClick:()=>changeSide(sd)},h("i",{style:{background:teamColor(sd)}}),label(sd)+" lineup"))),
            teamInfo,
            h("div",{className:"gs-batting"},
                heading("list","Batting order",h("span",{className:"gs-count"},team.lineup.length+" / "+MAX_BATTERS)),
                h("div",{className:"gs-bat-tools"},
                    h("label",{className:"u-btn gs-tool gs-scan"},ico("scan",18),scanBusy===side?"Reading card…":"Scan lineup",
                        h("input",{type:"file",accept:"image/*",disabled:scanBusy!=null,"aria-label":"Scan lineup card",onChange:e=>{const f=e.target.files?.[0];e.target.value="";if(f)scanLineup(side,f)}})),
                    btn("My teams"+(rosters.length?" ("+rosters.length+")":""),()=>setTeamPickSide(side),"gs-tool","team",!rosters.length,rosters.length?"Load saved team":"Save a roster to use My teams")),
                scanMsg?.side===side&&h("p",{className:"gs-note",role:"status"},scanMsg.text)),
            h("div",{className:"gs-colheads"},h("span",null,"Order"),h("span",null,"#"),h("span",null,"Player"),h("span",null,"Pos.")),
            h("div",{className:"gs-rows"},team.lineup.map((p,i)=>
                h("div",{className:"prow"+(rowDrag&&rowDrag.side===side&&rowDrag.from===i?" dragging":""),key:i,style:rowStyle(side,i),onPointerDown:rowPressDown(side,i,false),onPointerMove:rowPressMove,onPointerUp:rowPressUp,onPointerCancel:rowPressUp},
                    h("button",{type:"button",className:"drag-handle",onPointerDown:e=>{clearHold();rowHandleDown(side,i)(e)},onPointerMove:rowHandleMove,onPointerUp:rowHandleUp,onPointerCancel:rowHandleUp,
                        onKeyDown:e=>{if(e.key==="ArrowUp"||e.key==="ArrowDown"){e.preventDefault();const to=i+(e.key==="ArrowUp"?-1:1);if(to>=0&&to<team.lineup.length){const row=e.currentTarget.parentElement.parentElement;reorderLineup(side,i,to);row.children[to].querySelector("button").focus()}}},
                        "aria-label":"Batter "+(i+1)+" — drag or use arrow keys to reorder"},h("i",null),i+1),
                    input(p.num,v=>setPlayer(side,i,"num",v.replace(/[^0-9]/g,"").slice(0,2)),{inputMode:"numeric",placeholder:"–","aria-label":side+" batter "+(i+1)+" number"}),
                    input(p.name,v=>setPlayer(side,i,"name",v),{placeholder:"Player name","aria-label":side+" batter "+(i+1)+" name",onFocus:e=>{if(/^Batter \d+$/.test(e.target.value))e.target.select()}}),
                    select(p.pos||"",v=>v==="P"?setStarter(side,String(i)):setPlayer(side,i,"pos",v),POSITIONS.map(x=>[x,x||"–"]),side+" batter "+(i+1)+" position"),
                    team.lineup.length>MIN_BATTERS?btn("",()=>removePlayer(side,i),"gs-remove","close",false,"Remove "+side+" batter "+(i+1)):h("span",null)))),
            h("div",{className:"gs-order-footer"},btn("Add batter",()=>addPlayer(side),"gs-tool","plus",team.lineup.length>=MAX_BATTERS),h("span",null,"Drag rows to reorder")));
        return h("main",{className:"gs"+(setupDetails?" gs-details-first":" gs-lineup-first")},
            h("div",{className:"gs-title"},h("h1",null,"Game setup"),files),
            hero,
            h("nav",{className:"gs-mobile-tabs","aria-label":"Game setup sections"},tab("details","Details"),tab("away","Away lineup"),tab("home","Home lineup")),
            h("div",{className:"gs-layout",ref:setupLayout},order,
                h("div",{className:"gs-sidebar"},info,starters,rules,
                    games.length>0&&btn("Season stats",()=>{if(!seasonTeam)setSeasonTeam(seasonTeamList()[0]||"");setSeasonSort({col:"ab",dir:-1});setSeasonOpen(true)},"gs-tool","chart"))),
            setupMsg&&h("div",{role:"status",className:"gs-status"},setupMsg));
    };

    const gdHeader=()=>{
        const h=gdEl,playing=phase==="game"&&game;
        return h("header",{className:"u-header"},h("div",{className:"u-head"},
          h("div",{className:"u-brand"},h("img",{src:"logo.png",alt:"DugoutIQ"})),
          licensed&&h("nav",{className:"u-nav"},
             gdBtn(playing?"Scorekeeper":game?"Resume":"Scorekeeper",()=>{if(game)setPhase("game");else setHomeMode(false);window.scrollTo(0,0)},playing||!homeMode?"sel":"","diamond"),
             playing?gdBtn("Fan view",showFans,"","fan"):gdBtn("Games",()=>setGamesOpen(true),"","book"),
             gdBtn("Team hub",gdHome,phase==="setup"&&homeMode?"sel":"","team")),
          h("div",{className:"u-actions"},
            gdBtn("",()=>gdSetNight(n=>!n),"u-icon",gdNight?"sun":"moon",false,gdNight?"Daylight mode":"Night mode"),
            licensed&&gdBtn("",()=>setSettingsOpen(true),"u-icon","tune",false,"Settings"),
            licensed&&(inSetup?gdBtn("Play ball",startSetupGame,"u-primary u-new","bat"):gdBtn("New game",()=>game?setConfirmNew(true):setHomeMode(false),"u-primary u-new","plus")))));
    };
    const gdPitchClass = label => /^ball(?: |$)/i.test(label) ? "pitch-ball" :
        /^(?:(?:swinging|looking|called) )?strike|strikes out/i.test(label) ? "pitch-strike" : "";
    // Keep the draft separate from the game. Saving a hit is one undoable play.
    const [hitDraft,setHitDraft]=useState(null);
    const hitModal=useRef(null);
    const scoringHit=useRef(false);
    const openHitDraft=bases=>{
        scoringHit.current=false;
        setHitDraft({gameId:game.id,side:battingSide,bases,kind:null,point:null});
    };
    const viewSpray=()=>setHitDraft({review:true,gameId:game.id,side:battingSide,player:""});
    const dismissHit=()=>setHitDraft(null);
    useEffect(()=>{
        if(!hitDraft)return;
        if(phase!=="game"||game?.id!==hitDraft.gameId){dismissHit();return}
        const dialog=hitModal.current;
        if(!dialog)return;
        if(!dialog.open){
            if(dialog.showModal)dialog.showModal();
            else dialog.setAttribute("open","");
        }
    },[hitDraft,phase,game?.id]);
    const hitStage=!hitDraft?"":hitDraft.review?"review":hitDraft.kind===null?"kind":"location";
    useEffect(()=>{
        if(hitStage&&hitModal.current){
            hitModal.current.scrollTop=0;
            hitModal.current.querySelector("h3")?.focus({preventScroll:true});
        }
    },[hitStage]);
    const hitWindow=()=>{
        const h=gdEl,btn=gdBtn,ic=gdIcon,d=hitDraft;
        const {side,kind,bases,point,review}=d;
        const update=patch=>setHitDraft(prev=>prev&&({...prev,...patch}));
        const hit=["","Single","Double","Triple"][bases];
        const batter=game.lineup[side][game.batter[side]];
        const choose=kind===null&&!review;
        const all=game.log.filter(row=>row.type==="pa"&&row.side===side&&row.spray);
        const playerKey=row=>JSON.stringify([row.bi,row.batter]);
        const rows=review?all.filter(row=>!d.player||playerKey(row)===d.player):
            all.filter(row=>row.bi===game.batter[side]&&row.batter===batter.name);
        const save=spot=>{
            if(scoringHit.current||game.over||game.id!==d.gameId||battingSide!==side)return;
            scoringHit.current=true;
            playHit(bases,hit.toLowerCase(),spot?String(spot.pos):"",false,false,{kind,point:spot});
            dismissHit();
        };
        const back=()=>{
            if(choose){dismissHit();gdSetMenu("play")}
            else update({kind:null,point:null,hint:""});
        };
        const header=h("div",{className:"sp-head"},
            h("div",null,h("div",{className:"sp-caption"},review?"Game report":hit+" · "+numLabel(batter.name,batter.num)),
                h("h3",{tabIndex:-1,id:"sp-title"},choose?"Hit type":"Spray chart")),
            btn("",dismissHit,"u-icon","close",false,review?"Close spray chart":"Cancel hit"));
        const foot=(a,b)=>h("div",{className:"sp-foot"},a,b);
        const goBack=btn("Back",back,"u-link","back");
        const options=()=>h(React.Fragment,null,
            h("p",null,"How did the ball come off the bat?"),
            h("div",{className:"sp-choices"},Object.entries(CONTACT).map(([id,[title,path]])=>
                h("button",{key:id,type:"button",className:"u-btn sp-choice",onClick:()=>update({kind:id})},
                    h("svg",{viewBox:"0 0 64 38","aria-hidden":true},
                        h("path",{d:"M3 34H61",stroke:"currentColor",opacity:.34,strokeWidth:1.8,strokeLinecap:"round"}),
                        h("path",{d:path,fill:"none",stroke:"currentColor",strokeWidth:2.8,strokeLinecap:"round"}),
                        h("circle",{cx:56,cy:29,r:4.5,fill:"#fd7500"})),title))),
            foot(goBack,btn("Skip type",()=>update({kind:""}),"u-link")));
        const field=(editing)=>{
            // The park artwork and stored coordinates share an 800 x 415 viewBox.
            const mark=(x,y,pos)=>update({point:{x,y,pos},hint:""});
            const tap=e=>{
                const rect=e.currentTarget.getBoundingClientRect();
                const x=Math.round((e.clientX-rect.left)*800/rect.width);
                const y=Math.round((e.clientY-rect.top)*415/rect.height);
                const dx=Math.abs(x-400);
                // The fence is a symmetric cubic Bézier, from foul pole to foul pole.
                let lo=0,hi=1;
                for(let i=0;i<12;i++){
                    const t=(lo+hi)/2;
                    if(74+363*t+867*t*t-578*t*t*t<x)lo=t;else hi=t;
                }
                const fence=142-456*lo*(1-lo);
                if(dx>326||y<fence-3||y>365-dx*222/326){
                    update({point:null,hint:"Tap inside the foul lines and the outfield fence."});return;
                }
                const nearest=SPRAY_ZONES.reduce((best,z)=>Math.hypot(x-z[1],y-z[2])<Math.hypot(x-best[1],y-best[2])?z:best);
                mark(x,y,nearest[0]);
            };
            const style=(x,y)=>({left:x/8+"%",top:y/4.15+"%"});
            const trace=(p,key,active)=>{
                const colour=active?"#ff7900":"#fff";
                return h("g",{key,opacity:active?1:.86},
                    h("path",{d:"M400 364L"+p.x+" "+p.y,stroke:colour,strokeWidth:active?5:3,strokeDasharray:active?"":"8 6"}),
                    h("ellipse",{cx:p.x,cy:p.y,rx:active?16:11,ry:active?12:8,stroke:active?"white":"#041330",strokeWidth:active?4:2,fill:colour}));
            };
            return h("div",{className:"sp-field"+(editing?" editable":""),role:"group","aria-label":editing?"Tap where the ball went":"Hit locations",
                onClick:editing?tap:undefined},
                h("svg",{viewBox:"0 0 800 415",preserveAspectRatio:"none","aria-hidden":true},
                    h("path",{d:"M0 0H800V415H0Z M74 142C195 -10 605 -10 726 142L400 364Z",fill:"#031833",fillRule:"evenodd",opacity:.37}),
                    rows.map((row,i)=>trace(row.spray,i,false)),point&&trace(point,"current",true)),
                editing&&SPRAY_ZONES.map(([n,x,y])=>h("button",{key:n,type:"button",className:"sp-zone",style:style(x,y),
                    "aria-label":"Mark "+posLabel(n),"aria-pressed":point?.pos===n,onClick:e=>{
                        // Pointer taps keep their exact coordinates. A keyboard or
                        // assistive activation uses the middle of the chosen zone.
                        if(!e.detail){e.stopPropagation();mark(x,y,n)}
                    }},posLabel(n))));
        };
        const locate=()=>h(React.Fragment,null,
            h("p",null,kind?h("strong",null,CONTACT[kind][0]+" · "):null,"Tap where the ball went."),
            field(true),
            h("div",{className:"sp-location","aria-live":"polite"},
                d.hint|| (point?h("span",null,h("b",null,"To "+posLabel(point.pos))," · Tap again to move"):rows.length?"White dots show this batter’s previous hits.":"Tap the field or choose a position.")),
            foot(goBack,point?btn("Save "+hit.toLowerCase(),()=>save(point),"u-primary","check"):
                btn("Skip location",()=>save(null),"u-link")));
        const report=()=>{
            const people=new Map(all.map(row=>[playerKey(row),numLabel(row.batter,row.spray.num)]));
            return h(React.Fragment,null,
                h("div",{className:"sp-sides"},["away","home"].map(sd=>h("button",{type:"button",key:sd,className:"u-btn","aria-pressed":side===sd,onClick:()=>update({side:sd,player:""})},teams[sd].name||sd))),
                h("select",{className:"dg-sel","aria-label":"Filter spray chart by batter",value:d.player,onChange:e=>update({player:e.target.value})},
                    h("option",{value:""},"All batters"),Array.from(people,([id,n])=>h("option",{key:id,value:id},n))),
                field(false),
                h("div",{className:"sp-location"},rows.length?rows.length+" mapped hit"+(rows.length===1?"":"s"):"No hits mapped for this team yet."),
                rows.slice().reverse().map((row,i)=>h("div",{key:i,className:"sp-row"},
                    h("b",null,(row.h==="top"?"T":"B")+row.i),h("div",null,h("strong",null,numLabel(row.batter,row.spray.num)),h("span",null,
                        [CONTACT[row.hitType]?.[0],posLabel(row.spray.pos)].filter(Boolean).join(" · "))),h("b",null,row.spray.tag))));
        };
        return h("dialog",{ref:hitModal,className:"modal sp-dialog","aria-labelledby":"sp-title",onCancel:e=>{e.preventDefault();dismissHit()},
            onClick:e=>{if(e.target===e.currentTarget){const r=e.currentTarget.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dismissHit()}}},
            header,review?report():choose?options():locate());
    };

    const gdScorer=()=>{
      const h=gdEl,b=gdBtn,ic=gdIcon,sd=battingSide,fs=fieldingSide;
      const p=curP(game,fs), pc=p.pitches, status=pitchStatus(pc);
      const order=game.lineup?game.lineup[sd]:teams[sd].lineup,idx=game.batter[sd],next=(idx+1)%order.length;
      const openPitch=()=>setPitchMenuSide(fs);
      const lineEdit=(side)=>{setSubSide(side);setSubSlot(null);captureNameBase();setSubMenu(true)};
      const nt=division&&pc>0&&!p.lastB?nextThresholdFor(division,pc):null;
      const near=nt!=null&&nt-pc<=3;
      const label=status==="over"?"At limit":near?(pc>=nt?"At ":"Near ")+nt:pitchLimit>0?(pitchLimit-pc)+" remaining":"No limit";
      const lastButton=()=>b(p.lastB?"Marked at "+p.lastB.at:"Last batter",p.lastB?openPitch:callLastBatter,"u-link u-last","flag",pc<=0||game.over);
      const meter=()=>pitchLimit>0&&h("div",{className:"u-meter "+status},h("i",{style:{width:Math.min(100,pc/pitchLimit*100)+"%"}}));
      const club=(side)=>{
        const t=teams[side],away=side==="away";
        return h("button",{className:"u-club "+side,title:"Edit "+t.name+" lineup",onClick:()=>lineEdit(side)},
           t.logo?h("img",{src:t.logo,alt:""}):h("span",{className:"u-crest",style:{background:teamColor(side)}},autoAbbr(t.name||side).slice(0,3)),
           h("div",null,h("small",null,side),h("strong",null,t.name||side)),h("b",null,totals(side)));
      };
      const board=h("section",{className:"u-board","aria-label":"Scoreboard"},
        h("div",{className:"u-match"},club("away"),
         h("div",{className:"u-inn"},
           h("span",{className:"u-live"},game.over?"Final":game.pausedAt?"Delay":"Live"),
           h("strong",null,game.half==="top"?"▲ Top ":"▼ Bot ",game.inning),
           game.startedAt&&(!game.over||game.endedAt)&&h("button",{className:"u-clock",onClick:()=>{if(!game.over)game.pausedAt?resumeClock():setDelayMenu(true)},title:"Game clock · tap to pause or resume"},fmtDur(elapsedMs(game,clockTick)))),
         club("home")),
        h("div",{className:"u-count",role:"status","aria-label":`${game.balls} balls, ${game.strikes} strikes, ${game.outs} outs`},
         ["balls","strikes","outs"].map(k=>h("div",{key:k},h("small",null,k),h("span",null,Array.from({length:k==="balls"?3:2},(_,i)=>h("i",{key:i,className:i<game[k]?"on":""})))))));
      const person=(title,pl,side,sub)=>h("div",{className:"u-person"},
          h("svg",{viewBox:"0 0 58 55",className:"u-jersey",style:{color:teamColor(side)},"aria-hidden":true},
          h("path",{fill:"currentColor",stroke:"#7a90ad",strokeWidth:.4,d:"M19 2q10 8 20 0l12 6 7 14-10 5-3-5v30H13V22l-3 5-10-5L7 8Z"}),
          h("path",{d:"M19 3Q29 20 39 3M2 19l10 5m44-5-10 5",stroke:"white",strokeWidth:2,fill:"none",opacity:.85}),
          h("text",{x:29,y:40,textAnchor:"middle",fill:"white",style:{font:"bold "+(String(pl.num||"").length>2?17:24)+"px Cond",paintOrder:"stroke",stroke:"#0003",strokeWidth:1}},pl.num||pl.pos||"")),
          h("div",null,h("small",null,title),h("strong",null,pl.name),h("div",{className:"u-meta"},sub)));
      const batterInfo=(i,full)=>{const s=game.stats[sd][i];return [order[i].pos,s.h+" for "+s.ab,full&&s.rbi+" RBI"].filter(Boolean).join(" · ")};
      const displayField=()=>h("div",{className:"u-park"},
          h("svg",{ref:svgRef,viewBox:"0 0 800 415",preserveAspectRatio:"none",role:"group",onPointerDown:basePointerDown,onPointerMove:basePointerMove,onPointerUp:basePointerUp,onPointerCancel:()=>setDragBoth(null),"aria-label":"Tap a base for options or drag runners"},
            themeLogo&&h("image",{href:themeLogo,x:350,y:207,width:100,height:88,opacity:.42,pointerEvents:"none"}),
            ["first","second","third"].map(base=>{
              const {x,y}=BASE_XY[base],r=game.bases[base],pl=r&&(r.cr||order[r.b]),name=r?numLabel(runnerLabel(base),pl?.num):"";
              const show=name.length>14?name.slice(0,13)+"…":name;
              return h("g",{key:base,transform:`translate(${x} ${y})`,"data-base":base,role:"button",tabIndex:game.over?-1:0,"aria-label":baseLabel(base)+" base "+(name||"empty"),onKeyDown:e=>{if(!game.over&&["Enter"," "].includes(e.key)){e.preventDefault();if(r)openBaseMenu(base);else mutate(g=>{g.bases[base]={b:null,rp:curPIdx(g,fs)};logPlay(g,"Runner placed on "+baseLabel(base))})}}},
                 h("circle",{r:36,fill:"transparent"}),
                 r&&h("rect",{x:-14,y:-14,width:28,height:28,rx:4,transform:"rotate(45)",fill:"#fd7500",stroke:"white",strokeWidth:4}),
                 drag?.moved&&!r&&h("circle",{r:24,fill:"#ffffff55",stroke:"white",strokeWidth:3}),
                 r&&h("foreignObject",{x:-132,y:-104,width:264,height:80,className:"u-fo"},h("div",{className:"u-tagwrap"},h("span",{className:"u-tag"},show))));
            }),
            drag?.moved&&drag.occupied&&h("circle",{cx:drag.x,cy:drag.y,r:21,fill:"#fd7500",stroke:"white",strokeWidth:4,pointerEvents:"none"})),
          !game.over&&b("Manage runners",()=>gdSetMenu("runners"),"u-fieldtool","move"),
          b("",()=>gdSetLarge(v=>!v),"u-expand",gdLarge?"close":"expand",false,gdLarge?"Collapse diamond":"Expand diamond"));
      const picker=()=>{
        if(!gdMenu)return null;
        if(gdMenu==="fans")return h("dialog",{className:"u-fan-panel",ref:fanPanel,"aria-label":"Fan view",onCancel:e=>{e.preventDefault();gdSetMenu("")}},
            h("div",{className:"u-fan-bar"},b("Back to scorekeeper",()=>gdSetMenu(""),"u-btn-return","diamond"),b(liveCode?"Live link":"Share live",()=>{gdSetMenu("");if(liveCode)setLiveOpen(true);else gdSetMenu("broadcast")},"u-primary")),
            h("iframe",{ref:fanFrame,title:"Fan scoreboard",src:"spectate.html#coach",onLoad:sendFanView,allowFullScreen:true}));
        if(gdMenu==="broadcast")return h("div",{className:"modal-back",onClick:()=>gdSetMenu("")},h("div",{className:"modal u-dialog",role:"dialog","aria-modal":true,onClick:e=>e.stopPropagation()},h("div",{className:"u-row"},h("h3",null,"Fan view"),b("",()=>gdSetMenu(""),"u-icon","close",false,"Close")),h("p",null,"Starting a live link sends game updates to the spectator page. Anyone with the link can follow the play-by-play. Check your team’s name display settings first."),h("div",{className:"u-options"},b("Start live link",()=>{gdSetMenu("");startLive()},"u-primary"),b("Cancel",()=>gdSetMenu(""),"u-soft"))));
        const entry=(title,fn,disabled=false,cls="")=>h("button",{key:title,className:"u-btn u-opt "+cls,disabled,onClick:()=>{gdSetMenu("");fn()}},title);
        const occupied=game.bases.first||game.bases.second||game.bases.third;
        const group=(title,...buttons)=>h("section",null,h("small",null,title),h("div",{className:"u-options"},...buttons));
        return h("div",{className:"modal-back",onClick:()=>gdSetMenu("")},h("div",{className:"modal u-dialog",role:"dialog","aria-modal":true,onClick:e=>e.stopPropagation()},
          h("div",{className:"u-row"},h("h3",null,({play:"Ball in play",more:"More actions",runners:"Manage runners"})[gdMenu]),b("",()=>gdSetMenu(""),"u-icon","close",false,"Close")),
          gdMenu==="play"?h(React.Fragment,null,
            group("Hits",entry("Single",()=>openHitDraft(1)),entry("Double",()=>openHitDraft(2)),entry("Triple",()=>openHitDraft(3)),entry("Home run",()=>setHrMenu(true))),
            group("Outs",entry("Groundout",()=>openFieldPick("groundout",false)),entry("Flyout",()=>openFieldPick("flyout",false)),entry("Pop up",()=>setPopMenu(true)),entry("Lineout",()=>openFieldPick("lineout",false)),entry("Strikeout",()=>playOut("strikeout",true)),entry("Double play",()=>setDpMenu(true),game.outs>=2||!occupied)),
            group("Other outcomes",entry("Fielder’s choice",()=>setFcMenu(true),!occupied),entry("Sacrifice",()=>setSacMenu(true),!occupied),entry("Error",()=>askError("Error",ek=>openFieldOne(ek==="t"?"Throwing error":ek==="f"?"Fielding error":"Error","Tap the fielder charged with it.",pos=>playError(pos,ek)))),entry("Other plays",()=>setMoreMenu(true))))
          :gdMenu==="more"?h(React.Fragment,null,
            group("At the plate",entry("Foul tip",tapFoulTip),entry("Hit by pitch",tapHBP),entry("Intentional walk",tapIBB),entry("Other plays",()=>setMoreMenu(true))),
            group("Game management",entry("Add run",()=>adjustRun(1)),entry("Remove run",()=>adjustRun(-1)),entry("Edit lineup",()=>lineEdit(sd)),entry("Pitcher options",openPitch),entry("End half",manualEndHalf),entry("Call it final",endGame)),
            group("Reports",entry("Pitch count sheet",()=>setSheetOpen(true)),entry("Share & export",()=>setShareOpen(true))))
          :group("Choose an occupied base",...["first","second","third"].map(k=>entry(baseLabel(k)+" · "+(runnerLabel(k)||"Empty"),()=>openBaseMenu(k),!game.bases[k]))),
          gdMenu==="runners"&&h("p",null,"Tap an empty base on the field to add a runner. Drag a runner to home plate to score.")));
      };
      const pitchCard=h("section",{className:"u-card u-pitch"},
         h("div",{className:"u-row"},person("Pitching",p,fs,`${ipDisplay(p.outs)} IP · ${p.h} H · ${p.r} R · ${p.bb} BB · ${p.k} K`),b("Change",openPitch,"u-soft","swap")),
         h("div",{className:"u-row u-limit"},"Pitch count",h("strong",null,pc,pitchLimit>0&&h("em",null," / "+pitchLimit))),
         meter(),h("div",{className:"u-row u-remaining"},h("span",{className:near||status?"u-"+(status||"warn"):""},label),lastButton()));
      const controls=h("section",{className:"u-card u-control"},
         h("div",{className:"u-row"},h("h2",null,"Record pitch"),h("div",{className:"u-mobile"},lastButton()),b("Undo",undo,"u-link","undo",!history.length)),
         h("div",{className:"u-calls"},b("Ball",tapBall,"u-ball"),...["swinging","looking"].map(kind=>h("button",{key:kind,type:"button",className:"u-btn u-strike",onClick:()=>tapStrike(kind),"aria-label":kind==="swinging"?"Swinging strike":"Looking strike"},h("span",null,kind==="swinging"?"Swinging":"Looking"),h("span",null,"Strike"))),b("Foul",tapFoul,"u-foul")),
         h("div",{className:"u-plays"},b("In play",()=>gdSetMenu("play"),"u-primary","bat"),b("More",()=>gdSetMenu("more"),"u-soft","dots")));
      const alerts=game.over?null:h("div",{className:"u-alerts"},
                    !game.over && (() => {
                        const bad = ["away", "home"].map((sd) => ({ sd, names: catcherViolations(sd) })).filter((x) => x.names.length);
                        if (!bad.length)
                            return null;
                        return React.createElement("div", { className: "cp-banner rule" },
                            React.createElement("span", null, "\u26A0 ",
                                React.createElement("strong", null, bad.map((x) => `${x.names.join(", ")} (${teams[x.sd].name})`).join(" \u00b7 ")),
                                (CATCH_AFTER_PITCH_MIN[division] > 1
                                    ? " \u2014 41+ pitches today, can't catch (LL Reg VI)"
                                    : " pitched today \u2014 can't catch (BNS 5.2.7.21)")));
                    })(),
                    game.coachPitch && !game.over && (React.createElement("div", { className: "cp-banner" },
                        React.createElement("span", null, "Coach pitch \u00b7 ",
                            React.createElement("strong", null, `${game.coachPitch.left} attempt${game.coachPitch.left === 1 ? "" : "s"} left`)),
                        React.createElement("span", { className: "cp-acts" },
                            React.createElement("button", { className: "dg ghost", onClick: coachPitchMiss, disabled: game.coachPitch.left <= 0 }, "Miss / foul"),
                            React.createElement("button", { className: "dg outb", onClick: coachPitchOut }, "Out on attempts")))),
                    game.openK && !game.over && (React.createElement("div", { className: "cp-banner d3k" },
                        React.createElement("span", null, "Dropped 3rd strike \u00b7 ", React.createElement("strong", null, "batter reached?")),
                        React.createElement("span", { className: "cp-acts" },
                            React.createElement("button", { className: "dg ghost", onClick: () => d3kReach() }, "Safe at 1st"),
                            React.createElement("button", { className: "dg ghost", onClick: () => openFieldOne("Reached on an error", "Tap the fielder who made the error (2 = catcher's throw, 3 = dropped at first).", (pos) => d3kReach(pos)) }, "Safe on error"),
                            React.createElement("button", { className: "dg ghost", onClick: () => openFieldSeq("Thrown out", "Tap the throw in order \u2014 e.g. 2-3 for catcher to first.", (note) => kThrowNote(note)) }, "Thrown out")))),
                    game.openTag &&
                        !game.over &&
                        game.openTag.kind === "dp" &&
                        game.bases.third && (React.createElement("button", { className: "d3k-banner tagup", onClick: dpScore },
                        "Run score from third? ",
                        React.createElement("strong", null, "Tap to score \u2014 no RBI on a DP"))),
                    game.openTag &&
                        !game.over &&
                        game.openTag.kind === "ground" &&
                        game.bases.third && (React.createElement("button", { className: "d3k-banner tagup", onClick: groundScore },
                        "Run score from third? ",
                        React.createElement("strong", null, "Tap to score + RBI"))),
                    game.openTag &&
                        !game.over &&
                        game.openTag.kind !== "ground" &&
                        (game.bases.first || game.bases.second || game.bases.third) && (React.createElement("button", { className: "d3k-banner tagup", onClick: () => setTagMenu(true) },
                        "Runner tag up? ",
                        React.createElement("strong", null, "Advance on the catch \u2014 tap here"))),
      );
      const lines=React.createElement("div", { className: "linescore-wrap" },
                    React.createElement("table", { className: "linescore" },
                        React.createElement("thead", null,
                            React.createElement("tr", null,
                                React.createElement("th", null),
                                game.linescore.map((_, i) => (React.createElement("th", { key: i }, i + 1))),
                                React.createElement("th", null, "R"),
                                React.createElement("th", null, "H"),
                                React.createElement("th", null, "E"))),
                        React.createElement("tbody", null, ["away", "home"].map((side) => (React.createElement("tr", { key: side },
                            React.createElement("td", { className: "tm" }, teams[side].name.slice(0, 12)),
                            game.linescore.map((r, i) => (React.createElement("td", { key: i, className: i === game.inning - 1 && side === battingSide && !game.over
                                    ? "cur"
                                    : "" }, side === "home" && r.homeX ? "X" : r[side] === null ? "" : r[side]))),
                            React.createElement("td", { className: "rhe" }, totals(side)),
                            React.createElement("td", { className: "rhe" }, game.hits[side]),
                            React.createElement("td", { className: "rhe" }, game.errors[side])))))));
      const lineup=!game.over && (React.createElement("div", { className: "lineup-wrap" },
                    React.createElement("div", { className: "lineup-head" },
                        React.createElement("span", null,
                            teams[battingSide].name,
                            " \u2014 batting order"),
                        React.createElement("span", { className: "lh-stats" },
                            React.createElement("i", null, "H-AB"),
                            React.createElement("i", null, "R"),
                            React.createElement("i", null, "RBI"),
                            React.createElement("i", null, "BB"),
                            React.createElement("i", null, "K"))),
                    React.createElement("table", { className: "lineup" },
                        React.createElement("tbody", null,
                            (game.lineup ? game.lineup[battingSide] : teams[battingSide].lineup).map((p, i) => {
                                const s = game.stats[battingSide][i];
                                return (React.createElement("tr", { key: i, className: i === game.batter[battingSide] ? "cur" : "", onClick: () => setBatterIndex(i) },
                                    React.createElement("td", { className: "num" }, i + 1),
                                    React.createElement("td", null,
                                        p.name,
                                        p.pos ? ` · ${p.pos}` : ""),
                                    React.createElement("td", { className: "stat" },
                                        React.createElement("i", { className: "hab" }, `${s.h}-${s.ab}`),
                                        React.createElement("i", null, s.r),
                                        React.createElement("i", null, s.rbi),
                                        React.createElement("i", null, s.bb),
                                        React.createElement("i", null, s.k))));
                            }),
                            game.subs &&
                                game.subs[battingSide].map((p, i) => (React.createElement("tr", { key: `sub${i}`, className: "retired" },
                                    React.createElement("td", { className: "num" }, p.slot + 1),
                                    React.createElement("td", null,
                                        p.name,
                                        p.pos ? ` · ${p.pos}` : "",
                                        " ",
                                        React.createElement("em", null, "(out)")),
                                    React.createElement("td", { className: "stat" },
                                        React.createElement("i", { className: "hab" }, `${p.h}-${p.ab}`),
                                        React.createElement("i", null, p.r),
                                        React.createElement("i", null, p.rbi),
                                        React.createElement("i", null, p.bb),
                                        React.createElement("i", null, p.k)))))))));
      const gameLog=(React.createElement("div", { className: "gamelog" }, [...game.log].reverse().map((e, idx) => e.type === "pa" ? (React.createElement("div", { className: "log-row pa", key: game.log.length - idx },
                        React.createElement("span", { className: "log-inn" },
                            e.h === "top" ? "T" : "B",
                            e.i),
                        React.createElement("span", { className: "log-txt" },
                            React.createElement("strong", null, logBatterLabel(e)),
                            " ",
                            // pitches and mid-at-bat events, in the order they happened:
                            // ball - runners advance on a wild pitch - ball - strike
                            (() => {
                                const seq = e.seq || [];
                                const mids = (e.mid || []).map((m, mi) => (typeof m === "string"
                                    ? { t: m, at: seq.length, mi }
                                    : { t: m.t, at: m.at == null ? seq.length : m.at, mi }));
                                const out = [];
                                seq.forEach((lab, i) => {
                                    mids.filter((m) => m.at === i).forEach((m) => out.push(React.createElement("span", { className: "log-mid", key: `m${m.mi}` }, m.t)));
                                    out.push(React.createElement("span", { className: "log-seq "+gdPitchClass(lab), key: `s${i}` }, lab.charAt(0).toUpperCase()+lab.slice(1), " · "));
                                });
                                mids.filter((m) => m.at >= seq.length).forEach((m) => out.push(React.createElement("span", { className: "log-mid", key: `m${m.mi}` }, m.t)));
                                return out;
                            })(),
                            React.createElement("span", { className: e.result ? "log-res" : "log-open" }, e.result || "batting…")))) : (React.createElement("div", { className: `log-row ${e.k}`, key: game.log.length - idx },
                        React.createElement("span", { className: "log-inn" },
                            e.h === "top" ? "T" : "B",
                            e.i),
                        React.createElement("span", { className: "log-txt" }, e.t))))));
      const tab=game.over&&gdTab===1?2:gdTab;
      return h("main",{className:"u-game"},
         board,
         h("div",{className:"u-grid"+(gdLarge?" u-large":"")+(game.over?" u-final":"")},
           h("section",{className:"u-card u-diamond"},displayField(),
             !game.over&&h("div",{className:"u-duel"},
               h("button",{onClick:openBatterMenu,title:"Batter options"},person("At bat",order[idx],sd,batterInfo(idx,true))),
               h("button",{className:"u-deck",onClick:()=>lineEdit(sd),title:"Edit lineup"},person("On deck",order[next],sd,batterInfo(next,false))),
               h("button",{className:"u-mobile",onClick:openPitch},person(h(React.Fragment,null,"Pitching ",ic("swap",12)),p,fs,h(React.Fragment,null,h("b",{className:near||status?"u-"+(status||"warn"):""},pc+(pitchLimit>0?" / "+pitchLimit:"")+" pitches"),near&&h("b",{className:"u-warn"}," · "+label),meter()))))),
           game.over?h("section",{className:"u-card u-finalboard"},h("h2",null,"Final score"),lines,b("Pitch count sheet",()=>setSheetOpen(true),"u-soft","list"),b("Share recap",()=>setShareOpen(true),"u-primary","fan")):
           h("aside",null,pitchCard,alerts,controls)),
         h("section",{className:"u-card u-book"},
           h("div",{className:"u-row u-tabs"},h("div",null,...["Play-by-play","Lineup","Line score"].map((title,i)=>game.over&&i===1?null:b(title,()=>gdSetTab(i),tab===i?"sel":"",["list","team","chart"][i]))),
           b(tab===0?"Edit plays":tab===1?"Edit lineup":"Reports",()=>tab===0?setPbpOpen(true):tab===1?lineEdit(sd):setShareOpen(true),"u-link")),
           tab===0?h(React.Fragment,null,h("button",{className:"u-ticker "+gdPitchClass(game.lastPlay),onClick:()=>setPbpOpen(true)},h("small",null,"Latest"),game.lastPlay),gameLog):tab===1?lineup:lines),
         h("div",{className:"u-tools"},b("Spray chart",viewSpray,"u-soft sp-open","spray"),b("Saved games",()=>setGamesOpen(true),"u-soft","book"),b("Share & export",()=>setShareOpen(true),"u-soft","fan"),b("Pitch sheet",()=>setSheetOpen(true),"u-soft","list"),b("Stats",()=>{setSitSide(sd);setSitBi(null);setSitOpen(true)},"u-soft","chart"),
           game.over?b("Decisions",()=>setDecisionsOpen(true),"u-soft"):b("End half",manualEndHalf,"u-soft"),
           game.over?b("Undo final",undo,"u-soft","undo",!history.length):b("Call it final",endGame,"u-soft")),
         picker(),hitDraft&&hitWindow());
    };


    /* ---------------- render ---------------- */
    return (React.createElement("div", { className: "dg-root gd-root" + (gdNight ? " is-dark" : "") + (phase==="game" ? " scoring" : inSetup?" pregame":""), style: { "--accent": themeColor } },
        React.createElement("style", null, `


        .dg-root {
          --navy: #1D2D5C;
          --navy-deep: #14204A;
          --royal: #134A8E;
          --line: #2B5AA0;
          --white: #FFFFFF;
          --powder: #A9C5E8;
          --red: #E8291C;
          --amberw: #F5C518;
          --accent: #fd7500;
          min-height: 100vh;
          background:
            radial-gradient(1200px 600px at 50% -10%, var(--accent) 0%, var(--navy) 55%, var(--navy-deep) 100%);
          color: var(--white);
          font-family: 'Saira Condensed', system-ui, sans-serif;
          padding: 16px 12px 48px;
          box-sizing: border-box;
        }
        .dg-root *, .dg-root *::before { box-sizing: border-box; }
        .shell { max-width: 760px; margin: 0 auto; }

        .brand { position: relative; display: flex; justify-content: center; align-items: center; margin: 0 auto 10px; }
        .brand-logo { display: block; height: 88px; width: auto; max-width: 70%; object-fit: contain; margin: 0 auto; }
        .home-btn { position: absolute; left: 4px; top: 50%; transform: translateY(-50%);
          background: rgba(255,255,255,.06); border: 1px solid var(--line); border-radius: 12px;
          width: 44px; height: 44px; font-size: 24px; line-height: 1; cursor: pointer;
          display: flex; align-items: center; justify-content: center; color: var(--white); }
        .home-btn:active { transform: translateY(-50%) scale(.94); }
        .resume-card { border: 1px solid var(--amberw); border-radius: 14px; padding: 13px 14px;
          background: rgba(245,197,24,.10); margin-bottom: 14px; }
        .resume-card b { display: block; font-size: 16px; margin-bottom: 2px; }
        .resume-card span { display: block; font-size: 12.5px; color: var(--powder); margin-bottom: 10px; }
        .gear-btn { position: absolute; right: 4px; top: 50%; transform: translateY(-50%); background: rgba(255,255,255,.06); border: 1px solid var(--line); border-radius: 12px; width: 44px; height: 44px; font-size: 22px; line-height: 1; cursor: pointer; display: flex; align-items: center; justify-content: center; }
        .gear-btn:active { transform: translateY(-50%) scale(.94); }

        /* ---- scoreboard header ---- */
        .board {
          display: grid; grid-template-columns: 1fr auto 1fr; gap: 8px;
          align-items: stretch; margin-bottom: 14px;
        }
        .team-cell {
          background: var(--navy-deep); border: 1px solid var(--line);
          border-radius: 6px; padding: 10px 12px; text-align: center;
          min-width: 0; overflow: hidden;
        }
        .team-cell .tname {
          font-size: 15px; font-weight: 700; letter-spacing: .12em;
          text-transform: uppercase; color: var(--powder);
          white-space: nowrap; overflow: hidden;
          height: 20px; display: flex; align-items: center; justify-content: center;
        }
        .team-cell .tname .fit-name { display: inline-block; transform-origin: center; white-space: nowrap; }
        .team-cell .tname.logo-only { overflow: visible; height: 40px; margin-bottom: 6px; }
        .team-cell .tlogo-lg { height: 34px; width: 34px; object-fit: contain; border-radius: 5px;
          margin-bottom: 2px; }
        .team-cell .tscore {
          font-family: 'Saira Condensed', sans-serif; font-weight: 700;
          font-size: 44px; line-height: 1; color: var(--white);
          text-shadow: 0 0 18px rgba(169,197,232,.45);
          margin-top: 4px;
        }
        .team-cell.atbat { border-color: var(--white); }
        .team-custom { display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin-bottom:10px; }
        .team-custom .swatch { width:22px; height:22px; border-radius:50%; border:2px solid rgba(255,255,255,.25); padding:0; cursor:pointer; }
        .team-custom .swatch.sel { border-color:#fff; box-shadow:0 0 0 2px rgba(255,255,255,.4); }
        .team-custom .swatch-custom { width:30px; height:26px; padding:0; border:none; background:none; cursor:pointer; }
        .team-custom .logo-btn { display:inline-flex; align-items:center; justify-content:center; min-width:60px; height:30px; padding:0 8px; border:1px dashed var(--line); border-radius:8px; color:var(--powder); font-size:13px; cursor:pointer; }
        .team-custom .logo-btn img { height:24px; width:24px; object-fit:contain; border-radius:4px; }
        .team-custom .logo-rm { width:24px; height:24px; border-radius:50%; border:none; background:rgba(51,65,85,.6); color:#fff; cursor:pointer; }
        /* Mid-game team identity editor inside Lineup & subs */
        .team-ident { display:flex; align-items:center; gap:8px; margin-bottom:12px; }
        .team-ident .team-color { width:32px; height:30px; padding:0; border:none; background:none; cursor:pointer; flex:none; }
        .team-ident .team-logo-btn { display:inline-flex; align-items:center; justify-content:center; min-width:62px; height:32px; padding:0 8px; border:1px dashed var(--line); border-radius:8px; color:var(--powder); font-size:13px; cursor:pointer; flex:none; }
        .team-ident .team-logo-btn img { height:26px; width:26px; object-fit:contain; border-radius:4px; }
        .team-ident .team-logo-rm { width:26px; height:26px; border-radius:50%; border:none; background:rgba(51,65,85,.6); color:#fff; cursor:pointer; flex:none; }
        .theme-bar { display:flex; align-items:center; gap:12px; flex-wrap:wrap; background:rgba(255,255,255,.05); border:1px solid var(--line); border-radius:12px; padding:10px 14px; margin-bottom:14px; }
        .sit-sec { font-weight:700; color:var(--amberw); font-size:13px; letter-spacing:.08em; text-transform:uppercase; margin-bottom:5px; }
        .sit-table { display:flex; flex-direction:column; border:1px solid var(--line); border-radius:8px; overflow:hidden; }
        .sit-row { display:grid; grid-template-columns:1.7fr .6fr .6fr .5fr .5fr .5fr .8fr .8fr; align-items:center; padding:6px 8px; font-size:13px; border-bottom:1px solid rgba(255,255,255,.06); }
        .sit-row:last-child { border-bottom:none; }
        .sit-row span { text-align:right; }
        .sit-row .sit-lbl, .sit-head span:first-child { text-align:left; }
        .sit-head { background:rgba(255,255,255,.05); color:var(--powder); font-weight:700; font-size:11px; }
        .sit-lbl { color:#fff; }
        /* replay player */
        .replay-btn { width:26px; height:26px; border-radius:50%; border:1px solid var(--line); background:rgba(255,255,255,.06); color:var(--amberw); font-size:11px; cursor:pointer; padding:0; }
        .rp-score { display:grid; grid-template-columns:1fr auto auto auto 1fr; align-items:center; gap:8px; margin-bottom:8px; }
        .rp-score b { font-size:26px; font-family:'Saira Condensed',sans-serif; }
        .rp-tm { font-size:12px; color:var(--powder); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .rp-tm:last-of-type { text-align:right; }
        .rp-inn { font-size:12px; color:var(--amberw); font-weight:700; }
        .rp-state { display:flex; justify-content:center; gap:14px; align-items:center; font-size:13px; color:var(--powder); margin-bottom:6px; }
        .rp-batter { text-align:center; font-size:13px; color:#fff; margin-bottom:4px; }
        .rp-text { text-align:center; min-height:44px; display:flex; align-items:center; justify-content:center; font-size:15px; color:var(--powder); padding:4px 6px; }
        .rp-text.res { color:#fff; font-weight:700; }
        .rp-text.ev { color:var(--amberw); font-style:italic; }
        .rp-prog { height:4px; background:rgba(255,255,255,.08); border-radius:2px; overflow:hidden; }
        .rp-bar { height:100%; background:var(--amberw); transition:width .15s linear; }
        .log-row.half { background:rgba(245,197,24,.08); border-left:3px solid var(--amberw); }
        .log-row.half .log-txt { color:var(--amberw); font-weight:700; font-size:12.5px; letter-spacing:.02em; }
        .log-mid, .pbp-mid { display:block; color:var(--amberw); font-size:12px; font-style:italic;
          margin-top:2px; opacity:.9; }
        .rp-count { text-align:center; font-size:11px; color:var(--powder); margin-top:4px; }
        .rp-dia { width:100%; max-width:300px; display:block; margin:2px auto 6px; border-radius:12px; }
        .rp-star { fill:rgba(255,255,255,.5); }
        .rp-pole { stroke:#25406B; stroke-width:2; }
        .rp-lamp { fill:#F5E6B0; }
        .rp-lampglow { fill:rgba(245,197,24,.16); }
        .rp-walltop { fill:none; stroke:var(--amberw); stroke-width:.9; opacity:.7; }
        .rp-stripe { fill:rgba(255,255,255,.035); }
        .rp-bse { fill:#E9EDF5; stroke:#B9C4D8; stroke-width:.7; }
        .rp-bse.occ { fill:#FFFFFF; stroke:#FFFFFF; filter:drop-shadow(0 0 5px rgba(255,255,255,.85)); }
        .rp-name { fill:var(--white); font-family:'Saira Condensed',sans-serif; font-size:8.5px;
          font-weight:700; letter-spacing:.05em; paint-order:stroke;
          stroke:rgba(10,26,51,.9); stroke-width:2.4px; }
        .rp-chip rect { fill:#3B8BDD; stroke:rgba(255,255,255,.35); stroke-width:.6; }
        .rp-chip text { fill:#fff; font-family:'Saira Condensed',sans-serif; font-size:7.5px; font-weight:700; letter-spacing:.04em; }
        .rp-chip.bat rect { fill:#0E2244; stroke:var(--amberw); }
        .rp-chip.bat.res rect { fill:var(--amberw); stroke:var(--amberw); }
        .rp-chip.bat.res text { fill:#0A1A33; }
        .rp-chip.leg { animation:rpLeg .3s linear both; }
        .rp-chip.leg.stay { animation-name:rpLegStay; }
        .rp-chip.leg.score { animation-name:rpLegScore; animation-timing-function:ease-in; }
        @keyframes rpLeg { 0% { transform:translate(var(--fx),var(--fy)); opacity:0; } 6% { transform:translate(var(--fx),var(--fy)); opacity:1; } 94% { transform:translate(0,0); opacity:1; } 100% { transform:translate(0,0); opacity:0; } }
        @keyframes rpLegStay { 0% { transform:translate(var(--fx),var(--fy)); opacity:0; } 6% { transform:translate(var(--fx),var(--fy)); opacity:1; } 100% { transform:translate(0,0); opacity:1; } }
        @keyframes rpLegScore { 0% { transform:translate(var(--fx),var(--fy)); opacity:0; } 6% { transform:translate(var(--fx),var(--fy)); opacity:1; } 80% { transform:translate(0,0); opacity:1; } 100% { transform:translate(0,0); opacity:0; } }
        .rp-callout rect { fill:#FFFFFF; filter:drop-shadow(0 1.5px 2.5px rgba(0,0,0,.4)); }
        .rp-callout text { fill:#0A1A33; font-family:'Saira Condensed',sans-serif; font-size:8.5px; font-weight:700; letter-spacing:.03em; }
        .rp-spot { fill:none; stroke:var(--amberw); stroke-width:1.5; opacity:.85; }
        .rp-ball { fill:#fff; filter:drop-shadow(0 0 4px rgba(255,255,255,.7)); }
        .rp-ball.pitch { animation:rpFly .42s cubic-bezier(.35,0,.7,1) both; }
        .rp-ball.hit { animation:rpFly .8s cubic-bezier(.15,.7,.35,1) both; }
        .rp-sh { fill:#000; opacity:.3; animation:rpFlySh .8s cubic-bezier(.15,.7,.35,1) both; }
        @keyframes rpFly { from { transform:translate(var(--fx),var(--fy)); opacity:.25; } to { transform:translate(0,0); opacity:1; } }
        @keyframes rpFlySh { from { transform:translate(var(--fx),var(--fy)); } to { transform:translate(0,0); } }
        .rp-score b.scored { color:var(--amberw); animation:rpPulse .7s ease-out; }
        @keyframes rpPulse { 0%{ transform:scale(1); } 35%{ transform:scale(1.35); } 100%{ transform:scale(1); } }
        .rp-runs { text-align:center; color:var(--amberw); font-weight:700; font-size:12px;
          letter-spacing:.1em; text-transform:uppercase; height:14px; }
        @media (prefers-reduced-motion:reduce){ .rp-ball.pitch,.rp-ball.hit,.rp-sh,.rp-score b.scored{ animation:none; } .rp-chip.leg{ animation:none; opacity:0; } .rp-chip.leg.stay{ animation:none; opacity:1; } }
        /* demo-replay (only with ?demo in the URL) */
        .demo-launch { position:fixed; left:10px; bottom:10px; z-index:60; padding:6px 10px;
          font-family:'Saira Condensed',sans-serif; font-weight:700; font-size:12px; letter-spacing:.1em;
          background:#0E1A3A; color:var(--amberw); border:1px solid var(--amberw); border-radius:8px; cursor:pointer; }
        .demo-stop { position:fixed; left:8px; top:8px; z-index:60; width:22px; height:22px; padding:0;
          background:transparent; color:rgba(255,255,255,.28); border:none; font-size:12px; cursor:pointer; }
        .theme-bar .theme-label { font-weight:700; color:var(--white); font-size:15px; }
        .theme-bar .theme-swatches { display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
        .inning-cell {
          display: flex; flex-direction: column; justify-content: center;
          align-items: center; padding: 0 14px;
        }
        .inning-cell .arrow { font-size: 14px; color: var(--red); line-height: 1; }
        .inning-cell .num {
          font-family: 'Saira Condensed', sans-serif; font-size: 34px;
          font-weight: 700; line-height: 1.05;
        }
        .inning-cell .lbl { font-size: 10px; letter-spacing: .3em; color: var(--powder); }

        /* ---- field row: lamps + diamond ---- */
        .fieldrow {
          display: grid; grid-template-columns: 1fr; gap: 10px; margin-bottom: 14px;
        }
        @media (min-width: 560px) { .fieldrow { grid-template-columns: 1fr 1fr; } }
        .lamps {
          display: flex; justify-content: center; align-items: center; gap: 22px;
          background: var(--navy-deep); border: 1px solid var(--line);
          border-radius: 6px; padding: 10px 8px 12px;
        }
        .lampgroup { text-align: center; }
        .lampgroup .glabel {
          font-size: 11px; letter-spacing: .28em; color: var(--powder);
          margin-bottom: 6px; text-transform: uppercase;
        }
        .lamp {
          display: inline-block; width: 16px; height: 16px; border-radius: 50%;
          background: #1A2C60; border: 1px solid #2B4480; margin: 0 4px;
          transition: background .12s, box-shadow .12s;
        }
        .lamp.on.white { background: var(--white); box-shadow: 0 0 12px var(--powder); border-color: var(--white); }
        .lamp.on.red { background: var(--red); box-shadow: 0 0 12px var(--red); border-color: var(--red); }
        button.pitchbtn {
          background: transparent; border: 1px solid var(--line); border-radius: 6px;
          padding: 4px 10px 2px; cursor: pointer; color: inherit;
          font-family: inherit;
        }
        button.pitchbtn:focus-visible { outline: 2px solid var(--white); outline-offset: 2px; }
        .pcount {
          font-family: 'Saira Condensed', sans-serif; font-weight: 700;
          font-size: 22px; line-height: 1; color: var(--white);
        }
        .plimit-tag {
          font-size: 9px; letter-spacing: .18em; font-weight: 800;
          color: var(--red); margin-top: 2px;
        }
        .plimit-tag.warn { color: var(--amberw); }
        button.pitchbtn.warn { border-color: var(--amberw); }
        button.pitchbtn.warn .pcount { color: var(--amberw); }
        button.pitchbtn.over {
          border-color: var(--red);
          animation: plimit-pulse 1.2s ease-in-out infinite;
        }
        button.pitchbtn.over .pcount { color: var(--red); }
        @keyframes plimit-pulse {
          0%, 100% { box-shadow: 0 0 0 0 rgba(232,41,28,.55); }
          50% { box-shadow: 0 0 0 7px rgba(232,41,28,0); }
        }
        .limitcard { margin-top: 16px; }
        .limitrow { display: grid; grid-template-columns: 90px 1fr; gap: 10px; align-items: center; }
        .limithint { font-size: 13px; color: var(--powder); letter-spacing: .04em; }
        .togglerow { display: flex; align-items: center; gap: 10px; cursor: pointer;
          padding: 8px 12px; border: 1px solid var(--line); border-radius: 12px;
          background: rgba(255,255,255,.05); }
        .togglerow input { width: 18px; height: 18px; flex: none; accent-color: var(--amberw); margin: 0; }
        .togglerow span { font-size: 13px; color: var(--powder); letter-spacing: .04em; line-height: 1.3; }
        .license-card { max-width: 420px; margin: 24px auto 0; }
        .license-sub { color: var(--powder); font-size: 14px; margin: 4px 0 14px; line-height: 1.4; }
        .license-in {
          font-family: 'Saira Condensed', sans-serif; letter-spacing: .08em;
          text-align: center; font-size: 14px; padding: 11px 8px;
        }
        .license-err { color: var(--red); font-size: 13px; margin-top: 8px; letter-spacing: .03em; }
        .license-foot { color: var(--powder); font-size: 11px; text-align: center; margin-top: 12px; letter-spacing: .06em; }
        .setup-msg {
          text-align: center; font-size: 13px; color: var(--amberw);
          letter-spacing: .05em; margin-top: 8px;
        }
        textarea.import-box {
          min-height: 110px; resize: vertical; margin-bottom: 12px;
          font-family: 'Saira Condensed', sans-serif; font-size: 11px;
        }

        .diamond-card {
          position: relative; margin-bottom: 14px;
          background: var(--navy-deep); border: 1px solid var(--line);
          border-radius: 6px; padding: 22px 8px 8px; display: flex; flex-direction: column;
          align-items: center; justify-content: center;
        }
        .diamond { width: 100%; max-width: 250px; height: auto; touch-action: none; }
        .count-corner { position: absolute; left: 12px; bottom: 12px; }
        .crow { display: flex; align-items: center; gap: 4px; margin-top: 4px; }
        .crow span {
          width: 12px; font-size: 11px; font-weight: 800; color: var(--powder);
          letter-spacing: .05em;
        }
        .lamp.mini { width: 11px; height: 11px; margin: 0; }
        .diamond-card .pitchbtn.corner-r {
          position: absolute; right: 12px; bottom: 12px; padding: 4px 8px 3px;
        }
        .diamond-card .pitchbtn.corner-r .pcount { font-size: 18px; }
        .diamond-hint {
          position: absolute; top: 6px; left: 0; right: 0;
          font-size: 10px; letter-spacing: .18em; color: var(--powder);
          text-transform: uppercase; text-align: center;
        }
        .basegrab { cursor: grab; touch-action: none; }
        .basepad {
          fill: #1A2C60; stroke: #3D6FB4; stroke-width: 2;
          transition: fill .12s, filter .12s, opacity .12s;
        }
        .basepad.occ {
          fill: var(--white); stroke: var(--white);
          filter: drop-shadow(0 0 8px rgba(255,255,255,.7));
        }
        .basepad.dragging { opacity: .35; }
        .basepad.droptarget {
          stroke: var(--amberw); stroke-dasharray: 5 3;
          fill: rgba(245, 197, 24, .22);
          filter: drop-shadow(0 0 8px rgba(245, 197, 24, .65));
        }
        .ghost-runner {
          fill: var(--white); opacity: .9; pointer-events: none;
          filter: drop-shadow(0 0 10px rgba(255,255,255,.8));
        }
        .home-hot { filter: drop-shadow(0 0 9px rgba(255,255,255,.9)); }
        .base-name {
          fill: var(--white); font-family: 'Saira Condensed', sans-serif;
          font-size: 12px; font-weight: 700; letter-spacing: .04em;
          pointer-events: none; paint-order: stroke;
          stroke: rgba(20,32,74,.85); stroke-width: 3px;
        }


        /* ---- linescore ---- */
        .linescore-wrap { overflow-x: auto; margin-bottom: 14px; border-radius: 6px; border: 1px solid var(--line); }
        table.linescore { border-collapse: collapse; width: 100%; min-width: 480px; background: var(--navy-deep); }
        .linescore th, .linescore td {
          font-family: 'Saira Condensed', sans-serif; font-size: 14px;
          padding: 6px 9px; text-align: center; border-bottom: 1px solid var(--line);
        }
        .linescore th { color: var(--powder); font-weight: 500; font-size: 11px; }
        .linescore td.tm { font-family: 'Saira Condensed'; font-weight: 700; letter-spacing: .08em; text-align: left; text-transform: uppercase; font-size: 13px; }
        .linescore td.rhe { color: var(--white); font-weight: 700; border-left: 1px solid var(--line); }
        .linescore td.cur { background: var(--royal); }

        .ticker {
          text-align: center; font-size: 15px; letter-spacing: .06em;
          color: var(--powder); min-height: 22px; margin-bottom: 12px;
        }
        .ticker-btn { width: 100%; background: none; border: none; cursor: pointer; }
        .ticker-hint { color: var(--line); font-size: 12px; letter-spacing: .04em; }
        .pbp-list { max-height: 60vh; overflow-y: auto; text-align: left; margin: 6px 0 12px; }
        .pbp-inn { font-weight: 700; color: var(--amberw); font-size: 13px; letter-spacing: .08em; margin: 10px 0 4px; }
        .pbp-row { margin-bottom: 4px; }
        .pbp-tap { display: block; width: 100%; text-align: left; background: rgba(255,255,255,.04); border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; cursor: pointer; color: var(--white); }
        .pbp-bat { font-weight: 700; margin-right: 8px; }
        .pbp-text { color: var(--powder); }
        .pbp-seq { display: block; font-size: 11px; color: var(--line); margin-top: 3px; letter-spacing: .04em; }
        .pbp-edit { display: flex; gap: 6px; align-items: center; }
        .pbp-edit .dg-in { flex: 1; }

        .atbat-card {
          background: var(--navy-deep); border: 1px solid var(--line);
          border-radius: 6px; padding: 12px 14px; margin-bottom: 12px;
          display: flex; justify-content: space-between; align-items: baseline; gap: 8px;
          width: 100%; cursor: pointer; text-align: left; color: inherit;
          font-family: inherit;
        }
        .atbat-card:active { border-color: var(--powder); }
        .atbat-edit { color: var(--powder); font-size: 11px; letter-spacing: .08em; text-transform: uppercase; flex-shrink: 0; align-self: center; }
        .atbat-card .who { font-size: 20px; font-weight: 700; letter-spacing: .04em; }
        .atbat-card .who small { color: var(--powder); font-weight: 500; margin-left: 6px; }
        .atbat-card .statline { font-family: 'Saira Condensed', sans-serif; font-size: 12px; color: var(--powder); white-space: nowrap; }

        /* ---- opposing pitcher strip ---- */
        button.d3k-banner {
          width: 100%; margin-bottom: 8px; padding: 10px 8px;
          background: transparent; border: 1px dashed var(--amberw); border-radius: 8px;
          color: var(--amberw); font-family: 'Saira Condensed', sans-serif;
          font-size: 14px; letter-spacing: .04em; cursor: pointer;
        }
        button.d3k-banner strong { font-weight: 700; }
        .cp-banner { display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;
          width:100%; margin:6px 0; padding:8px 12px; border:1px solid var(--amberw); border-radius:12px;
          background:rgba(245,197,24,.10); color:var(--amberw); font-size:13px; }
        .cp-banner strong { font-weight:700; color:#fff; }
        .cp-acts { display:flex; gap:6px; }
        .cp-acts .dg { padding:6px 10px; font-size:12px; }
        .cp-banner.d3k { border-color:var(--powder); background:rgba(169,197,232,.10); color:var(--powder); }
        .cp-banner.rule { border-color:var(--red); background:rgba(224,49,49,.12); color:var(--red); }
        .cp-banner.rule strong { color:#fff; }
        button.d3k-banner.tagup { border-color: var(--powder); color: var(--powder); }
        table.lineup tr.retired td { color: var(--powder); opacity: .7; font-style: italic; }
        table.lineup tr.retired em { font-style: normal; opacity: .8; }
        .sub-list { display: flex; flex-direction: column; gap: 5px; max-height: 44vh; overflow-y: auto; margin-bottom: 8px; }
        .lu-row { display: flex; align-items: center; gap: 5px; padding: 3px 2px; border-radius: 8px; }
        .lu-row.open { background: rgba(255,255,255,.06); }
        .lu-idx { flex: none; width: 16px; text-align: right; color: var(--powder); font-weight: 700; font-size: 13px; }
        .lu-row .dg-in { padding: 7px 6px; font-size: 14px; width: auto; min-width: 0; box-sizing: border-box; }
        .lu-num { flex: 0 0 34px; width: 34px; text-align: center; }
        .lu-name { flex: 1 1 auto; min-width: 0; }
        .lu-pos { flex: 0 0 44px; width: 44px; text-align: center; }
        .lu-tag { flex: none; font-size: 11px; color: var(--amberw); font-weight: 700; white-space: nowrap; }
        .lu-more { flex: none; width: 28px; height: 32px; border: 1px solid var(--line); background: rgba(255,255,255,.04); color: var(--powder); border-radius: 8px; cursor: pointer; font-size: 15px; line-height: 1; padding: 0; }
        button.sub-row {
          display: flex; justify-content: space-between; align-items: center; gap: 8px;
          background: #18295A; border: 1px solid var(--line); border-radius: 6px;
          padding: 9px 10px; color: var(--white); font-family: 'Saira Condensed', sans-serif;
          font-size: 15px; text-align: left; cursor: pointer;
        }
        button.sub-row.sel { border-color: var(--amberw); background: #1E335F; }
        .sub-tag { font-size: 12px; color: var(--amberw); font-weight: 700; white-space: nowrap; }
        .sub-form { display: flex; gap: 6px; align-items: stretch; margin-bottom: 6px; }
        .sub-form .dg-in { flex: 1; }
        .sub-hint { font-size: 11.5px; color: var(--powder); opacity: .85; margin: 7px 0 0; line-height: 1.35; }
        .sub-hint b { color: var(--white); font-weight: 700; }
        .order-state { font-size: 12px; color: var(--amberw); margin: 0 0 8px; letter-spacing: .02em; }
        button.rm-spot { width: 100%; margin-top: 8px; color: var(--red); border-color: var(--line); font-size: 13px; }
        .pn-wrap { display: flex; align-items: center; gap: 5px; min-width: 0; }
        .pn-wrap .dg-in { flex: 1 1 auto; min-width: 0; width: auto; max-width: none; padding: 6px 6px; font-size: 13px; box-sizing: border-box; }
        .pn-wrap .jersey-in { width: 38px; min-width: 38px; flex: none; }
        b.dtag {
          background: var(--amber); color: var(--deep); border-radius: 4px;
          font-family: 'Saira Condensed', sans-serif; font-size: 11px; font-weight: 700;
          padding: 1px 5px; letter-spacing: .02em;
        }
        .uer-row {
          display: flex; justify-content: space-between; align-items: center;
          margin-top: 10px; font-family: 'Saira Condensed', sans-serif;
          font-size: 13px; color: var(--powder);
        }
        .uer-ctl { display: flex; align-items: center; gap: 8px; }
        .uer-ctl button.dg { padding: 4px 12px; font-size: 16px; }
        .uer-ctl b { font-family: 'Saira Condensed', sans-serif; min-width: 16px; text-align: center; color: var(--white); }
        .dec-block { margin-bottom: 12px; }
        .dec-label { font-family: 'Saira Condensed', sans-serif; font-weight: 700; font-size: 14px; color: var(--powder); margin-bottom: 5px; letter-spacing: .03em; }
        .dec-row { display: flex; flex-wrap: wrap; gap: 6px; }
        .dec-row button.dg { flex: 0 1 auto; padding: 8px 12px; font-size: 14px; }
        .dec-note { font-size: 12px; color: var(--powder); opacity: .8; margin-top: 4px; }
        button.pstrip {
          width: 100%; display: flex; justify-content: space-between; align-items: baseline;
          gap: 10px; flex-wrap: wrap; cursor: pointer; text-align: left;
          background: var(--navy-deep); border: 1px solid var(--line); border-radius: 6px;
          padding: 8px 12px; margin-bottom: 12px; color: var(--white);
          font-family: 'Saira Condensed', sans-serif;
        }
        button.pstrip:focus-visible { outline: 2px solid var(--white); outline-offset: 2px; }
        .pstrip-who { font-size: 15px; font-weight: 700; letter-spacing: .04em; }
        .pstrip-who small { color: var(--powder); font-weight: 500; }
        .pstrip-line { font-family: 'Saira Condensed', sans-serif; font-size: 11px; color: var(--powder); }
        .pstrip-np { font-family: 'Saira Condensed', sans-serif; font-size: 12px; font-weight: 700; }
        button.pstrip.warn { border-color: var(--amberw); }
        button.pstrip.warn .pstrip-np { color: var(--amberw); }
        button.pstrip.over { border-color: var(--red); animation: plimit-pulse 1.2s ease-in-out infinite; }
        button.pstrip.over .pstrip-np { color: var(--red); }

        /* ---- buttons ---- */
        .btnrow { display: grid; gap: 8px; margin-bottom: 8px; }
        .r3 { grid-template-columns: repeat(3, 1fr); }
        .r4 { grid-template-columns: repeat(4, 1fr); }
        .r5 { grid-template-columns: repeat(5, 1fr); }
        .r5 button.dg { font-size: 14px; padding: 12px 2px; }
        .r6 { grid-template-columns: repeat(6, 1fr); gap: 5px; }
        .r6 button.dg { font-size: 12px; padding: 12px 2px; letter-spacing: .02em; }
        button.dg {
          font-family: 'Saira Condensed', sans-serif; font-weight: 700;
          font-size: 16px; letter-spacing: .08em; text-transform: uppercase;
          padding: 12px 4px; border-radius: 6px; cursor: pointer;
          border: 1px solid var(--line); background: var(--royal); color: var(--white);
          transition: transform .05s, background .12s;
        }
        button.dg:active { transform: scale(.97); }
        button.dg:focus-visible { outline: 2px solid var(--white); outline-offset: 2px; }
        button.dg.count { background: #1B3E74; }
        button.dg.hit { background: var(--white); border-color: var(--white); color: var(--navy-deep); }
        button.dg.outb { background: #7E1812; border-color: var(--red); color: #FFD9D5; }
        button.dg.ghost { background: transparent; color: var(--powder); }
        button.dg:disabled { opacity: .35; cursor: default; }

        /* ---- lineup table ---- */
        .lineup-wrap { border: 1px solid var(--line); border-radius: 6px; overflow: hidden; margin-top: 16px; }
        .lu-row.dragging, .prow.dragging { opacity:.6; }
        .lu-row.dragging { box-shadow:0 0 0 2px var(--amberw) inset; border-radius:8px; }
        .lineup-head {
          display: flex; justify-content: space-between; align-items: baseline; gap: 8px;
          padding: 8px 12px;
          background: var(--navy-deep); font-size: 12px; letter-spacing: .25em;
          color: var(--powder); text-transform: uppercase;
        }
        /* the title may wrap; the stat headers never do, or they fall out of
           line with the columns below (K was dropping to a second row) */
        .lineup-head > span:first-child { flex: 1 1 auto; min-width: 0; }
        table.lineup { width: 100%; border-collapse: collapse; background: rgba(20,32,74,.6); }
        .lineup td {
          padding: 8px 10px; border-top: 1px solid var(--line);
          font-size: 15px; cursor: pointer;
        }
        .lineup td.num { font-family: 'Saira Condensed', sans-serif; color: var(--powder); width: 28px; font-size: 12px; }
        .lineup td.stat { font-family: 'Saira Condensed', sans-serif; font-size: 12px; color: var(--powder);
          white-space: nowrap; width: 154px; padding-right: 12px; }
        /* one fixed cell per stat so every value sits under its header */
        .lineup td.stat i, .lh-stats i {
          display: inline-block; width: 26px; text-align: right; font-style: normal;
          font-variant-numeric: tabular-nums; }
        .lineup td.stat i.hab, .lh-stats i:first-child { width: 46px; }
        .lh-stats { display: inline-block; letter-spacing: 0; white-space: nowrap; flex: 0 0 auto; }
        .lh-stats i { font-size: 11px; }
        .lineup tr.cur td { background: var(--royal); color: var(--white); }
        .lineup tr.cur td.stat { color: var(--white); }

        /* ---- play-by-play log ---- */
        button.loghead {
          width: 100%; border: none; cursor: pointer; font-family: inherit;
          font-weight: 700;
        }
        button.loghead:focus-visible { outline: 2px solid var(--white); outline-offset: -2px; }
        .gamelog { max-height: 300px; overflow-y: auto; background: rgba(20,32,74,.6); }
        .log-row {
          display: grid; grid-template-columns: 34px 1fr; gap: 8px;
          padding: 6px 12px; border-top: 1px solid var(--line); font-size: 14px;
          align-items: baseline;
        }
        .log-inn {
          font-family: 'Saira Condensed', sans-serif; font-size: 11px;
          color: var(--powder);
        }
        .log-row.pa strong { color: var(--white); font-weight: 700; letter-spacing: .03em; }
        .log-seq { color: var(--powder); font-size: 13px; }
        .log-res { color: var(--white); }
        .log-open { color: var(--amberw); font-style: italic; font-size: 13px; }
        .log-row.info .log-txt { color: var(--powder); font-style: italic; font-size: 13px; }
        .log-row.play .log-txt { color: var(--white); }

        /* ---- pitcher log in modal ---- */
        .plog { margin-bottom: 12px; border: 1px solid var(--line); border-radius: 6px; overflow: hidden; }
        .plog-row {
          display: grid; grid-template-columns: 1fr auto; align-items: center;
          gap: 8px; padding: 6px 8px; border-bottom: 1px solid var(--line);
          font-size: 13px; text-align: left;
        }
        .plog-row:last-child { border-bottom: none; }
        .plog-row.cur { background: var(--royal); }
        .plog-row.head { background: rgba(20,32,74,.8); }
        .plog-row.head .plog-stats span { color: var(--powder); font-size: 10px; }
        .plog-row.total { background: rgba(20,32,74,.8); }
        .plog-name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .plog-name.done { color: var(--powder); }
        input.plog-name { max-width: 110px; padding: 4px 6px; font-size: 13px; }
        .plog-stats {
          display: grid; grid-template-columns: repeat(8, 23px);
          font-family: 'Saira Condensed', sans-serif; font-size: 12px;
          text-align: right; white-space: nowrap;
        }

        /* ---- setup ---- */
        .setup-grid { display: grid; gap: 18px; grid-template-columns: 1fr; }
        @media (min-width: 640px) { .setup-grid { grid-template-columns: 1fr 1fr; } }
        .setup-card { background: var(--navy-deep); border: 1px solid var(--line); border-radius: 6px; padding: 14px; }
        .setup-card h2 { margin: 0 0 10px; font-size: 13px; letter-spacing: .3em; color: var(--powder); text-transform: uppercase; font-weight: 700; }
        input.dg-in, select.dg-sel {
          font-family: 'Saira Condensed', sans-serif; font-size: 15px;
          background: #18295A; color: var(--white); border: 1px solid var(--line);
          border-radius: 4px; padding: 7px 8px; width: 100%;
        }
        input.dg-in:focus, select.dg-sel:focus { outline: 2px solid var(--white); outline-offset: 1px; }
        .prow {
          display: grid; grid-template-columns: 30px 46px 1fr 64px 24px; gap: 6px;
          align-items: center; margin-bottom: 6px; transition: transform .12s ease;
        }
        .jersey-in { text-align: center; padding: 0 4px; }
        .prow.dragging .dg-in, .prow.dragging .dg-sel { border-color: var(--amberw); }
        button.drag-handle {
          display: flex; flex-direction: column; align-items: center; justify-content: center;
          gap: 2px; min-height: 46px; min-width: 38px; padding: 0 4px;
          background: rgba(255,255,255,.05); border: 1px solid var(--line);
          border-radius: 6px; color: var(--powder); cursor: grab; touch-action: none;
          font-family: 'Saira Condensed', sans-serif; font-size: 13px; line-height: 1;
        }
        button.drag-handle:active { cursor: grabbing; border-color: var(--amberw); color: var(--amberw); }
        .drag-handle .grip { font-size: 15px; line-height: .6; opacity: .8; letter-spacing: 1px; }
        button.drag-handle:active { background: var(--amberw); color: #0A1A33; }
        .drag-handle:active .grip { opacity: 1; }
        .prow .n { font-family: 'Saira Condensed', sans-serif; font-size: 12px; color: var(--powder); text-align: right; }
        button.rm {
          background: transparent; border: 1px solid var(--line); border-radius: 4px;
          color: var(--powder); font-size: 16px; line-height: 1; height: 30px;
          cursor: pointer; padding: 0;
        }
        button.rm:hover { color: var(--red); border-color: var(--red); }
        button.dg.addrow { width: 100%; margin-top: 4px; font-size: 13px; padding: 8px 4px; border-style: dashed; }
        button.dg.rosterbtn { font-size: 11px; padding: 8px 4px; }
        button.roster-load {
          flex: 1; background: transparent; border: none; cursor: pointer; text-align: left;
          font-family: 'Saira Condensed', sans-serif; font-size: 15px; font-weight: 700;
          color: var(--white); padding: 4px 0;
        }
        button.roster-load:hover { color: var(--amberw); }
        .roster-n { color: var(--powder); font-weight: 500; font-size: 12px; }
        .teamname-in { margin-bottom: 10px; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; }

        /* Scan lineup card — the fast path, sitting above the manual entry */
        .scan-bar {
          display: flex; align-items: center; gap: 12px; cursor: pointer;
          padding: 12px 14px; border-radius: 12px; margin-bottom: 12px;
          background: linear-gradient(180deg, rgba(43,90,160,.30), rgba(19,74,142,.18));
          border: 1px solid rgba(245,197,24,.35);
          box-shadow: inset 0 1px 0 rgba(255,255,255,.06), 0 8px 22px -12px rgba(0,0,0,.7);
          transition: border-color .15s, transform .06s, background .15s;
        }
        .scan-bar:hover { border-color: rgba(245,197,24,.65); background: linear-gradient(180deg, rgba(43,90,160,.40), rgba(19,74,142,.24)); }
        .scan-bar:active { transform: scale(.995); }
        .scan-bar.busy { cursor: default; opacity: .85; }
        .scan-bar:focus-within { outline: 2px solid var(--amber); outline-offset: 2px; }
        .scan-ico {
          flex: 0 0 auto; width: 38px; height: 38px; border-radius: 10px;
          display: grid; place-items: center; color: var(--navy);
          background: linear-gradient(180deg, #FFD84D, var(--amber));
          box-shadow: 0 6px 16px -6px rgba(245,197,24,.8);
        }
        .scan-txt { display: flex; flex-direction: column; gap: 1px; min-width: 0; flex: 1; }
        .scan-txt b { font-size: 15px; letter-spacing: .02em; color: var(--white); font-weight: 700; }
        .scan-txt small { font-size: 11.5px; color: var(--powder); opacity: .85; }
        .scan-arrow { color: var(--powder); font-size: 20px; opacity: .55; flex: 0 0 auto; }
        .scan-spin {
          width: 17px; height: 17px; border-radius: 50%;
          border: 2px solid rgba(20,32,74,.35); border-top-color: var(--navy);
          animation: scanspin .7s linear infinite;
        }
        @keyframes scanspin { to { transform: rotate(360deg); } }
        .scan-msg { font-size: 12px; margin: -4px 2px 12px; line-height: 1.4; }
        .scan-msg.ok { color: #3ad07a; }
        .scan-msg.err { color: #E8915A; }

        /* ---- modal ---- */
        .modal-back {
          position: fixed; inset: 0; background: rgba(8,14,36,.8);
          display: flex; align-items: center; justify-content: center; z-index: 50;
          padding: 16px; overflow-y: auto;
        }
        .modal {
          background: var(--navy-deep); border: 1px solid var(--white);
          border-radius: 8px; padding: 18px; width: 100%; max-width: 400px; text-align: center;
          max-height: 90vh; overflow-y: auto; margin: auto;
        }
        .modal h3 { margin: 0 0 4px; font-size: 20px; letter-spacing: .06em; }
        /* Settings: one rhythm for every section instead of ad-hoc inline styles */
        .set-modal { max-width: 520px; text-align: left; }
        .set-group { border-top: 1px solid rgba(169,197,232,.16); margin-top: 18px; padding-top: 14px; }
        .set-group:first-of-type { border-top: 0; margin-top: 10px; padding-top: 0; }
        .gclock { display:block; margin:4px auto 0; padding:2px 8px; font-family:'Saira Condensed',sans-serif;
          font-size:12px; font-weight:700; letter-spacing:.06em; color:var(--powder);
          background:rgba(255,255,255,.06); border:1px solid var(--line); border-radius:999px;
          cursor:pointer; font-variant-numeric:tabular-nums; }
        .gclock.paused { color:#0A1A33; background:var(--amberw); border-color:var(--amberw); }
        /* Saved games: one card per game. The headline opens it; everything else
           lives behind the \u22EF so nine buttons don't wrap across the row. */
        .sg-card { position: relative; border: 1px solid var(--line); border-radius: 12px;
          margin-bottom: 8px; background: rgba(255,255,255,.03); }
        .sg-card.open { border-color: var(--amberw); }
        .sg-head { display: block; width: 100%; text-align: left; background: none; border: 0;
          padding: 12px 46px 12px 14px; cursor: pointer; font-family: 'Saira Condensed', sans-serif; }
        .sg-score { display: block; font-size: 15px; color: var(--white); line-height: 1.35; }
        .sg-score b { font-weight: 700; }
        .sg-dash { color: var(--powder); margin: 0 5px; }
        .sg-meta { display: block; margin-top: 3px; font-size: 11.5px; color: var(--powder);
          letter-spacing: .04em; }
        .sg-more { position: absolute; top: 8px; right: 8px; width: 32px; height: 32px;
          border-radius: 8px; background: rgba(255,255,255,.06); border: 1px solid var(--line);
          color: var(--powder); font-size: 16px; cursor: pointer; line-height: 1; }
        .sg-acts { border-top: 1px solid var(--line); padding: 8px; display: flex;
          flex-direction: column; gap: 6px; }
        .sg-act { width: 100%; text-align: left; padding: 10px 12px; border-radius: 9px;
          background: rgba(255,255,255,.05); border: 1px solid var(--line); color: var(--white);
          font-family: 'Saira Condensed', sans-serif; font-size: 13.5px; cursor: pointer; }
        .sg-act:active { background: rgba(255,255,255,.1); }
        .sg-act.danger { color: #ff9a9a; }
        .sg-inline { display: flex; gap: 6px; align-items: center; }
        .sg-inline .dg-in { flex: 1; min-width: 0; }
        /* team page */
        .tp-head { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; }
        .tp-head b { font-size: 18px; }
        .tp-rec { display: flex; align-items: baseline; gap: 10px; margin-bottom: 10px; }
        .tp-rec b { font-size: 22px; font-variant-numeric: tabular-nums; }
        .tp-rec span { font-size: 12.5px; color: var(--powder); }
        /* the club page owns the screen rather than floating in a card */
        .tp-screen { position: fixed; inset: 0; z-index: 60; background: var(--navy);
          display: flex; flex-direction: column; padding-top: env(safe-area-inset-top); }
        .tp-body { flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch;
          padding: 14px 16px 16px; }
        .tp-head b { flex: 1; min-width: 0; text-align: center; }
        .tp-edit { border: 1px solid var(--line); border-radius: 12px; padding: 12px 13px;
          background: rgba(255,255,255,.04); margin-bottom: 12px; }
        .tp-edit label { display: block; font-size: 11px; letter-spacing: .14em;
          text-transform: uppercase; color: var(--powder); margin-bottom: 10px; }
        .tp-edit label .dg-in { display: block; width: 100%; margin-top: 5px; text-transform: none; letter-spacing: 0; }
        .tp-edit-row { display: flex; gap: 10px; align-items: flex-end; flex-wrap: wrap; }
        .tp-edit-row .dg { flex: 1 1 auto; }
        /* input.dg-in and .tp-edit label are element+class selectors, so a bare
           .tf-num or .tp-crest loses to them however late it is declared.
           Everything below is qualified to outrank them. */
        .tp-edit label.tp-colour, .tp-edit label.tp-crest { flex: 0 0 auto; margin-bottom: 0; }
        .tp-edit label.tp-colour input.dg-in { width: 66px; height: 42px; padding: 2px 3px; }
        .tp-edit label.tp-crest { display: inline-flex; flex-direction: column; gap: 5px; cursor: pointer; }
        .tp-edit label.tp-crest .crest-box { display: flex; align-items: center; justify-content: center;
          width: 66px; height: 42px; margin-top: 5px; overflow: hidden;
          border: 1px dashed var(--line); border-radius: 8px; background: rgba(255,255,255,.05); }
        .tp-edit label.tp-crest .crest-box img { max-width: 100%; max-height: 100%; object-fit: contain; }
        .tp-edit label.tp-crest .crest-box span { font-size: 10.5px; line-height: 1.15; text-align: center;
          color: var(--powder); text-transform: none; letter-spacing: 0; }
        .tp-edit label.tp-crest input[type=file] { display: none; }
        .fx-lab { display: block; font-size: 11px; letter-spacing: .14em; text-transform: uppercase;
          color: var(--powder); margin: 0 0 12px; }
        .fx-lab input.fx-in { display: block; width: 100%; margin-top: 5px;
          text-transform: none; letter-spacing: 0; padding: 11px 10px; font-size: 16px; }
        .fx-two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
        .fx-two .dg { width: 100%; padding: 14px 6px; border-radius: 12px; font-size: 15px; }
        .fx-seg { display: flex; gap: 8px; margin-top: 6px; flex-wrap: wrap; }
        .fx-seg button { padding: 11px 16px; border-radius: 11px; font-size: 14px; font-weight: 700;
          border: 1px solid var(--line); background: transparent; color: var(--white);
          font-family: 'Saira Condensed', sans-serif; cursor: pointer;
          text-transform: none; letter-spacing: 0; }
        .fx-seg button.on { background: var(--amberw); border-color: var(--amberw); color: #16213F; }
        .fx-crest { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 14px; }
        .fx-thumb { display: flex; align-items: center; justify-content: center; cursor: pointer;
          width: 62px; height: 62px; flex: none; border: 1px solid var(--line); border-radius: 12px;
          background: rgba(255,255,255,.05); overflow: hidden; }
        .fx-thumb img { max-width: 100%; max-height: 100%; object-fit: contain; }
        .fx-thumb span { font-size: 10px; color: var(--powder); }
        .fx-thumb input { display: none; }
        .fx-crest label.fx-pick, .fx-crest button.fx-pick {
          display: inline-flex; align-items: center; gap: 7px; cursor: pointer;
          padding: 11px 14px; border-radius: 11px; font-size: 14px; font-weight: 700;
          border: 1px solid var(--line); background: transparent; color: var(--white);
          font-family: 'Saira Condensed', sans-serif; text-transform: none; letter-spacing: 0; }
        .fx-crest label.fx-pick input { display: none; }
        .fx-crest label.fx-pick i { width: 17px; height: 17px; border-radius: 5px; display: inline-block; }
        .fx-rosthead { display: flex; align-items: flex-start; gap: 8px; margin-bottom: 7px; }
        .fx-rosthead span { flex: 1; font-size: 12.5px; line-height: 1.4; color: var(--powder); }
        .fx-rosthead .dg { flex: none; padding: 9px 14px; font-size: 13px; border-radius: 10px; }
        .lc-card { border: 1px solid var(--line); border-radius: 12px; padding: 10px;
          background: rgba(255,255,255,.035); margin-bottom: 14px; }
        .lc-row { display: flex; gap: 6px; align-items: center; margin-bottom: 6px;
          height: 38px; transition: transform .12s ease; }
        .lc-row.dragging { transition: none; }
        .lc-row.dragging input, .lc-row.dragging select { border-color: var(--amberw); }
        button.lc-ord { flex: 0 0 30px; height: 38px; padding: 0; cursor: grab;
          display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px;
          border: 1px solid var(--line); border-radius: 9px; background: rgba(255,255,255,.05);
          font-family: 'Saira Condensed', sans-serif; touch-action: none; }
        button.lc-ord b { font-size: 13px; font-weight: 700; color: var(--white);
          font-variant-numeric: tabular-nums; line-height: 1; }
        button.lc-ord i { font-style: normal; font-size: 10px; line-height: 1; color: var(--powder); }
        .lc-row.dragging button.lc-ord { background: var(--amberw); border-color: var(--amberw); }
        .lc-row.dragging button.lc-ord b, .lc-row.dragging button.lc-ord i { color: #16213F; }
        .lc-row input.lc-num { flex: 0 0 46px; width: 46px; text-align: center; padding: 9px 2px; }
        .lc-row input.lc-name { flex: 1 1 auto; width: auto; min-width: 0; padding: 9px 8px; }
        .lc-row select.lc-pos { flex: 0 0 70px; width: 70px; padding: 9px 2px; }
        .lc-row button.lc-x { flex: 0 0 32px; width: 32px; padding: 0; font-size: 18px; line-height: 1; }
        button.dg.lc-add { width: 100%; margin-top: 4px; border-style: dashed; font-size: 14px; padding: 10px 4px; }
        button.dg.danger-btn { border-color: var(--red); color: #FF8C84; background: transparent; }
        button.gcard { width: 100%; text-align: left; cursor: pointer;
          font-family: 'Saira Condensed', sans-serif; color: var(--white); }
        button.gcard:active { transform: scale(.995); }
        .gc-go { flex: none; margin-left: 8px; font-size: 20px; line-height: 1; color: var(--powder); }
        .tf-h { font-size: 17px; margin: 16px 0 4px; }
        .tf-note { font-size: 12.5px; line-height: 1.45; color: var(--powder);
          text-transform: none; letter-spacing: 0; margin: 0 0 10px; }
        .tf-row { display: flex; gap: 6px; margin-bottom: 6px; align-items: center; }
        .tf-row input.tf-num { width: 50px; flex: 0 0 50px; text-align: center; padding: 8px 2px; }
        .tf-row input.tf-name { flex: 1 1 auto; width: auto; min-width: 0; padding: 8px; }
        .tf-row select.tf-pos { width: 72px; flex: 0 0 72px; padding: 8px 2px; }
        .tf-row button.tf-x { flex: 0 0 34px; width: 34px; padding: 0; font-size: 18px; line-height: 1; }
        .tp-share h3 { font-size: 19px; margin: 2px 0 7px; }
        .tp-share p { font-size: 13.5px; line-height: 1.5; color: var(--powder);
          text-transform: none; letter-spacing: 0; margin: 0 0 14px; }
        .tp-row { display: flex; align-items: center; justify-content: space-between;
          padding: 11px 0; border-bottom: 1px solid var(--line); font-size: 15px; }
        .tp-row b { font-weight: 700; color: var(--powder); }
        .tp-row b.on { color: var(--white); }
        .tp-row.names { border-bottom: 0; flex-wrap: wrap; gap: 10px; }
        .tp-url { border: 1px solid var(--line); border-radius: 12px; padding: 12px 14px;
          margin: 12px 0 10px; font-size: 13.5px; word-break: break-all; color: var(--white);
          background: rgba(255,255,255,.04); text-transform: none; letter-spacing: 0; }
        .tp-two { display: grid; grid-template-columns: 1fr 1fr; gap: 9px; }
        .tp-two .dg { width: 100%; padding: 13px 6px; border-radius: 12px; font-size: 14px; }
        .tp-seg { display: flex; gap: 8px; }
        .tp-seg button { padding: 11px 15px; border-radius: 11px; font-size: 14px; font-weight: 700;
          border: 1px solid var(--line); background: transparent; color: var(--powder);
          font-family: 'Saira Condensed', sans-serif; cursor: pointer; }
        .tp-seg button.on { background: var(--amberw); border-color: var(--amberw); color: #16213F; }
        .tp-season { display: flex; align-items: center; justify-content: space-between; gap: 10px;
          margin-bottom: 4px; }
        .tp-season b { font-size: 19px; }
        .tp-rec { font-size: 13px; color: var(--powder); margin-bottom: 12px; }
        /* fixed along the bottom, the way a phone app does it */
        .tp-tabs { flex: none; display: grid; grid-template-columns: repeat(4,1fr); gap: 4px;
          padding: 11px 8px calc(11px + env(safe-area-inset-bottom));
          background: rgba(10,20,48,.96); border-top: 1px solid var(--line); }
        .tp-tabs button { background: none; border: 0; padding: 8px 0; cursor: pointer;
          font-family: 'Saira Condensed', sans-serif; font-size: 14px; font-weight: 700;
          color: var(--powder); letter-spacing: .03em; }
        .tp-tabs button.on { color: var(--amberw); }
        /* a game row, crest and all */
        .gcard { display: flex; align-items: center; gap: 10px; padding: 11px 12px;
          border: 1px solid var(--line); border-radius: 12px; margin-bottom: 8px;
          background: rgba(255,255,255,.035); }
        .gc-when { flex: 0 0 76px; font-size: 12.5px; font-weight: 700; display: flex;
          flex-direction: column; }
        .gc-when i { font-style: normal; font-size: 11px; color: var(--powder); font-weight: 500; }
        .gc-logo { width: 30px; height: 30px; object-fit: contain; border-radius: 50%;
          background: rgba(255,255,255,.07); flex: none; }
        .gc-logo.blank { background: #22345f; }
        .gc-opp { flex: 1; min-width: 0; display: flex; flex-direction: column; }
        .gc-opp b { font-size: 14.5px; font-weight: 700; overflow: hidden; text-overflow: ellipsis;
          white-space: nowrap; }
        .gc-opp i { font-style: normal; font-size: 11.5px; color: var(--powder); }
        .gc-time { flex: none; font-size: 13px; color: var(--powder); }
        .gc-res { flex: none; font-size: 15px; font-weight: 800; font-variant-numeric: tabular-nums; }
        .gc-res.W { color: var(--amberw); } .gc-res.L { color: var(--white); opacity: .75; }
        .tp-row { display: flex; align-items: center; gap: 10px; padding: 9px 2px;
          border-bottom: 1px solid rgba(169,197,232,.1); }
        .tp-when { flex: 0 0 74px; font-size: 12px; color: var(--powder); display: flex;
          flex-direction: column; }
        .tp-when i { font-style: normal; font-size: 10.5px; opacity: .75; }
        .tp-opp { flex: 1; min-width: 0; font-size: 14px; display: flex; flex-direction: column; }
        .tp-opp i { font-style: normal; font-size: 11px; color: var(--powder); }
        .tp-res { flex: 0 0 auto; font-size: 13.5px; font-weight: 700; font-variant-numeric: tabular-nums; }
        .tp-res.W { color: #3FB950; } .tp-res.L { color: #E5484D; }
        button.tm-top { width: 100%; background: none; border: 0; padding: 0; cursor: pointer;
          text-align: left; font-family: 'Saira Condensed', sans-serif; color: var(--white); }
        /* PuckLink-style home: the club is the front door, not the game. */
        .home-wrap { padding: 2px 0 30px; }
        .home-empty { color: var(--powder); font-size: 13px; line-height: 1.55; margin: 0 0 12px;
          text-transform: none; letter-spacing: 0; }
        .brand.big { margin-bottom: 18px; }
        .brand.big .brand-logo { height: 116px; max-width: 86%; }
        .home-hero { border: 1px solid var(--line); border-radius: 16px;
          background: rgba(255,255,255,.045); padding: 18px 16px 16px; margin-bottom: 14px; }
        .home-hero h2 { margin: 0 0 7px; font-size: 21px; font-weight: 800; line-height: 1.2; }
        .home-hero p { margin: 0 0 15px; font-size: 14px; line-height: 1.5; color: var(--powder); }
        button.dg.gold { background: var(--amberw); border-color: var(--amberw);
          color: #16213F; font-weight: 800; }
        .home-cta { width: 100%; font-size: 19px; padding: 16px 0; border-radius: 12px; }
        .home-alt { width: 100%; font-size: 16px; padding: 15px 0; border-radius: 12px; }
        .home-sec { font-size: 15px; font-weight: 800; letter-spacing: .02em; margin: 24px 0 9px; }
        .home-note { color: var(--powder); font-size: 13.5px; line-height: 1.5; margin: 0 0 8px; }
        button.dg.home-menu { display: flex; align-items: center; justify-content: space-between;
          width: 100%; margin-bottom: 8px; padding: 15px 16px; border-radius: 12px;
          font-size: 16px; text-align: left; }
        button.dg.home-menu b { color: var(--powder); font-weight: 700; font-size: 15px; }
        .home-row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 8px; }
        .home-row2 button.dg { width: 100%; border-radius: 12px; padding: 13px 6px; font-size: 14px; }
        .ev-card { display: block; width: 100%; text-align: left; font: inherit; color: var(--white);
          font-family: 'Saira Condensed', sans-serif; cursor: pointer; margin-bottom: 8px;
          border: 1px solid var(--line); border-top: 3px solid var(--amberw); border-radius: 14px;
          background: rgba(255,255,255,.045); padding: 13px 14px; }
        .ev-card b { display: block; font-size: 18px; font-weight: 800; }
        .ev-card span { display: block; font-size: 13px; color: var(--powder); margin-top: 3px; }
        .sgm { display: block; width: 100%; text-align: left; font: inherit; color: var(--white);
          font-family: 'Saira Condensed', sans-serif; cursor: pointer; margin-bottom: 7px;
          border: 1px solid var(--line); border-radius: 12px;
          background: rgba(255,255,255,.045); padding: 11px 13px; }
        .sgm b { font-size: 15px; font-weight: 700; }
        .sgm span { display: block; font-size: 12px; color: var(--powder); margin-top: 3px; }
        .tm-card { border: 1px solid var(--line); border-top: 3px solid var(--amberw);
          border-radius: 14px; padding: 14px 15px 15px; margin-bottom: 12px;
          background: rgba(255,255,255,.04); }
        .tm-top { display: flex; align-items: center; gap: 11px; }
        .tm-logo { width: 42px; height: 42px; object-fit: contain; border-radius: 50%;
          background: rgba(255,255,255,.07); flex: none; }
        .tm-logo.blank { background: #22345f; }
        .tm-id { flex: 1; min-width: 0; }
        .tm-id b { display: block; font-size: 17px; font-weight: 700; }
        .tm-id span { display: block; font-size: 12px; color: var(--powder); margin-top: 2px; }
        .tm-sub { margin-top: 8px; font-size: 13px; color: var(--powder); }
        .tm-next { margin-top: 9px; font-size: 14.5px; color: var(--white); }
        .tm-go { width: 100%; margin-top: 11px; font-size: 16px; padding: 14px 0; }
        .set-menu { display: flex; flex-direction: column; gap: 8px; margin-bottom: 4px; }
        .set-item { display: flex; align-items: center; gap: 12px; width: 100%;
          padding: 13px 14px; background: rgba(255,255,255,.05);
          border: 1px solid var(--line); border-radius: 12px; cursor: pointer;
          font-family: 'Saira Condensed', sans-serif; text-align: left; color: var(--white); }
        .set-item:active { border-color: var(--amberw); background: rgba(255,255,255,.09); }
        .set-item-ic { font-size: 20px; flex: none; }
        .set-item-tx { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
        .set-item-tx b { font-size: 15.5px; font-weight: 700; letter-spacing: .02em; }
        .set-item-tx span { font-size: 12px; color: var(--powder); }
        .set-item-ar { flex: none; font-size: 20px; color: var(--powder); }
        .set-sec { font-weight: 700; color: var(--powder); font-size: 12px; letter-spacing: .1em;
                   text-transform: uppercase; margin: 0 0 10px; }
        .set-hint { font-size: 12px; opacity: .68; line-height: 1.4; margin: 8px 0 0;
                    text-transform: none; letter-spacing: 0; }
        .set-foot { border-top: 1px solid rgba(169,197,232,.16); margin-top: 20px; padding-top: 14px; }
        .set-ver { font-size: 11px; opacity: .5; text-align: center; margin: 12px 0 0;
                   text-transform: none; letter-spacing: 0; }
        .set-code { background: #0E1A3A; border: 1px solid #2B5AA0; border-radius: 8px;
                    padding: 10px 12px; margin-bottom: 10px; }
        .season-modal { max-width: 680px; text-align: left; }
        .season-controls { display: flex; align-items: center; gap: 12px; margin: 8px 0 12px; }
        .season-controls select { flex: 1; }
        .season-gp { color: var(--powder); font-size: 13px; white-space: nowrap; }
        .season-tabs { display: flex; gap: 8px; margin-bottom: 12px; }
        .season-tabs .dg { flex: 1; }
        .season-table { overflow-x: auto; -webkit-overflow-scrolling: touch; border: 1px solid var(--line); border-radius: 10px; }
        .season-table table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
        .season-table th, .season-table td { padding: 7px 9px; text-align: right; font-size: 13px; white-space: nowrap; font-family: 'Saira Condensed', sans-serif; }
        .season-table th { position: sticky; top: 0; background: #16244f; color: var(--powder); cursor: pointer; user-select: none; font-weight: 700; border-bottom: 1px solid var(--line); }
        .season-table th.on { color: var(--amber); }
        .season-table th.l, .season-table td.l { text-align: left; position: sticky; left: 0; background: var(--navy-deep); z-index: 1; }
        .season-table th.l { background: #16244f; z-index: 3; }
        /* a visible edge so it's clear the name column is pinned while you scroll */
        .season-table th.l, .season-table td.l { box-shadow: 1px 0 0 var(--line); max-width: 150px;
          overflow: hidden; text-overflow: ellipsis; }
        .season-table th.t, .season-table td.t { text-align: left; }
        .season-table tbody tr:nth-child(odd) td { background: rgba(255,255,255,.03); }
        .season-table tbody tr:nth-child(odd) td.l { background: #101a3d; }
        .season-table td { color: var(--white); }
        .season-note { font-size: 11px !important; letter-spacing: .02em !important; text-transform: none !important; opacity: .7; margin: 10px 0 12px !important; }
        .modal p { margin: 0 0 14px; color: var(--powder); font-size: 13px; letter-spacing: .12em; text-transform: uppercase; }
        .modal p.limitstatus { font-weight: 700; }
        .recap-img {
          width: 100%; border-radius: 8px; border: 1px solid var(--line);
          margin-bottom: 8px; display: block;
        }
        .recap-hint {
          font-size: 11px !important; letter-spacing: .06em !important;
          text-transform: none !important;
        }
        .modal p.limitstatus.warn { color: var(--amberw); }
        .modal p.limitstatus.over { color: var(--red); }
        .modal .btnrow { grid-template-columns: 1fr; }

        .final-banner {
          text-align: center; background: var(--red); color: var(--white);
          font-weight: 800; letter-spacing: .3em; padding: 8px; border-radius: 6px;
          margin-bottom: 12px; text-transform: uppercase;
        }
        @media (prefers-reduced-motion: reduce) { .dg-root * { transition: none !important; } }
      `),
        React.createElement("div", { className: "shell" },
            gdHeader(),
            !licensed && (React.createElement("div", { className: "setup-card license-card" },
                gdEl("div",{className:"u-licenseArt"}),React.createElement("h2", null, "Activate DugoutIQ"),
                React.createElement("p", { className: "license-sub" }, "Enter the license key from your purchase receipt. You only do this once \u2014 after activation the app works fully offline."),
                React.createElement("input", { className: "dg-in license-in", value: licenseKey, onChange: (e) => setLicenseKey(e.target.value), onKeyDown: (e) => e.key === "Enter" && activate(), placeholder: "XXXXXXXX-XXXXXXXX-XXXXXXXX", "aria-label": "License key", autoComplete: "off" }),
                licenseErr && React.createElement("div", { className: "license-err" }, licenseErr),
                React.createElement("button", { className: "dg hit", style: { width: "100%", fontSize: 17, padding: "12px 0", marginTop: 10 }, onClick: activate, disabled: licenseBusy || !licenseKey.trim() }, licenseBusy ? "Verifying…" : "Activate"),
                React.createElement("p", { className: "license-foot" }, "Your license key is in your purchase receipt \u2014 activate once, works offline forever"))),
            licensed && phase === "setup" && homeMode && (() => {
                const mine = teams2.filter((t) => t.isMine);
                const nextFor = (t) => {
                    const k = lcName(t.name);
                    return schedule.filter((r) => !r.played
                        && (lcName(r.away) === k || lcName(r.home) === k))
                        .sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")))[0] || null;
                };
                const recOf = (t) => {
                    const k = lcName(t.name);
                    let w = 0, l = 0;
                    games.forEach((g) => {
                        const home = lcName(g.home && g.home.name) === k;
                        const away = lcName(g.away && g.away.name) === k;
                        if (!home && !away)
                            return;
                        const us = home ? g.homeRuns : g.awayRuns;
                        const them = home ? g.awayRuns : g.homeRuns;
                        if (us > them) w += 1; else if (them > us) l += 1;
                    });
                    return `${w}-${l}`;
                };
                const fmtWhen = (r) => {
                    if (!r) return "";
                    const d = r.date ? new Date(r.date + "T12:00:00") : null;
                    const day = d ? d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) : "";
                    const t12 = (() => { const p = String(r.time || "").split(":");
                        if (p.length < 2) return "";
                        let hh = parseInt(p[0], 10); const ap = hh >= 12 ? "PM" : "AM";
                        hh = hh % 12 || 12; return ` ${hh}:${p[1]} ${ap}`; })();
                    const k = lcName(r.away), opp = lcName(r.home) === k ? r.away : r.home;
                    return `${day}${t12}`;
                };
                // Events on the home screen come from both the schedule and the
                // saved games, so a tournament shows up the moment it is planned.
                const evNames = (() => {
                    const seen = [];
                    const push = (e) => { const x = String(e || "").trim();
                        if (x && !seen.some((y) => lc(y) === lc(x))) seen.push(x); };
                    schedule.forEach((r) => push(r.event));
                    games.forEach((r) => push(recEvent(r)));
                    return seen;
                })();
                const evSummary = (name) => {
                    const k = lc(name);
                    const gl = games.filter((r) => lc(recEvent(r)) === k);
                    const sl = schedule.filter((r) => lc(r.event || "") === k);
                    const who = [];
                    const add = (n) => { const x = lcName(n || ""); if (x && who.indexOf(x) < 0) who.push(x); };
                    gl.forEach((r) => { add(r.away && r.away.name); add(r.home && r.home.name); });
                    sl.forEach((r) => { add(r.away); add(r.home); });
                    const kind = (sl.find((r) => r.kind) || {}).kind
                        || (gl.length ? recType(gl[0]) : "tournament");
                    return { teams: who.length, played: gl.length, total: Math.max(sl.length, gl.length), kind };
                };
                const recent = games.slice().sort((x, y) => {
                    const d = (r) => (r.date || (r.snapshot && r.snapshot.game && r.snapshot.game.date) || "");
                    const dx = d(x), dy = d(y);
                    if (dx !== dy) return dx < dy ? 1 : -1;
                    return (y.savedAt || y.id || 0) - (x.savedAt || x.id || 0);
                }).slice(0, 3);
                return React.createElement(React.Fragment, null,
                    React.createElement("div", { className: "home-wrap" },gdEl("h1",{className:"u-pageTitle"},"Team hub"),
                        // A game left open stays open — leaving the scoring screen
                        // must never be the thing that loses it.
                        game && React.createElement("div", { className: "resume-card" },
                            React.createElement("b", null, game.over ? "Game finished" : "Game in progress"),
                            React.createElement("span", null,
                                `${teams.away.name} ${(game.linescore || []).reduce((n, r) => n + (r.away || 0), 0)}`
                                + ` \u2013 ${(game.linescore || []).reduce((n, r) => n + (r.home || 0), 0)} ${teams.home.name}`
                                + ` \u00b7 ${game.half === "bottom" ? "Bot" : "Top"} ${game.inning || 1}`),
                            React.createElement("button", { className: "dg gold", style: { width: "100%" }, onClick: () => setPhase("game") },
                                game.over ? "Open the final" : "Resume scoring")),
                        mine.length === 0 && React.createElement("div", { className: "home-hero" },
                            React.createElement("h2", null, "Scoring the same team all season?"),
                            React.createElement("p", null, "Save the team once. Its roster, crest, schedule and season stats carry through the year, and parents can follow along."),
                            React.createElement("button", { className: "dg gold home-cta", onClick: () => setTeamForm(blankTeamForm(null)) }, "Add your team")),
                        mine.map((t) => {
                            const nx = nextFor(t);
                            const k = lcName(t.name);
                            const opp = nx ? (lcName(nx.home) === k ? nx.away : nx.home) : "";
                            const atHome = nx ? lcName(nx.home) === k : false;
                            return React.createElement("div", { className: "tm-card", key: t.id },
                                React.createElement("button", { className: "tm-top", onClick: () => { setTeamPage(t.id); setTeamTab("schedule"); } },
                                    t.logo
                                        ? React.createElement("img", { className: "tm-logo", src: t.logo, alt: "" })
                                        : React.createElement("span", { className: "tm-logo blank", style: t.color
                                            ? { background: t.color2 ? `linear-gradient(135deg, ${t.color} 0 50%, ${t.color2} 50% 100%)` : t.color }
                                            : null }),
                                    React.createElement("div", { className: "tm-id" },
                                        React.createElement("b", null, t.name))),
                                React.createElement("div", { className: "tm-sub" },
                                    `${(t.seasons[t.seasons.length - 1] || {}).label || "Season"}, ${recOf(t)}, ${t.roster.length} players`),
                                React.createElement("div", { className: "tm-next" },
                                    nx ? `Next: ${fmtWhen(nx)}, ${atHome ? "vs" : "at"} ${opp || "TBD"}` : "No games scheduled"),
                                nx
                                    ? React.createElement("button", { className: "dg gold tm-go", onClick: () => scoreFixture(nx) }, "Score this game")
                                    // a club you just added has nothing to score yet — send them
                                    // to the schedule rather than leaving a dead card
                                    : React.createElement("button", { className: "dg ghost tm-go", onClick: () => { setTeamPage(t.id); setTeamTab("schedule"); } }, "Add games to the schedule"));
                        }),
                        mine.length > 0 && React.createElement("button", { className: "dg ghost home-alt", style: { marginBottom: 10 }, onClick: () => setTeamForm(blankTeamForm(null)) }, "+ Add another team"),
                        React.createElement("button", { className: "dg ghost home-alt", onClick: () => setHomeMode(false) }, "Score a one-off game"),

                        React.createElement("h3", { className: "home-sec" }, "Events"),
                        evNames.length === 0
                            ? React.createElement("p", { className: "home-note" }, "Tournaments you set up show up here, with their schedule and standings. A season lives on the club itself.")
                            : evNames.map((n) => {
                                const s = evSummary(n);
                                const bits = [
                                    `${s.teams} team${s.teams === 1 ? "" : "s"}`,
                                    `${s.total} game${s.total === 1 ? "" : "s"}`,
                                    s.played ? `${s.played} scored` : "none scored yet",
                                ];
                                return React.createElement("button", { className: "ev-card", key: n, onClick: () => {
                                        setSchedEvent(n); setSchedMode(s.kind === "season" ? "season" : "tournament"); setSchedOpen(true);
                                    } },
                                    React.createElement("b", null, n),
                                    React.createElement("span", null, bits.join(", ")));
                            }),
                        React.createElement("button", { className: "dg ghost home-alt", style: { marginTop: 8 },
                            onClick: () => { setSchedMode("tournament"); setSchedOpen(true); } }, "Add a tournament"),

                        React.createElement("h3", { className: "home-sec" }, "More"),
                        React.createElement("button", { className: "dg ghost home-menu", onClick: () => setGamesOpen(true) },
                            React.createElement("span", null, "Saved games"),
                            React.createElement("b", null, games.length ? `${games.length} \u203a` : "\u203a")),
                        React.createElement("button", { className: "dg ghost", style: { width: "100%", marginTop: 26, fontSize: 12 }, onClick: () => { setHomeMode(false); try { localStorage.setItem("dugoutiq-home-v1", "0"); } catch (_a) { } } }, "Open game setup")));
            })(),
            inSetup && gdSetup(),
            licensed && phase === "game" && game && gdScorer(),
            pbpOpen && game && (React.createElement("div", { className: "modal-back", onClick: () => { setPbpOpen(false); setPbpEdit(null); } },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "Play-by-play"),
                    React.createElement("p", null, "Tap a play to fix its wording. This edits the description only \u2014 it won\u2019t change stats or the score (use Undo for that)."),
                    React.createElement("div", { className: "pbp-list" }, (() => {
                        const rows = [];
                        let lastKey = "";
                        game.log.forEach((e, idx) => {
                            const key = `${e.h}-${e.i}`;
                            if (key !== lastKey) {
                                lastKey = key;
                                rows.push(React.createElement("div", { className: "pbp-inn", key: `h${idx}` },
                                    e.h === "top" ? "▲ Top" : "▼ Bot",
                                    " ",
                                    e.i));
                            }
                            const text = e.type === "pa"
                                ? (e.result || (e.seq && e.seq.length ? "(at bat…)" : ""))
                                : e.t;
                            rows.push(React.createElement("div", { className: "pbp-row", key: idx }, pbpEdit === idx ? (React.createElement("div", { className: "pbp-edit" },
                                React.createElement("input", { className: "dg-in", value: pbpText, onChange: (ev) => setPbpText(ev.target.value), "aria-label": "Edit play description" }),
                                React.createElement("button", { className: "dg hit", onClick: saveLogEdit }, "Save"),
                                React.createElement("button", { className: "dg ghost", onClick: () => { setPbpEdit(null); setPbpText(""); } }, "Cancel"))) : (React.createElement("button", { className: "pbp-tap", onClick: () => startLogEdit(idx) },
                                e.type === "pa" && React.createElement("span", { className: "pbp-bat" }, logBatterLabel(e)),
                                e.type === "pa" && (e.mid || []).map((m, mi) => React.createElement("span", { className: "pbp-mid", key: mi }, typeof m === "string" ? m : m.t)),
                                React.createElement("span", { className: "pbp-text" }, text),
                                e.type === "pa" && e.seq && e.seq.length > 0 && (React.createElement("span", { className: "pbp-seq" }, e.seq.join(" · ")))))));
                        });
                        return rows;
                    })()),
                    React.createElement("div", { className: "btnrow" },
                        React.createElement("button", { className: "dg ghost", onClick: () => { setPbpOpen(false); setPbpEdit(null); } }, "Close"))))),
            gamesOpen && (React.createElement("div", { className: "modal-back", onClick: () => setGamesOpen(false) },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "Saved games"),
                    React.createElement("p", null, "Games are saved here automatically when you tap \u201CCall it final.\u201D Tap one to reopen and re-share its box score."),
                    React.createElement("button", { className: "dg ghost", style: { width: "100%", marginBottom: 10 }, onClick: () => setResultForm({
                            awayName: "", homeName: "", awayRuns: "", homeRuns: "",
                            date: gameDate, time: "", field: "",
                            gameType: gameType || "season", eventName: (eventName || "").trim(),
                            gnum: "", stage: "", inn: "",
                            division: division || "",
                            pitchers: [{ side: "away", name: "", pitches: "" }, { side: "home", name: "", pitches: "" }],
                            share: !!(eventName || "").trim(),
                        }) }, "\u002B Add a result (game you didn\u2019t score)"),
                    React.createElement("div", { className: "btnrow", style: { gridTemplateColumns: "1fr 1fr", marginBottom: 10 } },
                        React.createElement("button", { className: "dg ghost", onClick: () => { setSchedMode("season"); setSchedOpen(true); } }, "\u26BE Season schedule"),
                        React.createElement("button", { className: "dg ghost", onClick: () => { setSchedMode("tournament"); setSchedOpen(true); } }, "\uD83C\uDFC6 Tournament schedule")),
                    React.createElement("button", { className: "dg ghost", style: { width: "100%", marginBottom: 10 }, onClick: loadHubList }, "\uD83D\uDCE1 What\u2019s on the games hub"),
                    React.createElement("button", { className: "dg ghost", style: { width: "100%", marginBottom: 10 }, onClick: restoreFromHub }, "\u2B07 Restore missing games from the hub"),
                    React.createElement("div", { style: { border: "1px solid var(--line)", borderRadius: 12, padding: 11, marginBottom: 10 } },
                        React.createElement("div", { className: "sit-sec" }, "Your hub"),
                        React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, color: "var(--powder)", fontSize: 12, lineHeight: 1.45, margin: "0 0 8px" } },
                            "Your games publish to your own hub, so another scorer\u2019s games never show up on it. Put this code into a second device, or give it to an assistant scorer, and you share one hub."),
                        React.createElement("div", { className: "limitrow", style: { gridTemplateColumns: "1fr auto" } },
                            React.createElement("input", { className: "dg-in", style: { textTransform: "uppercase", letterSpacing: ".18em", fontSize: 18, textAlign: "center" },
                                value: hubId, maxLength: 12, "aria-label": "Hub code",
                                onChange: (e) => { const v = e.target.value.trim().toUpperCase();
                                    setHubId(v);
                                    if (/^[A-Z0-9]{4,12}$/.test(v)) { try { localStorage.setItem(HUB_KEY, v); } catch (_a) { } } } }),
                            React.createElement("button", { className: "dg ghost", onClick: () => { try {
                                    navigator.clipboard.writeText(hubLink("")); alert("Hub link copied.");
                                } catch (_a) { } } }, "Copy link"))),
                    teams2.length > 0 && React.createElement("button", { className: "dg ghost", style: { width: "100%", marginBottom: 10 }, onClick: () => {
                            const mine = teams2.filter((t) => t.isMine);
                            const opp = teams2.filter((t) => !t.isMine);
                            const linked = Object.keys(teamLinks).length;
                            try {
                                alert(`Clubs found: ${teams2.length}\n\n`
                                    + `Yours (${mine.length}):\n${mine.map((t) => `  ${t.name} \u00b7 ${t.roster.length} players \u00b7 ${t.seasons.map((x) => x.label).join(", ") || "no seasons"}`).join("\n") || "  none"}\n\n`
                                    + `Opponents (${opp.length}):\n${opp.slice(0, 12).map((t) => "  " + t.name).join("\n")}${opp.length > 12 ? `\n  …and ${opp.length - 12} more` : ""}\n\n`
                                    + `${linked} of ${games.length} saved games linked to a club.\n\n`
                                    + `Nothing has changed \u2014 this is groundwork for the new layout.`);
                            }
                            catch (_a) { }
                        } }, "\uD83C\uDFDF Clubs found (preview)"),
                    hubList && React.createElement("div", { style: { border: "1px solid var(--line)", borderRadius: 12, padding: 10, marginBottom: 10 } },
                        React.createElement("div", { className: "sit-sec" }, "Listed on the hub"),
                        hubList.loading
                            ? React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, color: "var(--powder)" } }, "Loading\u2026")
                            : hubList.error
                                ? React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, color: "var(--red)" } }, "Couldn\u2019t reach the hub.")
                                : hubList.games.length === 0
                                    ? React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, color: "var(--powder)" } }, "Nothing listed.")
                                    : React.createElement(React.Fragment, null,
                                        React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, color: "var(--powder)", fontSize: 11, margin: "0 0 8px" } }, "Every card parents can see. Remove any duplicate \u2014 this does not touch your saved game."),
                                        hubList.games.map((g) => React.createElement("div", { className: "limitrow", key: g.code, style: { gridTemplateColumns: "1fr 44px", marginBottom: 6 } },
                                            React.createElement("span", { style: { fontSize: 13, lineHeight: 1.3 } },
                                                `${g.away} ${g.sched ? "" : g.sA} \u2014 ${g.sched ? "" : g.sH} ${g.home}`,
                                                React.createElement("span", { style: { display: "block", color: "var(--powder)", fontSize: 11 } },
                                                    [g.gdate, g.gnum ? `Game ${g.gnum}` : "", g.gfield, g.ev, g.sched ? "upcoming" : (g.over ? "final" : "live"), g.code].filter(Boolean).join(" \u00b7 "))),
                                            React.createElement("button", { className: "rm", onClick: () => unlistCode(g.code), title: "Remove from the hub", "aria-label": "Remove" }, "\u2298")))),
                        !hubList.loading && !hubList.error && hubList.games.length > 0
                            && React.createElement("button", { className: "dg danger-btn", style: { width: "100%", marginTop: 8 },
                                onClick: async () => {
                                    const n = hubList.games.length;
                                    if (!window.confirm(`Remove all ${n} card${n === 1 ? "" : "s"} from the hub?\n\n`
                                        + "Your saved games stay on this device. Anyone holding a spectator link "
                                        + "will see nothing, and you can publish again at any time."))
                                        return;
                                    const codes = hubList.games.map((g) => g.code);
                                    setHubList({ loading: true, games: [] });
                                    // one at a time: the relay is a single function and a
                                    // burst of 30 parallel writes is how it timed out before
                                    for (const c of codes) {
                                        try {
                                            await fetch(LIVE_ENDPOINT, {
                                                method: "POST",
                                                headers: { "Content-Type": "application/json" },
                                                body: JSON.stringify({ hub: hubId, code: c, list: false, snap: { v: APP_VERSION, unlisted: true } }),
                                            });
                                        }
                                        catch (_a) { }
                                    }
                                    setGames((list) => {
                                        const next = list.map((r) => (codes.indexOf(r.liveCode) >= 0
                                            ? Object.assign({}, r, { liveCode: null }) : r));
                                        persistGames(next);
                                        return next;
                                    });
                                    setHubList({ loading: false, games: [] });
                                    alert(`Removed ${codes.length} card${codes.length === 1 ? "" : "s"} from the hub.`);
                                } }, "Clear the whole hub"),
                        React.createElement("button", { className: "dg ghost", style: { width: "100%", marginTop: 4 }, onClick: () => setHubList(null) }, "Close")),
                    eventList().length > 0 && React.createElement("div", { className: "limitrow", style: { marginBottom: 10 } },
                        React.createElement("select", { className: "dg-sel", value: seasonEvent, onChange: (e) => setSeasonEvent(e.target.value), "aria-label": "Event to post" },
                            React.createElement("option", { value: "all" }, "Pick an event\u2026"),
                            eventList().map((n) => React.createElement("option", { key: n, value: n }, n))),
                        React.createElement("button", { className: "dg ghost", disabled: seasonEvent === "all", onClick: () => {
                                const list = games.filter((r) => lc(recEvent(r)) === lc(seasonEvent) && !r.resultOnly);
                                list.forEach((r) => publishSavedGameSmart(r, () => { }));
                                alert(`Posted ${list.length} game${list.length === 1 ? "" : "s"} to the hub.`);
                            } }, "Post event to hub")),
                    React.createElement("div", { className: "plog", style: { textAlign: "left" } },
                        games.length === 0 && (React.createElement("div", { className: "plog-row", style: { opacity: 0.7, padding: "8px 4px" } }, "No saved games yet.")),
                        // Always newest game DATE first. The stored array is in save
                        // order, so reopening an old game used to jump it to the top.
                        games.slice().sort((x, y) => {
                            const d = (r) => (r.date || (r.snapshot && r.snapshot.game && r.snapshot.game.date) || "");
                            const dx = d(x), dy = d(y);
                            if (dx !== dy)
                                return dx < dy ? 1 : -1;       // newer date first
                            return (y.savedAt || y.id || 0) - (x.savedAt || x.id || 0); // same day: later game first
                        }).map((gm) => {
                            const played = gm.date || (gm.snapshot && gm.snapshot.game && gm.snapshot.game.date) || null;
                            const dstr = (played ? new Date(played + "T00:00:00") : new Date(gm.savedAt)).toLocaleDateString(undefined, {
                                month: "short",
                                day: "numeric",
                                year: "numeric",
                            });
                            const open = rowMenu === gm.id;
                            const hasBox = !!(gm.snapshot && gm.snapshot.game);
                            const tag = [gm.eventName, gm.stage, gm.gnum ? `Gm ${gm.gnum}` : ""].filter(Boolean).join(" \u00b7 ");
                            return (React.createElement("div", { className: `sg-card ${open ? "open" : ""}`, key: gm.id },
                                // headline: the game, and one tap to open it
                                React.createElement("button", { className: "sg-head", onClick: () => (hasBox ? reopenGame(gm) : setArchiveView(gm)) },
                                    React.createElement("span", { className: "sg-score" },
                                        React.createElement("b", null, gm.away.name), " ", gm.awayRuns,
                                        React.createElement("span", { className: "sg-dash" }, "\u2014"),
                                        gm.homeRuns, " ", React.createElement("b", null, gm.home.name)),
                                    React.createElement("span", { className: "sg-meta" },
                                        dstr,
                                        tag ? " \u00b7 " + tag : "",
                                        gm.resultOnly ? " \u00b7 result only" : (gm.fromHub ? " \u00b7 from hub" : ""),
                                        gm.liveCode ? " \u00b7 on hub" : "")),
                                // everything else behind one control
                                React.createElement("button", { className: "sg-more", onClick: () => setRowMenu(open ? null : gm.id), "aria-label": "More actions" }, open ? "\u2715" : "\u22EF"),
                                open && React.createElement("div", { className: "sg-acts" },
                                    editDate && editDate.id === gm.id
                                        ? React.createElement("div", { className: "sg-inline" },
                                            React.createElement("input", { className: "dg-in", type: "date", value: editDate.date, onChange: (e) => setEditDate({ id: gm.id, date: e.target.value }), "aria-label": "Game date" }),
                                            React.createElement("button", { className: "dg hit", onClick: () => setGameDateFor(gm.id, editDate.date) }, "Save"),
                                            React.createElement("button", { className: "dg ghost", onClick: () => setEditDate(null) }, "Cancel"))
                                        : React.createElement("button", { className: "sg-act", onClick: () => setEditDate({ id: gm.id, date: (gm.date || new Date(gm.savedAt).toISOString().slice(0, 10)) }) }, "\uD83D\uDCC5 Change the date"),
                                    fixScore && fixScore.id === gm.id
                                        ? React.createElement("div", { className: "sg-inline" },
                                            React.createElement("input", { className: "dg-in", type: "number", inputMode: "numeric", value: fixScore.a, onChange: (e) => setFixScore(Object.assign({}, fixScore, { a: e.target.value })), "aria-label": "Visiting runs" }),
                                            React.createElement("input", { className: "dg-in", type: "number", inputMode: "numeric", value: fixScore.h, onChange: (e) => setFixScore(Object.assign({}, fixScore, { h: e.target.value })), "aria-label": "Home runs" }),
                                            React.createElement("button", { className: "dg hit", onClick: () => fixSavedScore(gm, fixScore.a, fixScore.h) }, "Save"),
                                            React.createElement("button", { className: "dg ghost", onClick: () => setFixScore(null) }, "Cancel"))
                                        : React.createElement("button", { className: "sg-act", onClick: () => setFixScore({ id: gm.id, a: String(gm.awayRuns), h: String(gm.homeRuns) }) }, "\u00B1 Correct the score"),
                                    React.createElement("button", { className: "sg-act", onClick: () => setRetag({ id: gm.id, ev: gm.eventName || "", type: gm.gameType || "season", stage: gm.stage || "", gnum: gm.gnum || "" }) }, "\uD83C\uDFF7 Change event or type"),
                                    (gm.resultOnly || gm.fromHub) && React.createElement("button", { className: "sg-act", onClick: () => setResultForm({
                                            id: gm.id, code: gm.liveCode || "",
                                            awayName: gm.away.name, homeName: gm.home.name,
                                            awayRuns: String(gm.awayRuns), homeRuns: String(gm.homeRuns),
                                            date: gm.date || gameDate, time: gm.gameTime || "", field: gm.fieldName || "",
                                            gameType: gm.gameType || "season", eventName: gm.eventName || "",
                                            gnum: gm.gnum || "", stage: gm.stage || "", inn: gm.inn ? String(gm.inn) : "",
                                            division: (gm.snapshot && gm.snapshot.division) || division || "",
                                            pitchers: (() => {
                                                const g2 = gm.snapshot && gm.snapshot.game;
                                                const out = [];
                                                ["away", "home"].forEach((sd) => ((g2 && g2.pitchers && g2.pitchers[sd]) || [])
                                                    .forEach((p) => out.push({ side: sd, name: p.name || "", pitches: String(p.pitches || "") })));
                                                return out.length ? out : [{ side: "away", name: "", pitches: "" }, { side: "home", name: "", pitches: "" }];
                                            })(),
                                            share: !!gm.liveCode,
                                        }) }, "\u270E Edit the details"),
                                    hasBox && React.createElement("button", { className: "sg-act", onClick: () => openReplay(gm) }, "\u25B6 Replay pitch by pitch"),
                                    !gm.resultOnly && React.createElement("button", { className: "sg-act", onClick: () => publishSavedGameSmart(gm, (c) => { if (c) { const a = teamCrest(gm.away.name, true), h = teamCrest(gm.home.name, true); alert(`Posted to the games hub.\n\n${gm.away.name}: ${a.logo ? "crest sent" : "no crest found"}\n${gm.home.name}: ${h.logo ? "crest sent" : "no crest found"}`); } }) }, gm.liveCode ? "\u21BB Update on the hub" : "\u2191 Post to the hub"),
                                    gm.liveCode && !gm.resultOnly && React.createElement("button", { className: "sg-act", onClick: () => repairFromHub(gm) }, "\u2695 Repair from the relay copy"),
                                    gm.liveCode && React.createElement("button", { className: "sg-act", onClick: () => { if (unlistSavedGame(gm)) alert("Removed from the games hub."); } }, "\u2298 Take off the hub"),
                                    React.createElement("button", { className: "sg-act danger", onClick: () => deleteGame(gm.id) }, "\uD83D\uDDD1 Delete this game"))));
                        })),
                    React.createElement("div", { className: "btnrow" },
                        React.createElement("button", { className: "dg ghost", onClick: () => setGamesOpen(false) }, "Close"))))),
            replay && (() => {
                const st = replay.steps[Math.min(replayIdx, replay.steps.length - 1)] || {};
                const tm = replay.teams || {};
                const last = replay.steps.length - 1;
                return (React.createElement("div", { className: "modal-back", onClick: replayClose },
                    React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                        React.createElement("h3", null, "Replay"),
                        React.createElement("div", { className: "rp-score" },
                            React.createElement("span", { className: "rp-tm" }, (tm.away && tm.away.name) || "Away"),
                            React.createElement("b", { key: `a${replayIdx}`, className: st.scored ? "scored" : "" }, st.aR != null ? st.aR : "\u2013"),
                            React.createElement("span", { className: "rp-inn" }, st.i ? `${st.h === "top" ? "\u25B2" : "\u25BC"} ${st.i}` : ""),
                            React.createElement("b", { key: `h${replayIdx}`, className: st.scored ? "scored" : "" }, st.hR != null ? st.hR : "\u2013"),
                            React.createElement("span", { className: "rp-tm" }, (tm.home && tm.home.name) || "Home")),
                        React.createElement("div", { className: "rp-runs" }, st.scored ? (st.runs > 1 ? `${st.runs} runs score` : "Run scores") : ""),
                        React.createElement("div", { className: "rp-state" },
                            React.createElement("span", { className: "crow" },
                                React.createElement("span", null, "B"),
                                [0, 1, 2].map((i) => React.createElement(Lamp, { key: i, on: st.balls != null && st.balls > i, color: "white", mini: true }))),
                            React.createElement("span", { className: "crow" },
                                React.createElement("span", null, "S"),
                                [0, 1].map((i) => React.createElement(Lamp, { key: i, on: st.strikes != null && st.strikes > i, color: "white", mini: true }))),
                            React.createElement("span", { className: "crow" },
                                React.createElement("span", null, "O"),
                                [0, 1].map((i) => React.createElement(Lamp, { key: i, on: st.outs != null && st.outs > i, color: "red", mini: true })))),
                        st.batter && React.createElement("div", { className: "rp-batter" }, "AB: ", st.batter),
                        (() => {
                            const isPitch = st.kind === "pitch";
                            const chain = (st.seqPos && st.seqPos.length > 1) ? st.seqPos.map((n, i) => (i === 0 ? FIELD_XY[n] : RECV_XY[n])).filter(Boolean) : null;
                            // over the fence: extend the line from home through the field
                            // spot until it clears the wall — the ball leaves the yard
                            const overDest = (n) => { const f = FIELD_XY[n]; const k = 1.45; return [HOME_XY[0] + (f[0] - HOME_XY[0]) * k, Math.max(50, HOME_XY[1] + (f[1] - HOME_XY[1]) * k)]; };
                            const dest = st.kind === "result" && st.loc ? (st.over ? overDest(st.loc) : FIELD_XY[st.loc]) : null;
                            const from = isPitch ? MOUND_XY : HOME_XY;
                            const to = isPitch ? HOME_XY : (dest || HOME_XY);
                            const isEventThrow = st.kind === "event" && chain;
                            const show = isPitch || !!dest || isEventThrow;
                            // fielding team's players by position, from the saved lineup
                            const fieldSide = st.h === "top" ? "home" : "away";
                            const flu = (replay.teams && replay.teams[fieldSide] && replay.teams[fieldSide].lineup) || [];
                            const POS_TO_N = { P: 1, C: 2, "1B": 3, "2B": 4, "3B": 5, SS: 6, LF: 7, CF: 8, RF: 9 };
                            const atPos = {};
                            flu.forEach((p) => { const n = POS_TO_N[(p.pos || "").toUpperCase()]; if (n && !atPos[n]) atPos[n] = p.name; });
                            // short label for the callout bubble
                            const CALL = [[/^HOME RUN/i, "Home Run"], [/^single/i, "Single"], [/^double play/i, "Double Play"], [/^double/i, "Double"], [/^triple play/i, "Triple Play"], [/^triple/i, "Triple"], [/walk/i, "Walk"], [/^strikeout/i, "Strikeout"], [/^flyout/i, "Fly Out"], [/^groundout/i, "Groundout"], [/^lineout/i, "Lineout"], [/^popout/i, "Pop Out"], [/^sac fly/i, "Sac Fly"], [/^sac bunt/i, "Sac Bunt"], [/fielder's choice/i, "Fielder's Choice"], [/reached on E/i, "Error"], [/hit by pitch/i, "HBP"], [/interference/i, "Interference"], [/caught stealing/i, "Caught Stealing"], [/picked off/i, "Picked Off"], [/steals/i, "Stolen Base"], [/out at 1st/i, "Out at 1st"]];
                            const callout = st.kind === "pitch" ? (st.text || "").replace(/ \u2014.*$/, "")
                                : (CALL.find(([re]) => re.test(st.text || "")) || [null, (st.text || "").slice(0, 16)])[1];
                            const chip = (x, y, name, cls, anim) => {
                                const label = String(name).slice(0, 12);
                                const w = label.length * 4.6 + 12;
                                const props = Object.assign({ className: `rp-chip ${cls || ""}` }, anim || {});
                                if (anim && anim.className)
                                    props.className = `rp-chip ${cls || ""}`; // cls carries the leg classes
                                return React.createElement("g", props,
                                    React.createElement("rect", { x: x - w / 2, y: y - 6, width: w, height: 12, rx: 6 }),
                                    React.createElement("text", { x, y: y + 3, textAnchor: "middle" }, label));
                            };
                            // Runner movement: diff the previous step's bases BY NAME, then
                            // run each mover base-to-base along the ring — a double is
                            // home->1st->2nd, a homer is the full lap. Outs just leave; the
                            // record doesn't say where the tag was, so nothing is invented.
                            const prev = replayIdx > 0 ? replay.steps[replayIdx - 1] : null;
                            const BP = { first: RP_BASE_XY.first, second: RP_BASE_XY.second, third: RP_BASE_XY.third, home: [100, 214] };
                            const RING = ["home", "first", "second", "third", "home"]; // idx 0..4, 4 = scoring
                            const ringIdx = { home: 0, first: 1, second: 2, third: 3 };
                            const moves = []; // {nm, keys:[...ring names], fade}
                            if (prev && st.kind !== "pitch") {
                                const was = { first: prev.r1, second: prev.r2, third: prev.r3 };
                                const now = { first: st.r1, second: st.r2, third: st.r3 };
                                const pathBetween = (a, b) => RING.slice(a, b + 1);
                                Object.entries(was).forEach(([b, nm]) => {
                                    if (!nm || now[b] === nm)
                                        return;
                                    const to = Object.keys(now).find((k) => now[k] === nm);
                                    if (to && ringIdx[to] > ringIdx[b])
                                        moves.push({ nm, keys: pathBetween(ringIdx[b], ringIdx[to]), fade: false, dest: to });
                                    else if (to)
                                        moves.push({ nm, keys: [b, to], fade: false, dest: to }); // manual correction: direct
                                    else if (st.scored)
                                        moves.push({ nm, keys: pathBetween(ringIdx[b], 4), fade: true });
                                    else {
                                        // Put out. He was going somewhere — show the break for
                                        // the next base and fade him out short of it, rather
                                        // than having him vanish off the bag. A pickoff barely
                                        // leaves; a force or steal is most of the way there.
                                        const nxt = RING[ringIdx[b] + 1];
                                        const off = /picked off/i.test(st.text || "");
                                        moves.push({ nm, keys: [b, nxt], fade: true, partial: off ? 0.3 : 0.76 });
                                    }
                                });
                                if (st.batter) {
                                    const to = Object.keys(now).find((k) => now[k] === st.batter && was[k] !== st.batter);
                                    if (to)
                                        moves.push({ nm: st.batter, keys: pathBetween(0, ringIdx[to]), fade: false, dest: to });
                                    else if (st.scored && /HOME RUN/i.test(st.text || ""))
                                        moves.push({ nm: st.batter, keys: RING.slice(0), fade: true }); // the full lap
                                    else if (/groundout|double play|triple play|out at 1st|forced out|fielder's choice/i.test(st.text || ""))
                                        // He ran it out. Break for first and fade as the throw
                                        // beats him — slower leg so he's still going when the
                                        // ball arrives. Air outs are left alone; nobody sprints
                                        // on a pop-up.
                                        moves.push({ nm: st.batter, keys: ["home", "first"], fade: true, partial: 0.84, dur: 0.75 });
                                }
                            }
                            const movedTo = {}; // bases whose chip is the final leg of a move
                            moves.forEach((m) => { if (!m.fade && m.dest) movedTo[m.dest] = true; });
                            // one chip per leg: appears at its start moment, travels, hands off
                            const legDur = 0.3 * replaySpeed;
                            const legStart = (st.kind === "result" ? 0.45 : 0.15) * replaySpeed;
                            const runnerLegs = (m, mi) => {
                                const pts = m.keys.map((k) => BP[k]);
                                const out = [];
                                for (let k = 1; k < pts.length; k++) {
                                    const a = pts[k - 1];
                                    let z = pts[k];
                                    const last = k === pts.length - 1;
                                    if (last && m.partial)
                                        z = [a[0] + (z[0] - a[0]) * m.partial, a[1] + (z[1] - a[1]) * m.partial];
                                    const cls = last ? (m.fade ? "leg score" : "leg stay") : "leg";
                                    const yOff = m.keys[k] === "home" ? -8 : -10;
                                    const d = (m.dur ? m.dur * replaySpeed : legDur);
                                    out.push(chip(z[0], z[1] + yOff, m.nm, `run ${cls}`, {
                                        key: `mv${replayIdx}-${mi}-${k}`,
                                        style: { "--fx": `${a[0] - z[0]}px`, "--fy": `${a[1] - z[1]}px`, animationDuration: `${d}s`, animationDelay: `${legStart + (k - 1) * d}s` },
                                    }));
                                }
                                return out;
                            };
                            const throwLegs = (pts, startDelay) => {
                                const legs = [];
                                let t0 = startDelay;
                                for (let k = 1; k < pts.length; k++) {
                                    const a = pts[k - 1], z = pts[k];
                                    legs.push(React.createElement("ellipse", { key: `s${k}`, className: "rp-sh", rx: 2.6, ry: 1.1, cx: z[0], cy: z[1] + 3, style: { "--fx": `${a[0] - z[0]}px`, "--fy": `${a[1] - z[1]}px`, animationDuration: `${0.3 * replaySpeed}s`, animationDelay: `${t0}s` } }));
                                    legs.push(React.createElement("circle", { key: `c${k}`, className: "rp-ball hit", r: 3, cx: z[0], cy: z[1], style: { "--fx": `${a[0] - z[0]}px`, "--fy": `${a[1] - z[1]}px`, animationDuration: `${0.3 * replaySpeed}s`, animationDelay: `${t0}s` } }));
                                    t0 += 0.32 * replaySpeed;
                                }
                                return legs;
                            };
                            const ballWithShadow = (cls, r, cx, cy, fx, fy, dur, delay) => React.createElement(React.Fragment, null,
                                React.createElement("ellipse", { className: "rp-sh", rx: r * 0.85, ry: r * 0.4, cx, cy: cy + 3, style: { "--fx": `${fx}px`, "--fy": `${fy}px`, animationDuration: `${dur}s`, animationDelay: `${delay}s` } }),
                                React.createElement("circle", { className: `rp-ball ${cls}`, r, cx, cy, style: { "--fx": `${fx}px`, "--fy": `${fy}px`, animationDuration: `${dur}s`, animationDelay: `${delay}s` } }));
                            const lamps = (cx) => React.createElement("g", { className: "rp-tower" },
                                React.createElement("line", { x1: cx, y1: 34, x2: cx, y2: 58, className: "rp-pole" }),
                                React.createElement("ellipse", { cx, cy: 27, rx: 13, ry: 7, className: "rp-lampglow" }),
                                [-8, 0, 8].map((dx) => React.createElement("circle", { key: dx, cx: cx + dx, cy: 24, r: 2.2, className: "rp-lamp" })),
                                [-8, 0, 8].map((dx) => React.createElement("circle", { key: "b" + dx, cx: cx + dx, cy: 30, r: 2.2, className: "rp-lamp" })));
                            return React.createElement("svg", { className: "rp-dia", viewBox: "0 0 200 240", "aria-hidden": "true" },
                                React.createElement("defs", null,
                                    React.createElement("linearGradient", { id: "rpSky", x1: "0", y1: "0", x2: "0", y2: "1" },
                                        React.createElement("stop", { offset: "0", stopColor: "#0A1A33" }),
                                        React.createElement("stop", { offset: "0.75", stopColor: "#12294D" }),
                                        React.createElement("stop", { offset: "1", stopColor: "#1B3A63" })),
                                    React.createElement("linearGradient", { id: "rpGrass", x1: "0", y1: "0", x2: "0", y2: "1" },
                                        React.createElement("stop", { offset: "0", stopColor: "#1C5236" }),
                                        React.createElement("stop", { offset: "1", stopColor: "#123D27" })),
                                    React.createElement("clipPath", { id: "rpFieldClip" },
                                        React.createElement("path", { d: "M0 86 Q100 62 200 86 L200 240 L0 240 Z" }))),
                                // night sky + a few stars
                                React.createElement("rect", { x: 0, y: 0, width: 200, height: 82, fill: "url(#rpSky)" }),
                                [[18, 12], [52, 7], [88, 16], [128, 6], [163, 13], [187, 9]].map(([sx, sy], i) => React.createElement("circle", { key: i, cx: sx, cy: sy, r: 0.7, className: "rp-star" })),
                                lamps(30), lamps(170),
                                // grandstand band + outfield wall
                                React.createElement("path", { d: "M0 82 Q100 58 200 82 L200 70 Q100 46 0 70 Z", fill: "#0E2244" }),
                                React.createElement("path", { d: "M0 84 Q100 60 200 84 L200 78 Q100 54 0 78 Z", fill: "#122B52" }),
                                React.createElement("path", { d: "M0 86 Q100 62 200 86", className: "rp-walltop" }),
                                // field
                                React.createElement("path", { d: "M0 86 Q100 62 200 86 L200 240 L0 240 Z", fill: "url(#rpGrass)" }),
                                // mowing stripes fanning from the plate
                                React.createElement("g", { clipPath: "url(#rpFieldClip)" }, [[-46, -24], [-24, -8], [-8, 8], [8, 24], [24, 46]].map(([a1, a2], i) => (i % 2 === 0 ? React.createElement("path", { key: i, d: `M100 218 L${100 + a1 * 2.4} 70 L${100 + a2 * 2.4} 70 Z`, className: "rp-stripe" }) : null))),
                                // dirt infield + inner grass + basepaths
                                React.createElement("path", { d: "M100 224 L163 168 L100 122 L37 168 Z", fill: "#5E3A22", stroke: "rgba(255,255,255,.14)", strokeWidth: "1.2", strokeLinejoin: "round" }),
                                React.createElement("path", { d: "M100 210 L145 168 L100 134 L55 168 Z", fill: "#17492F" }),
                                React.createElement("ellipse", { cx: MOUND_XY[0], cy: MOUND_XY[1], rx: 9, ry: 4.5, fill: "#6E4327" }),
                                React.createElement("ellipse", { cx: 100, cy: 216, rx: 12, ry: 6, fill: "#6E4327" }),
                                // Painted background (step 2): drop replay-bg.png in the site
                                // root and it covers the vector scene; absent, this renders
                                // nothing and the vector art above stays visible. Geometry
                                // anchors for the artist are in the commission brief.
                                rpBgOk && React.createElement("image", { href: "replay-bg.png", x: 0, y: 0, width: 200, height: 240, preserveAspectRatio: "xMidYMid slice" }),
                                // bases + home plate
                                Object.entries(RP_BASE_XY).map(([b, [bx, by]]) => React.createElement("g", { key: b, transform: `translate(${bx} ${by}) rotate(45)` },
                                    React.createElement("rect", { x: -3, y: -3, width: 6, height: 6, rx: 0.8, className: `rp-bse ${st[b === "first" ? "on1" : b === "second" ? "on2" : "on3"] ? "occ" : ""}` }))),
                                React.createElement("path", { d: "M96 212 L104 212 L104 215 L100 218 L96 215 Z", fill: "#FFFFFF", opacity: "0.9" }),
                                // fielders by name at their positions
                                Object.entries(FIELD_XY).map(([n, [fx, fy]]) => atPos[n] && React.createElement("text", { key: n, x: fx, y: n === "2" ? fy + 9 : fy - 5, textAnchor: "middle", className: "rp-name" }, String(atPos[n]).slice(0, 11))),
                                // runner chips at bases — a base being arrived-at gets its
                                // chip from the move's final leg instead (it travels in)
                                st.on1 && st.r1 && !movedTo.first && chip(RP_BASE_XY.first[0] + 4, RP_BASE_XY.first[1] - 10, st.r1, "run"),
                                st.on2 && st.r2 && !movedTo.second && chip(RP_BASE_XY.second[0], RP_BASE_XY.second[1] - 10, st.r2, "run"),
                                st.on3 && st.r3 && !movedTo.third && chip(RP_BASE_XY.third[0] - 4, RP_BASE_XY.third[1] - 10, st.r3, "run"),
                                // movers: base-to-base legs (doubles turn at first, homers lap)
                                moves.map((m, mi) => runnerLegs(m, mi)),
                                // batter chip + callout bubble
                                st.batter && chip(64, 222, st.batter, st.kind === "result" ? "bat res" : "bat"),
                                callout && React.createElement("g", { className: "rp-callout" },
                                    React.createElement("rect", { x: 100 - (callout.length * 5.2 + 14) / 2, y: 190, width: callout.length * 5.2 + 14, height: 14, rx: 4 }),
                                    React.createElement("text", { x: 100, y: 200, textAnchor: "middle" }, callout)),
                                dest && !st.over && React.createElement("circle", { cx: dest[0], cy: dest[1], r: 4, className: "rp-spot" }),
                                show && (isPitch
                                    ? React.createElement("g", { key: `p${replayIdx}` }, ballWithShadow("pitch", 2.8, to[0], to[1], from[0] - to[0], from[1] - to[1], 0.42 * replaySpeed, 0))
                                    : isEventThrow
                                        ? React.createElement("g", { key: `e${replayIdx}` }, throwLegs(chain, 0.12 * replaySpeed))
                                        : React.createElement("g", { key: `h${replayIdx}` },
                                            ballWithShadow("pitch", 2.6, HOME_XY[0], HOME_XY[1], MOUND_XY[0] - HOME_XY[0], MOUND_XY[1] - HOME_XY[1], 0.3 * replaySpeed, 0),
                                            (() => {
                                                const first = chain ? chain[0] : to;
                                                const contact = ballWithShadow("hit", 3.4, first[0], first[1], HOME_XY[0] - first[0], HOME_XY[1] - first[1], (chain ? 0.5 : 0.8) * replaySpeed, 0.34 * replaySpeed);
                                                return chain ? React.createElement(React.Fragment, null, contact, throwLegs(chain, (0.34 + 0.5) * replaySpeed)) : contact;
                                            })())));
                        })(),
                        React.createElement("div", { className: `rp-text ${st.kind === "result" ? "res" : st.kind === "event" ? "ev" : ""}` }, st.text || ""),
                        React.createElement("div", { className: "rp-prog" },
                            React.createElement("div", { className: "rp-bar", style: { width: `${last ? (replayIdx / last) * 100 : 0}%` } })),
                        React.createElement("div", { className: "rp-count" }, `${replayIdx + 1} / ${replay.steps.length}`),
                        React.createElement("div", { className: "btnrow", style: { gridTemplateColumns: "1fr 1fr 1fr", marginTop: 8 } },
                            React.createElement("button", { className: "dg ghost", onClick: () => replayStep(-1), disabled: replayIdx <= 0 }, "\u25C0 Back"),
                            React.createElement("button", { className: "dg hit", onClick: () => (replayPlaying ? replayStop() : replayPlay()) }, replayPlaying ? "\u25A0 Pause" : "\u25B6 Play"),
                            React.createElement("button", { className: "dg ghost", onClick: () => replayStep(1), disabled: replayIdx >= last }, "Next \u25B6")),
                        React.createElement("div", { className: "btnrow", style: { gridTemplateColumns: "1fr 1fr 1fr 1fr", marginTop: 6 } }, [["0.5\u00D7", 2], ["1\u00D7", 1], ["2\u00D7", 0.5], ["4\u00D7", 0.25]].map(([lbl, m]) => React.createElement("button", { key: lbl, className: `dg ${replaySpeed === m ? "" : "ghost"}`, onClick: () => setReplaySpeed(m) }, lbl))),
                        React.createElement("button", { className: "dg ghost", style: { width: "100%", marginTop: 8 }, onClick: replayClose }, "Close")))); })(),
            teamPickSide && (React.createElement("div", { className: "modal-back", onClick: () => setTeamPickSide(null) },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "My Teams"),
                    React.createElement("p", null,
                        "Load into the ",
                        teamPickSide === "away" ? "visiting" : "home",
                        " lineup"),
                    React.createElement("div", { className: "plog", style: { textAlign: "left" } }, rosters.map((r, i) => (React.createElement("div", { className: "plog-row", key: i },
                        React.createElement("button", { className: "roster-load", onClick: () => loadRoster(teamPickSide, i) },
                            r.name,
                            React.createElement("span", { className: "roster-n" },
                                " \u00B7 ",
                                r.lineup.length,
                                " batters")),
                        confirmRosterDel === i ? (React.createElement("span", { style: { display: "inline-flex", gap: 6, alignItems: "center" } },
                            React.createElement("button", { onClick: () => { deleteRoster(i); setConfirmRosterDel(null); }, style: { background: "#B91C1C", color: "#fff", border: "none", borderRadius: 6, padding: "5px 10px", fontSize: 13, fontWeight: 700, cursor: "pointer" } }, "Delete"),
                            React.createElement("button", { onClick: () => setConfirmRosterDel(null), style: { background: "transparent", color: "var(--powder)", border: "1px solid var(--line)", borderRadius: 6, padding: "5px 10px", fontSize: 13, cursor: "pointer" } }, "Keep"))) : (React.createElement("button", { className: "rm", onClick: () => setConfirmRosterDel(i), "aria-label": `Delete saved roster ${r.name}` }, "\u00D7")))))),
                    React.createElement("div", { className: "btnrow" },
                        React.createElement("button", { className: "dg ghost", onClick: () => setTeamPickSide(null) }, "Cancel"))))),
            importOpen && (React.createElement("div", { className: "modal-back", onClick: () => setImportOpen(false) },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "Import lineups"),
                    React.createElement("p", null, "Paste a lineup code from Export Lineups"),
                    React.createElement("textarea", { className: "dg-in import-box", value: importText, onChange: (e) => setImportText(e.target.value), placeholder: '{"dugoutiq":1,"away":{...},"home":{...}}', "aria-label": "Lineup code" }),
                    React.createElement("div", { className: "btnrow" },
                        React.createElement("button", { className: "dg hit", onClick: importLineups, disabled: !importText.trim() }, "Import"),
                        React.createElement("button", { className: "dg ghost", onClick: () => setImportOpen(false) }, "Cancel"))))),
            shareOpen && game && (React.createElement("div", { className: "modal-back", onClick: () => setShareOpen(false) },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "Share recap"),
                    React.createElement("p", null,
                        teams.away.name,
                        " ",
                        totals("away"),
                        ", ",
                        teams.home.name,
                        " ",
                        totals("home"),
                        game.over ? " · Final" : " · Live"),
                    React.createElement("div", { className: "btnrow" },
                        React.createElement("button", { className: "dg hit", onClick: shareImageRecap }, "\uD83D\uDDBC Score graphic (image)"),
                        React.createElement("button", { className: "dg", onClick: shareBoxScore }, "\uD83D\uDCCA Box score (image)"),
                        React.createElement("button", { className: "dg", onClick: () => {
                                setShareOpen(false);
                                setBookChoose(true);
                            } }, "\uD83D\uDCD2 Scorebook page (classic)"),
                        React.createElement("button", { className: "dg", onClick: () => {
                                setShareOpen(false);
                                setSheetOpen(true);
                            } }, "\uD83D\uDCCB Pitch count sheet (BNS)"),
                        (eventName || "").trim() && React.createElement("button", { className: "dg", onClick: () => { setShareOpen(false); setTourneyOpen(true); } }, "\uD83C\uDFC6 Tournament arms"),
                        React.createElement("button", { className: "dg", onClick: () => {
                                setShareOpen(false);
                                setLineupCardSide("choose");
                            } }, "\uD83D\uDCDD Lineup card (image)"),
                        React.createElement("button", { className: "dg", onClick: () => {
                                setShareOpen(false);
                                setStoryCopied(false);
                                try {
                                    setStoryOpen(buildGameStory(game, teams));
                                }
                                catch (_a) {
                                    mutate((g) => (g.lastPlay = "Couldn't build the game story"));
                                }
                            } }, "\uD83D\uDCF0 Game story"),
                        React.createElement("button", { className: "dg", onClick: () => { setShareOpen(false); setSitSide(battingSide); setSitBi(null); setSitOpen(true); } }, "\uD83D\uDCC8 Situational stats"),
                        React.createElement("button", { className: "dg", onClick: startLive }, "\uD83D\uDCE1 Live game link (spectators)"),
                        React.createElement("button", { className: "dg ghost", onClick: () => setShareOpen(false) }, "Cancel"))))),
            demoMode && game && !demoPlaying && (React.createElement("button", { className: "demo-launch", onClick: () => { if (!demoText) setDemoText(JSON.stringify(DEMO_SAMPLE, null, 1)); setDemoOpen(true); }, "aria-label": "Open demo replay" }, "\u25B6 DEMO")),
            demoMode && demoPlaying && (React.createElement("button", { className: "demo-stop", onClick: demoStop, "aria-label": "Stop demo replay" }, "\u25A0")),
            demoOpen && (React.createElement("div", { className: "modal-back", onClick: () => setDemoOpen(false) },
                React.createElement("div", { className: "modal set-modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "Demo replay"),
                    React.createElement("p", { style: { textTransform: "none", letterSpacing: 0 } }, "Paste a play script (JSON) and press play. Steps drive the real scoring engine on a human-paced timer \u2014 record the screen while it runs. \u25A0 (top-left) stops it."),
                    React.createElement("textarea", { className: "dg-in", style: { width: "100%", minHeight: "34vh", fontFamily: "'Roboto Mono', monospace", fontSize: 11, textTransform: "none", letterSpacing: 0 }, value: demoText, onChange: (e) => setDemoText(e.target.value), spellCheck: false }),
                    React.createElement("div", { className: "btnrow", style: { gridTemplateColumns: "1fr 1fr 1fr 1fr", marginTop: 10 } }, [["Slow", 2.4], ["Relaxed", 1.6], ["Normal", 1], ["Quick", 0.7]].map(([lbl, m]) => (React.createElement("button", { key: lbl, className: `dg ${demoSpeed === m ? "" : "ghost"}`, onClick: () => setDemoSpeed(m) }, lbl)))),
                    React.createElement("div", { className: "btnrow", style: { gridTemplateColumns: "1fr 1fr 1fr", marginTop: 8 } },
                        React.createElement("button", { className: "dg ghost", onClick: () => setDemoText(JSON.stringify(DEMO_SAMPLE, null, 1)) }, "Sample"),
                        React.createElement("button", { className: "dg hit", onClick: () => {
                                try {
                                    const steps = JSON.parse(demoText);
                                    if (Array.isArray(steps) && steps.length)
                                        demoRun(steps);
                                }
                                catch (_a) {
                                    mutate((g) => (g.lastPlay = "Demo script isn't valid JSON"));
                                }
                            } }, "\u25B6 Play"),
                        React.createElement("button", { className: "dg ghost", onClick: () => setDemoOpen(false) }, "Close"))))),
            storyOpen && (React.createElement("div", { className: "modal-back", onClick: () => setStoryOpen(null) },
                React.createElement("div", { className: "modal set-modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "Game story"),
                    React.createElement("div", { style: { fontFamily: "'Saira Condensed', sans-serif", fontSize: 22, fontWeight: 700, color: "#F5C518", lineHeight: 1.2, margin: "6px 0 12px" } }, storyOpen.headline),
                    React.createElement("div", { style: { fontSize: 14, lineHeight: 1.55, whiteSpace: "pre-wrap", maxHeight: "42vh", overflowY: "auto", textTransform: "none", letterSpacing: 0, paddingRight: 4 } }, storyOpen.body),
                    React.createElement("pre", { style: { fontFamily: "'Roboto Mono', monospace", fontSize: 10.5, lineHeight: 1.5, color: "#A9C5E8", background: "#0E1A3A", border: "1px solid #2B5AA0", borderRadius: 8, padding: "8px 10px", margin: "12px 0 0", overflowX: "auto" } }, storyOpen.footer),
                    React.createElement("div", { className: "btnrow", style: { gridTemplateColumns: "1fr 1fr", marginTop: 14 } },
                        React.createElement("button", { className: "dg hit", onClick: async () => {
                                const txt = `${storyOpen.headline}\n\n${storyOpen.body}\n\n${storyOpen.footer}`;
                                try {
                                    if (navigator.share)
                                        await navigator.share({ title: storyOpen.headline, text: txt });
                                    else {
                                        await navigator.clipboard.writeText(txt);
                                        setStoryCopied(true);
                                    }
                                }
                                catch (_a) { }
                            } }, navigator.share ? "Share" : storyCopied ? "Copied \u2713" : "Copy"),
                        React.createElement("button", { className: "dg ghost", onClick: () => setStoryOpen(null) }, "Close")),
                    React.createElement("p", { className: "set-hint" }, "Written from the plays you scored \u2014 no numbers are invented. Add W/L/S in the pitching menu to include the decisions.")))),
            sheetOpen && game && (() => {
                const dv = (game.division || division) || "";
                const innCount = Math.min(Math.max(game.linescore.length, 7), 9);
                const cellStyle = { border: "1px solid rgba(255,255,255,.25)", padding: "5px 7px", textAlign: "center", fontSize: 13, whiteSpace: "nowrap" };
                const nameStyle = Object.assign({}, cellStyle, { textAlign: "left", minWidth: 110 });
                const sideTable = (side) => React.createElement("div", { key: side, style: { marginBottom: 16 } },
                    React.createElement("div", { style: { fontSize: 12, letterSpacing: ".08em", textTransform: "uppercase", color: "#A9C5E8", margin: "0 0 6px" } }, `${side === "home" ? "Home" : "Visiting"} \u2014 ${teams[side].name}`),
                    React.createElement("div", { style: { overflowX: "auto" } },
                        React.createElement("table", { style: { borderCollapse: "collapse", width: "100%" } },
                            React.createElement("thead", null,
                                React.createElement("tr", null,
                                    React.createElement("th", { style: nameStyle }, "Pitcher"),
                                    Array.from({ length: innCount }, (_, i) => (React.createElement("th", { key: i, style: cellStyle }, i < 7 ? i + 1 : `E${i + 1}`))),
                                    React.createElement("th", { style: cellStyle }, "Rest"))),
                            React.createElement("tbody", null, game.pitchers[side].map((pp, r) => {
                                const row = pitchSheetRow(pp, innCount);
                                return React.createElement("tr", { key: r },
                                    React.createElement("td", { style: nameStyle }, pp.num ? `#${pp.num} ${pp.name}` : pp.name),
                                    row.cells.map((_, i) => (React.createElement("td", { key: i, style: cellStyle }, sheetCellText(pp, row, i)))),
                                    React.createElement("td", { style: cellStyle }, dv ? daysRestFor(dv, creditedOf(pp)) : "\u2014"));
                            })))));
                return React.createElement("div", { className: "modal-back", onClick: () => setSheetOpen(false) },
                    React.createElement("div", { className: "modal season-modal", onClick: (e) => e.stopPropagation() },
                        React.createElement("h3", null, "Pitch count sheet"),
                        React.createElement("p", { style: { textTransform: "none", letterSpacing: 0 } },
                            "Running totals by inning",
                            dv ? ` \u00B7 ${dv.startsWith("LL ") ? "Little League" : dv.startsWith("USSSA ") ? "Pitch Smart" : "BNS"} ${dv} rules` : " \u00B7 no division set (Rest column off)",
                            " \u00B7 \u201C35 (37)\u201D = last batter called, credited 35"),
                        sideTable("home"),
                        sideTable("away"),
                        // Multi-day workload (BNS 5.2.8, 5.2.9.1, 5.2.9.2). Only shown
                        // for divisions the handbook actually publishes a 3-day figure
                        // for, and only when there's prior history to report.
                        (() => {
                            if (!dv || !THREE_DAY_MAX[dv])
                                return null;
                            const today = game.date || new Date().toISOString().slice(0, 10);
                            const rows = [];
                            ["home", "away"].forEach((sd) => {
                                (game.pitchers[sd] || []).forEach((p) => {
                                    if (!p.name || !p.name.trim())
                                        return;
                                    const hist = pitcherHistory(p.name, game.id, ruleSet(dv));
                                    const st = multiDayStatus(dv, hist, today, p.pitches || 0);
                                    if (hist.length || st.notes.length)
                                        rows.push({ side: sd, name: p.name, st });
                                });
                            });
                            if (!rows.length)
                                return null;
                            return React.createElement("div", { style: { marginTop: 12 } },
                                React.createElement("div", { className: "sit-sec" }, `Multi-day workload \u00b7 ${dv}`),
                                React.createElement("div", { className: "sit-table" },
                                    React.createElement("div", { className: "sit-row sit-head", style: { gridTemplateColumns: "1.5fr .6fr .6fr .8fr .7fr .7fr" } },
                                        React.createElement("span", null, "Pitcher"),
                                        React.createElement("span", null, "Today"),
                                        React.createElement("span", null, "2-day"),
                                        React.createElement("span", null, "3-day"),
                                        React.createElement("span", null, "Left"),
                                        React.createElement("span", null, "Tmrw")),
                                    rows.map((r, i) => React.createElement("div", { className: "sit-row", key: i, style: { gridTemplateColumns: "1.5fr .6fr .6fr .8fr .7fr .7fr" } },
                                        React.createElement("span", { className: "sit-lbl" }, r.name),
                                        React.createElement("span", null, r.st.d0),
                                        React.createElement("span", { style: r.st.daily && r.st.twoDay > r.st.daily ? { color: "var(--red)" } : null }, r.st.twoDay),
                                        React.createElement("span", { style: r.st.cap3 && r.st.threeDay > r.st.cap3 ? { color: "var(--red)" } : null }, `${r.st.threeDay}/${r.st.cap3}`),
                                        React.createElement("span", { style: r.st.roomToday === 0 ? { color: "var(--red)", fontWeight: 700 } : null }, r.st.roomToday === 0 ? "\u2014" : r.st.roomToday),
                                        React.createElement("span", { title: "throw this many more today and still be eligible tomorrow" }, r.st.roomForTomorrow == null ? "\u2014" : r.st.roomForTomorrow)))),
                                rows.filter((r) => r.st.notes.length).map((r, i) => React.createElement("p", { key: i, style: { textTransform: "none", letterSpacing: 0, color: "var(--red)", fontSize: 12, margin: "6px 0 0" } }, `${r.name}: ${r.st.notes.join(" \u00b7 ")}`)),
                                React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, color: "var(--powder)", fontSize: 11, margin: "6px 0 0" } }, "From saved games with dates \u00b7 handbook 5.2.7.1\u201313 \u00b7 \u201cTmrw\u201d = pitches left today while staying eligible tomorrow"),
                                ["home", "away"].map((sd) => { const v = catcherViolations(sd); return v.length ? React.createElement("p", { key: sd, style: { textTransform: "none", letterSpacing: 0, color: "var(--red)", fontSize: 12, margin: "6px 0 0" } }, `${teams[sd].name}: ${v.join(", ")} cannot catch today (${CATCH_AFTER_PITCH_MIN[division] > 1 ? "LL Reg VI \u2014 41+ pitches" : "BNS 5.2.7.21"})`) : null; }));
                        })(),
                        React.createElement("div", { className: "btnrow", style: { gridTemplateColumns: "1fr 1fr" } },
                            React.createElement("button", { className: "dg hit", onClick: sharePitchSheet }, "\uD83D\uDDBC Export sheet (image)"),
                            React.createElement("button", { className: "dg ghost", onClick: () => setSheetOpen(false) }, "Close"))));
            })(),
            seasonOpen &&
                (() => {
                    const data = computeSeason(seasonTeam, seasonType, seasonEvent, seasonYear);
                    const rows = seasonTab === "bat" ? data.bat : data.pit;
                    const sortVal = (row, col) => {
                        if (col === "name")
                            return row.name.toLowerCase();
                        if (col === "avg")
                            return row.ab > 0 ? row.h / row.ab : -1;
                        if (col === "obp") {
                            const d = row.ab + row.bb + row.hbp + row.sac;
                            return d > 0 ? (row.h + row.bb + row.hbp) / d : -1;
                        }
                        if (col === "ip")
                            return row.outs;
                        if (col === "era")
                            return row.outs > 0 ? row.er / row.outs : -1;
                        return row[col] || 0;
                    };
                    const sorted = [...rows].sort((a, b) => {
                        const va = sortVal(a, seasonSort.col), vb = sortVal(b, seasonSort.col);
                        return va < vb ? -seasonSort.dir : va > vb ? seasonSort.dir : a.name.localeCompare(b.name);
                    });
                    const teamCol = seasonTeam === "*" ? [["team", "Team", "t"]] : [];
                    const cols = seasonTab === "bat"
                        ? [["name", "Player", "l"]].concat(teamCol, [["gp", "GP"], ["ab", "AB"], ["r", "R"], ["h", "H"], ["x2b", "2B"], ["x3b", "3B"], ["xhr", "HR"], ["rbi", "RBI"], ["bb", "BB"], ["k", "K"], ["avg", "AVG"], ["obp", "OBP"]])
                        : [["name", "Player", "l"]].concat(teamCol, [["app", "APP"], ["ip", "IP"], ["h", "H"], ["r", "R"], ["er", "ER"], ["bb", "BB"], ["hbp", "HBP"], ["k", "K"], ["era", "ERA"]]);
                    const cellVal = (row, col) => {
                        if (col === "name")
                            return `${row.num ? `#${row.num} ` : ""}${row.name}`;
                        if (col === "team")
                            return row.team || "";
                        if (col === "avg")
                            return avg3(row.h, row.ab);
                        if (col === "obp")
                            return obp3(row);
                        if (col === "ip")
                            return ipDisplay(row.outs);
                        if (col === "era")
                            return era2(row.er, row.outs);
                        return row[col];
                    };
                    const clickCol = (col) => setSeasonSort((s) => (s.col === col ? { col, dir: -s.dir } : { col, dir: col === "name" ? 1 : -1 }));
                    const copyText = () => {
                        const head = cols.map((c) => c[1]).join("\t");
                        const body = sorted.map((r) => cols.map((c) => cellVal(r, c[0])).join("\t")).join("\n");
                        try {
                            navigator.clipboard.writeText(`${seasonTeam === "*" ? (seasonEvent !== "all" ? seasonEvent : "All teams") : seasonTeam} — Season stats\n${head}\n${body}`);
                        }
                        catch (_a) { }
                    };
                    return (React.createElement("div", { className: "modal-back", onClick: () => setSeasonOpen(false) },
                        React.createElement("div", { className: "modal season-modal", onClick: (e) => e.stopPropagation() },
                            React.createElement("h3", null, "\uD83D\uDCCA Season Stats"),
                            React.createElement("div", { className: "season-controls" },
                                React.createElement("select", { className: "dg-in", value: seasonTeam, onChange: (e) => setSeasonTeam(e.target.value), "aria-label": "Team" },
                                    React.createElement("option", { value: "*" }, seasonEvent !== "all" ? "All teams in event" : "All teams"),
                                    seasonTeamList(seasonType, seasonEvent, seasonYear).map((t) => (React.createElement("option", { key: t, value: t }, t)))),
                                React.createElement("span", { className: "season-gp" },
                                    data.gp,
                                    " ",
                                    data.gp === 1 ? "game" : "games")),
                            React.createElement("div", { className: "season-tabs" },
                                React.createElement("button", { className: `dg ${seasonTab === "bat" ? "" : "ghost"}`, onClick: () => { setSeasonTab("bat"); setSeasonSort({ col: "ab", dir: -1 }); } }, "Batting"),
                                React.createElement("button", { className: `dg ${seasonTab === "pit" ? "" : "ghost"}`, onClick: () => { setSeasonTab("pit"); setSeasonSort({ col: "outs", dir: -1 }); } }, "Pitching")),
                            // which games count toward these totals
                            React.createElement("div", { className: "season-tabs", style: { marginTop: 6 } }, [["all", "All"], ["season", "Season"], ["playoff", "Playoff"], ["tournament", "Tourney"]].map(([v, lbl]) => React.createElement("button", { key: v, className: `dg ${seasonType === v ? "" : "ghost"}`, style: { fontSize: 12, padding: "6px 4px" }, onClick: () => { setSeasonType(v); if (v === "season" || v === "all") setSeasonEvent("all"); setSeasonTeam("*"); } }, lbl))),
                            React.createElement("div", { style: { display: "grid", gridTemplateColumns: eventList().length > 0 ? "1fr 1fr" : "1fr", gap: 6, marginTop: 6 } },
                                React.createElement("select", { className: "dg-sel", value: seasonYear, onChange: (e) => setSeasonYear(e.target.value), "aria-label": "Filter by year" },
                                    React.createElement("option", { value: "all" }, "All years"),
                                    yearList().map((y) => React.createElement("option", { key: y, value: y }, y))),
                                eventList().length > 0 && React.createElement("select", { className: "dg-sel", value: seasonEvent, onChange: (e) => { setSeasonEvent(e.target.value); setSeasonTeam("*"); }, "aria-label": "Filter by event" },
                                    React.createElement("option", { value: "all" }, "All events"),
                                    eventList().map((n) => React.createElement("option", { key: n, value: n }, n)))),
                            sorted.length === 0 ? (React.createElement("p", { style: { color: "var(--powder)", textAlign: "center", padding: "24px 8px" } },
                                "No ",
                                seasonTab === "bat" ? "batting" : "pitching",
                                " stats for this team yet.")) : (React.createElement("div", { className: "season-table" },
                                React.createElement("table", null,
                                    React.createElement("thead", null,
                                        React.createElement("tr", null, cols.map(([col, label, al]) => (React.createElement("th", { key: col, className: `${al === "l" ? "l" : al === "t" ? "t" : ""} ${seasonSort.col === col ? "on" : ""}`, onClick: () => clickCol(col) },
                                            label,
                                            seasonSort.col === col ? (seasonSort.dir < 0 ? " ▾" : " ▴") : ""))))),
                                    React.createElement("tbody", null, sorted.map((r, i) => (React.createElement("tr", { key: i }, cols.map(([col, , al]) => (React.createElement("td", { key: col, className: al === "l" ? "l" : al === "t" ? "t" : "" }, cellVal(r, col))))))))))),
                            React.createElement("p", { className: "season-note" }, seasonTab === "bat"
                                ? "AVG = H/AB · OBP = (H+BB+HBP)/(AB+BB+HBP+SF). Players matched by name within the team."
                                : `ERA shown on a ${inningsBasisFor(game && game.division || division)}-inning basis · ER = runs minus unearned.`),
                            React.createElement("div", { className: "btnrow", style: { gridTemplateColumns: "1fr 1fr" } },
                                React.createElement("button", { className: "dg ghost", onClick: copyText }, "Copy table"),
                                React.createElement("button", { className: "dg ghost", onClick: () => setSeasonOpen(false) }, "Done")))));
                })(),
            bulkAdd && (() => {
                const f = bulkAdd;
                const set = (k, v) => setBulkAdd(Object.assign({}, f, { [k]: v }));
                const days = [["0", "Sun"], ["1", "Mon"], ["2", "Tue"], ["3", "Wed"], ["4", "Thu"], ["5", "Fri"], ["6", "Sat"]];
                return (React.createElement("div", { className: "modal-back", onClick: () => setBulkAdd(null) },
                    React.createElement("div", { className: "modal set-modal", onClick: (e) => e.stopPropagation() },
                        React.createElement("h3", null, "Add a run of games"),
                        React.createElement("p", { style: { textTransform: "none", letterSpacing: 0 } }, "Builds a weekly league schedule in one go. Edit any of them afterwards."),
                        React.createElement("div", { className: "limitrow" },
                            React.createElement("input", { className: "dg-in", placeholder: "Your team", value: f.us, onChange: (e) => set("us", e.target.value), "aria-label": "Your team" }),
                            React.createElement("span", { className: "limithint" }, "home and away alternate")),
                        React.createElement("input", { className: "dg-in", style: { width: "100%", marginBottom: 6 }, placeholder: "Opponents, comma separated", value: f.opp, onChange: (e) => set("opp", e.target.value), "aria-label": "Opponents" }),
                        React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, color: "var(--powder)", fontSize: 11, margin: "0 0 8px" } }, "They rotate in order. Leave blank to fill the names in later."),
                        React.createElement("div", { className: "limitrow" },
                            React.createElement("select", { className: "dg-sel", value: f.day, onChange: (e) => set("day", e.target.value), "aria-label": "Day of the week" },
                                days.map(([v, l]) => React.createElement("option", { key: v, value: v }, l))),
                            React.createElement("input", { className: "dg-in", type: "time", value: f.time, onChange: (e) => set("time", e.target.value), "aria-label": "Start time" })),
                        React.createElement("div", { className: "limitrow" },
                            React.createElement("input", { className: "dg-in", type: "date", value: f.start, onChange: (e) => set("start", e.target.value), "aria-label": "First game on or after" }),
                            React.createElement("input", { className: "dg-in", placeholder: "Field", value: f.field, onChange: (e) => set("field", e.target.value), "aria-label": "Field" })),
                        React.createElement("div", { className: "limitrow" },
                            React.createElement("input", { className: "dg-in", type: "number", inputMode: "numeric", value: f.count, onChange: (e) => set("count", e.target.value), "aria-label": "How many games" }),
                            React.createElement("select", { className: "dg-sel", value: f.every, onChange: (e) => set("every", e.target.value), "aria-label": "How often" },
                                React.createElement("option", { value: "1" }, "every week"),
                                React.createElement("option", { value: "2" }, "every 2 weeks"))),
                        React.createElement("label", { className: "togglerow" },
                            React.createElement("input", { type: "checkbox", checked: !!f.homeFirst, onChange: (e) => set("homeFirst", e.target.checked), "aria-label": "First game at home" }),
                            React.createElement("span", null, "First game at home")),
                        React.createElement("div", { className: "btnrow", style: { gridTemplateColumns: "1fr 1fr", marginTop: 10 } },
                            React.createElement("button", { className: "dg hit", disabled: !schedEvent.trim(), onClick: () => makeRun(f) }, `Create ${Math.max(1, Math.min(60, Number(f.count) || 0))} games`),
                            React.createElement("button", { className: "dg ghost", onClick: () => setBulkAdd(null) }, "Cancel"))))); })(),
            retag && (() => {
                const f = retag;
                const set = (k, v) => setRetag(Object.assign({}, f, { [k]: v }));
                const rec = games.find((r) => r.id === f.id);
                if (!rec)
                    return null;
                return (React.createElement("div", { className: "modal-back", onClick: () => setRetag(null) },
                    React.createElement("div", { className: "modal set-modal", onClick: (e) => e.stopPropagation() },
                        React.createElement("h3", null, "Change the tag"),
                        React.createElement("p", { style: { textTransform: "none", letterSpacing: 0 } },
                            `${rec.away.name} ${rec.awayRuns} \u2014 ${rec.homeRuns} ${rec.home.name} \u00b7 ${rec.date || ""}`),
                        React.createElement("div", { className: "limitrow" },
                            React.createElement("select", { className: "dg-sel", value: f.type, onChange: (e) => { const v = e.target.value; set("type", v); if (v === "season") set("ev", ""); }, "aria-label": "Game type" },
                                React.createElement("option", { value: "season" }, "Season game"),
                                React.createElement("option", { value: "tournament" }, "Tournament"),
                                React.createElement("option", { value: "playoff" }, "Playoff"),
                                React.createElement("option", { value: "exhibition" }, "Exhibition")),
                            React.createElement("span", { className: "limithint" }, "drives season stats")),
                        React.createElement("div", { className: "limitrow" },
                            React.createElement("input", { className: "dg-in", list: "dg-known-events", placeholder: "Event name", value: f.ev, onChange: (e) => set("ev", e.target.value), "aria-label": "Event name" }),
                            React.createElement("span", { className: "limithint" }, "groups it on the hub"),
                            React.createElement("datalist", { id: "dg-known-events" }, eventList().map((n) => React.createElement("option", { key: n, value: n })))),
                        React.createElement("div", { className: "limitrow" },
                            React.createElement("input", { className: "dg-in", placeholder: "Gm #", value: f.gnum, onChange: (e) => set("gnum", e.target.value), "aria-label": "Game number" }),
                            React.createElement("select", { className: "dg-sel", value: f.stage, onChange: (e) => set("stage", e.target.value), "aria-label": "Stage" },
                                React.createElement("option", { value: "" }, "Round robin"),
                                React.createElement("option", { value: "Tiebreaker" }, "Tiebreaker"),
                                React.createElement("option", { value: "Quarter-final" }, "Quarter"),
                                React.createElement("option", { value: "Semi-final" }, "Semi"),
                                React.createElement("option", { value: "Bronze" }, "Bronze"),
                                React.createElement("option", { value: "Championship" }, "Final"))),
                        React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, color: "var(--powder)", fontSize: 11, margin: "8px 0 0" } },
                            "Changes which season-stats filter and hub page this game appears under. Re-post it afterwards to move its card."),
                        React.createElement("div", { className: "btnrow", style: { gridTemplateColumns: "1fr 1fr", marginTop: 10 } },
                            React.createElement("button", { className: "dg hit", onClick: () => retagGame(rec, f.ev, f.type, f.stage, f.gnum) }, "Save tag"),
                            React.createElement("button", { className: "dg ghost", onClick: () => setRetag(null) }, "Cancel"))))); })(),
            // Add or edit a club. A full screen of its own: "Add your team" used
            // to drop into the game-setup screen, which is for scoring a game,
            // not for saving a club you keep all season.
            // The game sheet: everything about one fixture in one place, opened
            // by tapping it on a club's schedule.
            fxSheet && (() => {
                const f = fxSheet;
                const set = (patch) => setFxSheet(Object.assign({}, f, patch));
                const club = teams2.find((x) => x.id === f.clubId);
                // Drag a batter by the number on the left. Rows are a fixed
                // height, so how far the finger moved is how many spots it moved.
                const LCH = 44;
                const lcGripDown = (i) => (e) => {
                    e.preventDefault();
                    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_a) { }
                    setFxDrag({ from: i, cur: i, y0: e.clientY });
                };
                const lcGripMove = (e) => {
                    if (!fxDrag) return;
                    e.preventDefault();
                    const n = (f.lineup || []).length;
                    const to = Math.max(0, Math.min(n - 1, fxDrag.from + Math.round((e.clientY - fxDrag.y0) / LCH)));
                    if (to !== fxDrag.cur) setFxDrag(Object.assign({}, fxDrag, { cur: to }));
                };
                const lcGripUp = () => {
                    if (!fxDrag) return;
                    const { from, cur } = fxDrag;
                    if (from !== cur) {
                        const arr = (f.lineup || []).slice();
                        const [moved] = arr.splice(from, 1);
                        arr.splice(cur, 0, moved);
                        set({ lineup: arr });
                    }
                    setFxDrag(null);
                };
                const lcRowStyle = (i) => {
                    if (!fxDrag) return null;
                    const { from, cur } = fxDrag;
                    if (i === from) return { transform: `translateY(${(cur - from) * LCH}px)`, position: "relative", zIndex: 3 };
                    if (from < cur && i > from && i <= cur) return { transform: `translateY(${-LCH}px)` };
                    if (from > cur && i < from && i >= cur) return { transform: `translateY(${LCH}px)` };
                    return null;
                };
                const seg = (val, opts, key) => React.createElement("div", { className: "fx-seg" },
                    opts.map(([v, lbl]) => React.createElement("button", { key: v,
                        className: val === v ? "on" : "",
                        onClick: () => set({ [key]: v }) }, lbl)));
                return React.createElement("div", { className: "tp-screen" },
                    React.createElement("div", { className: "tp-body" },
                        React.createElement("div", { className: "tp-head" },
                            React.createElement("button", { className: "dg ghost", style: { padding: "5px 12px", fontSize: 12 }, onClick: () => setFxSheet(null) }, "\u2039 Back"),
                            React.createElement("b", null, `${f.atHome ? "vs" : "at"} ${f.opp || "TBD"}`)),
                        React.createElement("button", { className: "dg gold", style: { width: "100%", fontSize: 17, padding: "15px 0", marginBottom: 16 },
                            onClick: () => { const row = saveFxSheet(true);
                                if (row) scoreFixture(row, {
                                    side: f.atHome ? "away" : "home",
                                    lineup: (f.lineup || []).filter((pl) => (pl.name || "").trim())
                                        .map((pl) => ({ name: pl.name.trim(), num: String(pl.num || "").trim(), pos: pl.pos || "" })),
                                    logo: f.logo || "", color: f.color || "",
                                }); } }, "Score this game"),

                        React.createElement("label", { className: "fx-lab" }, "Opponent",
                            React.createElement("input", { className: "dg-in fx-in", value: f.opp, placeholder: "Club name",
                                onChange: (e) => set({ opp: e.target.value }),
                                // typing a club we've played before fills in their crest and
                                // last known card, so you only key it once a season
                                onBlur: (e) => { const nmv = e.target.value.trim();
                                    const cr = teamCrest(nmv, true);
                                    const sv = rosters.find((r) => lc(r.name) === lc(nmv));
                                    const blank = (f.lineup || []).every((pl) => !(pl.name || "").trim());
                                    set({ opp: e.target.value,
                                        logo: f.logo || cr.logo || "", color: f.color || cr.color || "",
                                        lineup: (blank && sv && (sv.lineup || []).length)
                                            ? sv.lineup.map((pl) => ({ num: pl.num || "", name: pl.name || "", pos: pl.pos || "" }))
                                            : f.lineup,
                                        rosterKnown: sv ? (sv.lineup || []).length : 0 }); } })),
                        React.createElement("div", { className: "fx-two" },
                            React.createElement("label", { className: "fx-lab" }, "Date",
                                React.createElement("input", { type: "date", className: "dg-in fx-in", value: f.date,
                                    onChange: (e) => set({ date: e.target.value }) })),
                            React.createElement("label", { className: "fx-lab" }, "Time",
                                React.createElement("input", { type: "time", className: "dg-in fx-in", value: f.time,
                                    onChange: (e) => set({ time: e.target.value }) }))),
                        React.createElement("div", { className: "fx-lab" }, "Home or away",
                            seg(f.atHome, [[true, "Home"], [false, "Away"]], "atHome")),
                        React.createElement("label", { className: "fx-lab" }, "Field",
                            React.createElement("input", { className: "dg-in fx-in", value: f.field, placeholder: "Diamond or park",
                                onChange: (e) => set({ field: e.target.value }) })),
                        React.createElement("div", { className: "fx-lab" }, "Game type",
                            seg(f.type, [["season", "League"], ["tournament", "Tournament"], ["exhibition", "Exhibition"]], "type")),
                        f.type === "tournament" && React.createElement("label", { className: "fx-lab" }, "Tournament name",
                            React.createElement("input", { className: "dg-in fx-in", value: f.event, placeholder: "e.g. Provincials",
                                onChange: (e) => set({ event: e.target.value }) })),

                        React.createElement("div", { className: "fx-lab" }, `${f.opp || "Opponent"} logo and colour`),
                        React.createElement("div", { className: "fx-crest" },
                            React.createElement("label", { className: "fx-thumb" },
                                f.logo ? React.createElement("img", { src: f.logo, alt: "" }) : React.createElement("span", null, "no logo"),
                                React.createElement("input", { type: "file", accept: "image/*", onChange: (e) => onSheetLogoPick(e) })),
                            React.createElement("label", { className: "dg ghost fx-pick" }, "Change logo",
                                React.createElement("input", { type: "file", accept: "image/*", onChange: (e) => onSheetLogoPick(e) })),
                            React.createElement("label", { className: "dg ghost fx-pick" },
                                React.createElement("i", { style: { background: f.color || "#888" } }), "Change colour",
                                React.createElement("input", { type: "color", value: f.color || "#1B57A0", onChange: (e) => set({ color: e.target.value }) })),
                            f.logo && React.createElement("button", { className: "dg ghost fx-pick", onClick: () => set({ logo: "" }) }, "Remove")),

                        React.createElement("div", { className: "fx-rosthead" },
                            React.createElement("span", null, `${f.opp || "Opponent"} lineup (optional)`),
                            React.createElement("button", { className: "dg ghost", onClick: () => { try { navigator.clipboard.writeText(rosterToText(f.lineup)); alert("Lineup copied."); } catch (_a) { } } }, "Copy"),
                            React.createElement("button", { className: "dg ghost", onClick: () => { try {
                                    navigator.clipboard.readText().then((v) => {
                                        const rows = textToRoster(v || "");
                                        if (rows.length) set({ lineup: rows });
                                    }).catch(() => { });
                                } catch (_a) { } } }, "Paste")),
                        React.createElement("p", { className: "tf-note" }, "A placeholder in batting order \u2014 you can fix it against their card at the plate meeting."),
                        React.createElement("div", { className: "lc-card" },
                            (f.lineup || []).map((pl, i) => React.createElement("div", {
                                    className: `lc-row ${fxDrag && fxDrag.from === i ? "dragging" : ""}`, key: i,
                                    style: lcRowStyle(i) },
                                React.createElement("button", { className: "lc-ord", "aria-label": `Batter ${i + 1} \u2014 drag to reorder`,
                                    onPointerDown: lcGripDown(i), onPointerMove: lcGripMove,
                                    onPointerUp: lcGripUp, onPointerCancel: lcGripUp },
                                    React.createElement("b", null, i + 1),
                                    React.createElement("i", null, "\u2261")),
                                React.createElement("input", { className: "dg-in lc-num", value: pl.num, placeholder: "#", inputMode: "numeric",
                                    onChange: (e) => set({ lineup: f.lineup.map((q, j) => (j === i ? Object.assign({}, q, { num: e.target.value }) : q)) }) }),
                                React.createElement("input", { className: "dg-in lc-name", value: pl.name, placeholder: `Batter ${i + 1}`,
                                    onChange: (e) => set({ lineup: f.lineup.map((q, j) => (j === i ? Object.assign({}, q, { name: e.target.value }) : q)) }) }),
                                React.createElement("select", { className: "dg-sel lc-pos", value: pl.pos,
                                    onChange: (e) => set({ lineup: f.lineup.map((q, j) => (j === i ? Object.assign({}, q, { pos: e.target.value }) : q)) }) },
                                    POSITIONS.map((v) => React.createElement("option", { key: v, value: v }, v || "POS"))),
                                React.createElement("button", { className: "dg ghost lc-x", "aria-label": "Remove",
                                    onClick: () => set({ lineup: f.lineup.filter((_, j) => j !== i) }) }, "\u00d7"))),
                            React.createElement("button", { className: "dg ghost lc-add",
                                onClick: () => set({ lineup: (f.lineup || []).concat([{ num: "", name: "", pos: "" }]) }) }, "+ Add a batter")),
                        f.rosterKnown > 0 && React.createElement("p", { className: "tf-note" }, `${f.rosterKnown} players, remembered from last time.`),

                        React.createElement("div", { className: "fx-lab" }, "Not scoring this one in the app?",
                            seg(f.finalMode, [["none", "No final score"], ["score", "Enter final score"]], "finalMode")),
                        f.finalMode === "score" && React.createElement("div", { className: "fx-two" },
                            React.createElement("label", { className: "fx-lab" }, `${f.atHome ? (f.opp || "Visitors") : (club ? club.name : "Visitors")} runs`,
                                React.createElement("input", { className: "dg-in fx-in", type: "number", inputMode: "numeric", value: f.aRuns,
                                    onChange: (e) => set({ aRuns: e.target.value }) })),
                            React.createElement("label", { className: "fx-lab" }, `${f.atHome ? (club ? club.name : "Home") : (f.opp || "Home")} runs`,
                                React.createElement("input", { className: "dg-in fx-in", type: "number", inputMode: "numeric", value: f.hRuns,
                                    onChange: (e) => set({ hRuns: e.target.value }) }))),

                        React.createElement("div", { className: "fx-two", style: { marginTop: 16 } },
                            React.createElement("button", { className: "dg ghost", onClick: () => setFxSheet(null) }, "Cancel"),
                            React.createElement("button", { className: "dg gold", onClick: () => saveFxSheet(false) }, f.id ? "Save changes" : "Add to schedule")),
                        f.id && React.createElement("button", { className: "dg danger-btn", style: { width: "100%", marginTop: 12 },
                            onClick: () => { if (!window.confirm("Remove this game from the schedule?")) return;
                                saveSchedule(schedule.filter((r) => r.id !== f.id)); setFxSheet(null); } }, "Remove from schedule")));
            })(),
            teamForm && (() => {
                const f = teamForm;
                const set = (patch) => setTeamForm(Object.assign({}, f, patch));
                const setRow = (i, patch) => set({ roster: f.roster.map((p, j) => (j === i ? Object.assign({}, p, patch) : p)) });
                return React.createElement("div", { className: "tp-screen" },
                    React.createElement("div", { className: "tp-body" },
                        React.createElement("div", { className: "tp-head" },
                            React.createElement("button", { className: "dg ghost", style: { padding: "5px 12px", fontSize: 12 }, onClick: () => setTeamForm(null) }, "\u2039 Back"),
                            React.createElement("b", null, f.id ? "Edit club" : "New club")),
                        React.createElement("div", { className: "tp-edit" },
                            React.createElement("label", null, "Club name",
                                React.createElement("input", { className: "dg-in", value: f.name, placeholder: "Club name",
                                    onChange: (e) => set({ name: e.target.value }), autoFocus: !f.id })),
                            React.createElement("label", null, "Season",
                                React.createElement("input", { className: "dg-in", value: f.season, placeholder: "2027 Season",
                                    onChange: (e) => set({ season: e.target.value }) })),
                            React.createElement("div", { className: "tp-edit-row" },
                                React.createElement("label", { className: "tp-colour" }, "Colour",
                                    React.createElement("input", { type: "color", className: "dg-in", value: f.color || "#1B57A0",
                                        onChange: (e) => set({ color: e.target.value }) })),
                                // Most clubs are two colours. The second is optional:
                                // left empty, everything renders in the first alone.
                                React.createElement("label", { className: "tp-colour" }, "Trim",
                                    React.createElement("input", { type: "color", className: "dg-in", value: f.color2 || "#F5C518",
                                        onChange: (e) => set({ color2: e.target.value }) })),
                                f.color2 && React.createElement("button", { className: "dg ghost", style: { flex: "0 0 auto", alignSelf: "flex-end" },
                                    onClick: () => set({ color2: "" }) }, "No trim"),
                                React.createElement("label", { className: "tp-crest" }, "Crest",
                                    React.createElement("div", { className: "crest-box" },
                                        f.logo
                                            ? React.createElement("img", { src: f.logo, alt: "" })
                                            : React.createElement("span", null, "tap to add")),
                                    React.createElement("input", { type: "file", accept: "image/*", onChange: onFormLogoPick })),
                                f.logo && React.createElement("button", { className: "dg ghost", style: { flex: "0 0 auto" }, onClick: () => set({ logo: "" }) }, "Remove"))),
                        React.createElement("h3", { className: "tf-h" }, "Roster"),
                        React.createElement("p", { className: "tf-note" }, "Numbers and positions are optional \u2014 a name is enough to start. You can change all of this later."),
                        f.roster.map((p, i) => React.createElement("div", { className: "tf-row", key: i },
                            React.createElement("input", { className: "dg-in tf-num", value: p.num, placeholder: "#", inputMode: "numeric",
                                onChange: (e) => setRow(i, { num: e.target.value }) }),
                            React.createElement("input", { className: "dg-in tf-name", value: p.name, placeholder: `Player ${i + 1}`,
                                onChange: (e) => setRow(i, { name: e.target.value }) }),
                            React.createElement("select", { className: "dg-sel tf-pos", value: p.pos,
                                onChange: (e) => setRow(i, { pos: e.target.value }) },
                                POSITIONS.map((v) => React.createElement("option", { key: v, value: v }, v || "POS"))),
                            React.createElement("button", { className: "dg ghost tf-x", onClick: () => set({ roster: f.roster.filter((_, j) => j !== i) }) }, "\u00d7"))),
                        React.createElement("button", { className: "dg ghost", style: { width: "100%", marginTop: 6, borderStyle: "dashed" },
                            onClick: () => set({ roster: f.roster.concat([{ num: "", name: "", pos: "" }]) }) }, "+ Add a player"),
                        React.createElement("button", { className: "dg gold", style: { width: "100%", marginTop: 16, fontSize: 17, padding: "14px 0" },
                            onClick: saveTeamForm }, f.id ? "Save club" : "Save club and open it"),
                        // Deleting a club removes the club only. Its saved games and
                        // the schedule stay exactly where they are.
                        f.id && React.createElement("button", { className: "dg danger-btn", style: { width: "100%", marginTop: 12 },
                            onClick: () => {
                                const nmv = (f.name || "this club").trim();
                                if (!window.confirm(`Delete ${nmv}? Its games and schedule are kept \u2014 only the club is removed.`))
                                    return;
                                const next = teams2.filter((x) => x.id !== f.id);
                                setTeams2(next);
                                persistTeams(next);
                                setTeamForm(null);
                                setTeamPage(null);
                            } }, "Delete club")));
            })(),
            // The club page and these sheets are both position:fixed at the same
            // z-index, so whichever renders last wins. The club page is last, and
            // it was painting straight over the sheet opened from it.
            teamPage && !fxSheet && !teamForm && (() => {
                const t = teams2.find((x) => x.id === teamPage);
                if (!t)
                    return null;
                const k = lcName(t.name);
                const mineGame = (g) => lcName(g.away && g.away.name) === k || lcName(g.home && g.home.name) === k;
                const played = games.filter(mineGame)
                    .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
                const fixtures = schedule.filter((r) => !r.played && (lcName(r.away) === k || lcName(r.home) === k))
                    .sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
                let w = 0, l = 0, rf = 0, ra = 0;
                played.forEach((g) => {
                    const home = lcName(g.home && g.home.name) === k;
                    const us = home ? g.homeRuns : g.awayRuns, them = home ? g.awayRuns : g.homeRuns;
                    rf += us; ra += them;
                    if (us > them) w += 1; else if (them > us) l += 1;
                });
                const when = (r) => {
                    const d = r.date ? new Date(r.date + "T12:00:00") : null;
                    return d ? d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) : "";
                };
                const oppOf = (r) => (lcName(r.home) === k ? r.away : r.home);
                const line = (g) => {
                    const home = lcName(g.home && g.home.name) === k;
                    const us = home ? g.homeRuns : g.awayRuns, them = home ? g.awayRuns : g.homeRuns;
                    const opp = home ? g.away.name : g.home.name;
                    const res = us > them ? "W" : us < them ? "L" : "T";
                    return { opp, res, score: `${us}\u2013${them}`, home };
                };
                return (React.createElement("div", { className: "tp-screen" },
                    React.createElement("div", { className: "tp-body" },
                        React.createElement("div", { className: "tp-head" },
                            React.createElement("button", { className: "dg ghost", style: { padding: "5px 12px", fontSize: 12 }, onClick: () => setTeamPage(null) }, "\u2039 Home"),
                            React.createElement("b", null, t.name),
                            React.createElement("button", { className: "dg ghost", style: { padding: "5px 12px", fontSize: 12 }, onClick: () => setTeamForm(blankTeamForm(t)) }, "Edit")),
                        React.createElement("div", { className: "tp-season" },
                            React.createElement("b", null, (t.seasons[t.seasons.length - 1] || {}).label || "Season"),
                            React.createElement("button", { className: "dg ghost", style: { padding: "6px 12px", fontSize: 12 }, onClick: () => {
                                    const yr = new Date().getFullYear() + 1;
                                    const lbl = prompt("New season name", yr + " Season");
                                    if (!lbl)
                                        return;
                                    const next = teams2.map((x) => (x.id === t.id
                                        ? Object.assign({}, x, { seasons: x.seasons.concat([{ id: "s" + Date.now(), label: lbl.trim() }]) })
                                        : x));
                                    setTeams2(next);
                                    persistTeams(next);
                                } }, "New season")),
                        React.createElement("div", { className: "tp-rec" },
                            `Record ${w}\u2013${l} \u00b7 ${rf} for, ${ra} against \u00b7 ${rf - ra > 0 ? "+" : ""}${rf - ra}`),

                        teamTab === "schedule" && (() => {
                            const crest = (n) => teamCrest(n, true);
                            // The whole row opens the game sheet — tapping a card and
                            // having nothing happen is the obvious thing to try first.
                            const gcard = (key, dateStr, timeStr, opp, atHome, venue, right, onGo) =>
                                React.createElement(onGo ? "button" : "div", { className: "gcard", key, onClick: onGo || undefined },
                                    React.createElement("span", { className: "gc-when" }, dateStr,
                                        timeStr ? React.createElement("i", null, timeStr) : null),
                                    (() => { const c = crest(opp);
                                        return c.logo
                                            ? React.createElement("img", { className: "gc-logo", src: c.logo, alt: "" })
                                            : React.createElement("span", { className: "gc-logo blank", style: c.color ? { background: c.color } : null }); })(),
                                    React.createElement("span", { className: "gc-opp" },
                                        React.createElement("b", null, atHome ? "vs " : "at ", opp || "TBD"),
                                        venue ? React.createElement("i", null, venue) : null),
                                    right,
                                    onGo ? React.createElement("span", { className: "gc-go" }, "\u203a") : null);
                            const monthOf = (d) => { const x = d ? new Date(d + "T12:00:00") : null;
                                return x ? x.toLocaleDateString(undefined, { month: "long", year: "numeric" }) : "Unscheduled"; };
                            const dayOf = (d) => { const x = d ? new Date(d + "T12:00:00") : null;
                                return x ? x.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) : ""; };
                            const t12 = (v) => { const p = String(v || "").split(":");
                                if (p.length < 2) return "";
                                let hh = parseInt(p[0], 10); const ap = hh >= 12 ? "PM" : "AM";
                                hh = hh % 12 || 12; return `${hh}:${p[1]} ${ap}`; };
                            // everything for this club on one timeline, newest month first
                            const all = fixtures.map((r) => ({ d: r.date, t: r.time, opp: oppOf(r),
                                    home: lcName(r.home) === k, venue: r.field, fx: r }))
                                .concat(played.map((g) => { const L = line(g);
                                    return { d: g.date, t: g.gameTime, opp: L.opp, home: L.home,
                                        venue: g.fieldName, res: L, gm: g }; }));
                            const byMonth = {};
                            all.forEach((x) => { const m = monthOf(x.d); (byMonth[m] = byMonth[m] || []).push(x); });
                            const months = Object.keys(byMonth).sort((a, b) => {
                                const pa = byMonth[a][0].d || "", pb = byMonth[b][0].d || "";
                                return pb.localeCompare(pa);
                            });
                            return React.createElement(React.Fragment, null,
                            React.createElement("div", { className: "btnrow", style: { gridTemplateColumns: "1fr 1fr", marginBottom: 10 } },
                                React.createElement("button", { className: "dg ghost", onClick: () => openFxSheet(t, null) }, "Add a game"),
                                React.createElement("button", { className: "dg ghost", onClick: () => { setTeamPage(null); setSchedMode("season"); setSchedOpen(true); setBulkAdd({ opp: "", us: t.name, day: "2", time: "18:30", field: "", start: gameDate, count: "10", every: "1", homeFirst: true }); } }, "Add weekly games")),
                            fixtures[0] && React.createElement(React.Fragment, null,
                                React.createElement("div", { className: "sit-sec" }, "Next game"),
                                gcard("next", dayOf(fixtures[0].date), t12(fixtures[0].time),
                                    oppOf(fixtures[0]), lcName(fixtures[0].home) === k, fixtures[0].field,
                                    React.createElement("span", { className: "gc-time" }, t12(fixtures[0].time)),
                                    () => openFxSheet(t, fixtures[0]))),
                            months.map((m) => React.createElement(React.Fragment, { key: m },
                                React.createElement("div", { className: "sit-sec", style: { marginTop: 12 } }, m),
                                byMonth[m].sort((a, b) => String(a.d || "").localeCompare(String(b.d || "")))
                                    .map((x, i) => gcard(m + i, dayOf(x.d), t12(x.t), x.opp, x.home, x.venue,
                                        x.res
                                            ? React.createElement("span", { className: `gc-res ${x.res.res}` }, x.res.res, " ", x.res.score)
                                            : React.createElement("span", { className: "gc-time" }, t12(x.t)),
                                        // a finished game opens its box score, play-by-play
                                        // and decisions; an upcoming one opens the game sheet
                                        x.fx ? () => openFxSheet(t, x.fx)
                                            : x.gm ? () => { setTeamPage(null); reopenGame(x.gm); } : null)))),
                            !fixtures.length && !played.length && React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, color: "var(--powder)" } }, "No games yet. Add a schedule and they'll appear here.")); })(),
                        teamTab === "stats" && React.createElement("div", null,
                            React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, color: "var(--powder)" } }, `${played.length} games scored.`),
                            React.createElement("button", { className: "dg hit", style: { width: "100%" }, onClick: () => { setTeamPage(null); setSeasonTeam(t.name); setSeasonOpen(true); } }, "Open season stats")),
                        teamTab === "roster" && React.createElement("div", null,
                            t.roster.length === 0
                                ? React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, color: "var(--powder)" } }, "No roster saved. Save one from the lineup screen and it'll live here.")
                                : t.roster.map((p, i) => React.createElement("div", { className: "tp-row", key: i },
                                    React.createElement("span", { className: "tp-when" }, p.num ? "#" + p.num : ""),
                                    React.createElement("span", { className: "tp-opp" }, p.name),
                                    React.createElement("span", { className: "tp-res" }, p.pos || ""))),
                            React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, color: "var(--powder)", fontSize: 11, marginTop: 8 } }, `${t.roster.length} players`),
                            React.createElement("button", { className: "dg ghost", style: { width: "100%", marginTop: 10 }, onClick: () => setTeamForm(blankTeamForm(t)) }, t.roster.length ? "Edit the roster" : "Add players")),
                        teamTab === "share" && (() => {
                            const label = (t.seasons[t.seasons.length - 1] || {}).label || t.name;
                            const url = teamLink(t.name);
                            const on = t.pageOn !== false;
                            const mode = t.nameMode === "numbers" ? "numbers" : "names";
                            return React.createElement("div", { className: "tp-share" },
                                React.createElement("h3", null, "Season page"),
                                React.createElement("p", null, "Parents and fans can follow the schedule, results, record and season stats. Games you score with a live link show a Watch live button. The page is only reachable by its link."),
                                React.createElement("div", { className: "tp-row" },
                                    React.createElement("span", null, "Status"),
                                    React.createElement("b", { className: on ? "on" : "" }, on ? "On" : "Off")),
                                React.createElement("div", { className: "tp-url" }, url),
                                React.createElement("div", { className: "tp-two" },
                                    React.createElement("button", { className: "dg ghost", onClick: () => {
                                            if (on && !window.confirm("Turn the season page off? The link stops working for anyone you have given it to."))
                                                return;
                                            patchTeam(t.id, { pageOn: !on });
                                        } }, on ? "Turn off season page" : "Turn on season page"),
                                    React.createElement("button", { className: "dg ghost", disabled: !on, onClick: () => {
                                            if (navigator.share) { navigator.share({ title: `${t.name} \u2014 ${label}`, url }).catch(() => { }); return; }
                                            try { navigator.clipboard.writeText(url); alert("Link copied."); } catch (_a) { }
                                        } }, "Share link")),
                                // Children's names on a page one share away from anyone. Numbers
                                // only is the safe default to offer, and it is one tap.
                                React.createElement("div", { className: "tp-row names" },
                                    React.createElement("span", null, "Player names"),
                                    React.createElement("div", { className: "tp-seg" },
                                        React.createElement("button", { className: mode === "names" ? "on" : "", onClick: () => patchTeam(t.id, { nameMode: "names" }) }, "Show names"),
                                        React.createElement("button", { className: mode === "numbers" ? "on" : "", onClick: () => patchTeam(t.id, { nameMode: "numbers" }) }, "Numbers only"))),
                                React.createElement("button", { className: "dg ghost", style: { width: "100%", marginTop: 14 }, disabled: !on, onClick: () => {
                                        const k2 = lcName(t.name);
                                        const mine = games.filter((g) => lcName(g.away && g.away.name) === k2 || lcName(g.home && g.home.name) === k2);
                                        mine.forEach((g) => publishSavedGameSmart(g, () => { }));
                                        const fx = schedule.filter((r) => !r.played && (lcName(r.away) === k2 || lcName(r.home) === k2));
                                        fx.forEach((r) => publishFixture(r, false));
                                        alert(`Sent ${mine.length} result${mine.length === 1 ? "" : "s"} and ${fx.length} upcoming game${fx.length === 1 ? "" : "s"} to the season page.`);
                                    } }, "Send update now"));
                        })(),
                        null),
                    React.createElement("div", { className: "tp-tabs" },
                        [["schedule", "Schedule"], ["stats", "Stats"], ["roster", "Roster"], ["share", "Share"]]
                            .map(([v, lbl]) => React.createElement("button", { key: v, className: teamTab === v ? "on" : "", onClick: () => setTeamTab(v) }, lbl))))); })(),
            archiveView && (() => {
                const r = archiveView;
                const ls = r.linescore || (r.snapshot && r.snapshot.game && r.snapshot.game.linescore) || [];
                const log = r.relayLog || (r.snapshot && r.snapshot.game && r.snapshot.game.relayLog) || [];
                const ord = (n) => n + (["th", "st", "nd", "rd"][(n % 100 - 20) % 10] || ["th", "st", "nd", "rd"][n % 100] || "th");
                return (React.createElement("div", { className: "modal-back", onClick: () => setArchiveView(null) },
                    React.createElement("div", { className: "modal set-modal", onClick: (e) => e.stopPropagation() },
                        React.createElement("h3", null, `${r.away.name} ${r.awayRuns} \u2014 ${r.homeRuns} ${r.home.name}`),
                        React.createElement("p", { style: { textTransform: "none", letterSpacing: 0 } },
                            [r.date, r.gnum ? `Game ${r.gnum}` : "", r.fieldName, r.eventName].filter(Boolean).join(" \u00b7 ")),
                        ls.length > 0 && React.createElement("table", { className: "linescore", style: { marginBottom: 10 } },
                            React.createElement("thead", null, React.createElement("tr", null,
                                React.createElement("th", null, ""),
                                ls.map((_, i) => React.createElement("th", { key: i }, i + 1)),
                                React.createElement("th", null, "R"), React.createElement("th", null, "H"), React.createElement("th", null, "E"))),
                            React.createElement("tbody", null, ["away", "home"].map((sd) => React.createElement("tr", { key: sd },
                                React.createElement("td", { className: "tm" }, (r[sd].name || "").slice(0, 12)),
                                ls.map((row, i) => React.createElement("td", { key: i }, row[sd] == null ? "\u00b7" : row[sd])),
                                React.createElement("td", null, sd === "away" ? r.awayRuns : r.homeRuns),
                                React.createElement("td", null, (r.hits && r.hits[sd]) || 0),
                                React.createElement("td", null, (r.errors && r.errors[sd]) || 0))))),
                        React.createElement("div", { className: "sit-sec" }, `Play-by-play \u00b7 ${log.length} events`),
                        log.length === 0
                            ? React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, color: "var(--powder)" } }, "No play-by-play was recovered for this game.")
                            : React.createElement("div", { className: "plog", style: { textAlign: "left", maxHeight: "46vh", overflowY: "auto" } },
                                log.slice().reverse().map((e, i) => React.createElement("div", { className: "plog-row", key: i },
                                    React.createElement("span", { className: "plog-inn" }, `${e.h === "bottom" ? "B" : "T"}${e.i || ""}`),
                                    React.createElement("span", null,
                                        e.p
                                            ? React.createElement("span", null,
                                                React.createElement("b", null, e.b || ""), " ",
                                                e.q ? React.createElement("span", { style: { color: "var(--powder)" } }, e.q.split(" ").join("-"), " ") : null,
                                                (e.m || []).map((m, mi) => React.createElement("i", { key: mi, style: { color: "var(--amberw)", display: "block" } }, m.t || m)),
                                                e.r || "")
                                            : React.createElement("i", { style: { color: e.k === "half" ? "var(--amberw)" : "var(--powder)" } }, e.t || ""))))),
                        React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, color: "var(--powder)", fontSize: 11, marginTop: 8 } },
                            "Recovered from the live relay. Per-player box score wasn\u2019t part of the broadcast, so it isn\u2019t here."),
                        React.createElement("button", { className: "dg ghost", style: { width: "100%", marginTop: 8 }, onClick: () => setArchiveView(null) }, "Close")))); })(),
            delayMenu && game && (React.createElement("div", { className: "modal-back", onClick: () => setDelayMenu(false) },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "Stop the clock"),
                    React.createElement("p", null, "Game time keeps running until you resume, but the stoppage is taken out of the game\u2019s length."),
                    React.createElement("div", { className: "btnrow", style: { gridTemplateColumns: "1fr 1fr" } },
                        ["Rain delay", "Injury", "Lightning", "Field repair", "Darkness", "Other delay"].map((why) => React.createElement("button", { key: why, className: "dg ghost", onClick: () => { pauseClock(why); setDelayMenu(false); } }, why))),
                    React.createElement("button", { className: "dg ghost", style: { width: "100%", marginTop: 10 }, onClick: () => setDelayMenu(false) }, "Cancel")))),
            settingsOpen && (() => {
                    const lsBytes = (() => { try {
                        let n = 0;
                        for (let i = 0; i < localStorage.length; i++) {
                            const k = localStorage.key(i);
                            n += (k || "").length + (localStorage.getItem(k) || "").length;
                        }
                        return n;
                    }
                    catch (_a) {
                        return 0;
                    } })();
                    const kb = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.round(n / 1024) + " KB");
                    const PANEL_FIX = React.createElement("div", { className: "set-group" },
                        React.createElement("button", { className: "dg hit", style: { width: "100%", marginBottom: 6 }, onClick: () => {
                                const on = !homeMode;
                                setHomeMode(on);
                                try {
                                    localStorage.setItem("dugoutiq-home-v1", on ? "1" : "0");
                                }
                                catch (_a) { }
                                setSettingsOpen(false);
                                setSetPane(null);
                            } }, homeMode ? "\u21A9 Back to game setup" : "\u2728 Try the new team home screen"),
                        React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, color: "var(--powder)", fontSize: 11, margin: "0 0 10px" } },
                            "Your clubs, their schedules and one tap to score the next game. Switch back any time \u2014 nothing is lost either way."),
                        React.createElement("button", { className: "dg ghost", style: { width: "100%", marginBottom: 6 }, onClick: () => location.reload() }, "\u21BB Reload the app"),
                        React.createElement("button", { className: "dg ghost", style: { width: "100%", marginBottom: 6 }, onClick: () => {
                                if (!confirm("Close the game in progress and go back to setup?\n\nSaved games, rosters and schedules are NOT affected."))
                                    return;
                                try {
                                    localStorage.removeItem(SAVE_KEY);
                                }
                                catch (_a) { }
                                location.reload();
                            } }, "\u2716 Close the game in progress"),
                        React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, color: "var(--powder)", fontSize: 11, margin: "0 0 4px" } },
                            "Neither touches your saved games. Use the second if the scoring screen won\u2019t load."));
                    const PANEL_LOOK = React.createElement("div", { className: "set-group" },
                        React.createElement("div", { className: "theme-swatches" },
                            PRESET_TEAM_COLORS.map((c) => (React.createElement("button", { key: c, type: "button", className: `swatch ${themeColor === c ? "sel" : ""}`, style: { background: c }, onClick: () => setThemeColor(c), "aria-label": "Set app theme color" }))),
                            React.createElement("input", { type: "color", className: "swatch-custom", value: themeColor, onChange: (e) => setThemeColor(e.target.value), "aria-label": "Custom app theme color" }),
                            React.createElement("label", { className: "logo-btn" },
                                themeLogo ? React.createElement("img", { src: themeLogo, alt: "app logo" }) : "\uFF0B Logo",
                                React.createElement("input", { type: "file", accept: "image/*", onChange: onThemeLogoPick, style: { display: "none" } })),
                            themeLogo && (React.createElement("button", { type: "button", className: "logo-rm", onClick: () => setThemeLogo(""), "aria-label": "Remove logo" }, "\u2715"))),
                        React.createElement("p", { className: "set-hint" }, "Sets the accent color and the watermark in the diamond."));
                    const PANEL_BACKUP = React.createElement("div", { className: "set-group" },
                        bkMeta && (React.createElement("div", { className: "set-code" },
                            React.createElement("div", { style: { fontSize: 11, color: "#A9C5E8", letterSpacing: ".05em", marginBottom: 2 } }, "YOUR BACKUP CODE"),
                            React.createElement("div", { style: { fontFamily: "'Saira Condensed', sans-serif", fontSize: 17, fontWeight: 700, color: "#F5C518", letterSpacing: ".12em", userSelect: "all" } }, bkMeta.code),
                            React.createElement("div", { style: { fontSize: 11, opacity: 0.65, marginTop: 3 } },
                                "Last backed up ",
                                new Date(bkMeta.t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })))),
                        React.createElement("button", { className: "dg hit", style: { width: "100%", marginBottom: 8 }, onClick: runBackup, disabled: bkBusy }, bkBusy ? "Working\u2026" : bkMeta ? "\u2601\uFE0F Back up now (updates your code)" : "\u2601\uFE0F Back up now"),
                        React.createElement("div", { className: "btnrow", style: { gridTemplateColumns: "1fr 1fr", marginBottom: 8 } },
                            React.createElement("button", { className: "dg ghost", onClick: exportBackupFile, disabled: bkBusy }, "\u2B07\uFE0F Export file"),
                            React.createElement("label", { className: "dg ghost", style: { textAlign: "center", cursor: "pointer" } },
                                "\uD83D\uDCC2 Import file",
                                React.createElement("input", { type: "file", accept: "application/json,.json", onChange: importBackupFile, style: { display: "none" } }))),
                        React.createElement("div", { style: { display: "flex", gap: 8 } },
                            React.createElement("input", { className: "dg-in", style: { flex: 1, textTransform: "uppercase" }, value: restoreIn, onChange: (e) => setRestoreIn(e.target.value), placeholder: "Backup code\u2026", "aria-label": "Backup code to restore", autoComplete: "off" }),
                            React.createElement("button", { className: "dg ghost", onClick: runRestore, disabled: bkBusy || !restoreIn.trim() }, "Restore")),
                        bkMsg && (React.createElement("p", { className: "set-hint", style: { color: bkMsg.ok ? "#3ad07a" : "#E8915A", opacity: 1 } }, bkMsg.text)),
                        React.createElement("p", { className: "set-hint" }, "Saves your games, teams, rosters, settings and activation. Cloud backup needs internet; Export file works offline \u2014 keep one before playoffs."));
                    const PANEL_PUBLIC = React.createElement("div", { className: "set-group" },
                        React.createElement("a", { href: "/games.html", target: "_blank", rel: "noopener", className: "dg", style: { display: "block", textAlign: "center", textDecoration: "none" } }, "Open the public Games page \u2192"),
                        React.createElement("p", { className: "set-hint" }, "Games appear there only when a scorer ticks \u201Clist publicly\u201D in the live-share window."));
                return (React.createElement("div", { className: "modal-back", onClick: () => { setSettingsOpen(false); setSetPane(null); } },
                React.createElement("div", { className: "modal set-modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, setPane
                        ? React.createElement("span", null,
                            React.createElement("button", { className: "dg ghost", style: { padding: "4px 10px", fontSize: 13, marginRight: 10, verticalAlign: "middle" }, onClick: () => setSetPane(null) }, "\u2039 Back"),
                            setPane)
                        : "\u2699\uFE0F Settings"),
                    // A menu of destinations rather than one long scroll — each
                    // opens its own panel, with Back to return here.
                    !setPane && React.createElement("div", { className: "set-menu" },
                        [["Fix a problem", "\uD83D\uDD27", "Reload, or close a game that won\u2019t load"],
                            ["App look", "\uD83C\uDFA8", "Accent colour and diamond watermark"],
                            ["Backup & restore", "\uD83D\uDCBE", "Cloud backup, export and import"],
                            ["Public games", "\uD83D\uDCE1", "The page parents can browse"]]
                            .map(([label, icon, hint]) => React.createElement("button", { key: label, className: "set-item", onClick: () => setSetPane(label) },
                                React.createElement("span", { className: "set-item-ic" }, icon),
                                React.createElement("span", { className: "set-item-tx" },
                                    React.createElement("b", null, label),
                                    React.createElement("span", null, hint)),
                                React.createElement("span", { className: "set-item-ar" }, "\u203A")))),
                    setPane === "Fix a problem" && React.createElement(React.Fragment, null,
                        PANEL_FIX,
                        React.createElement("div", { className: "set-group" },
                            React.createElement("div", { className: "set-sec" }, "Storage"),
                            React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, fontSize: 13 } },
                                "Browser storage in use: ", React.createElement("b", { style: { color: lsBytes > 4000000 ? "var(--red)" : "var(--amberw)" } }, kb(lsBytes)),
                                " of about 5 MB. Saved games now live in a separate, much larger store \u2014 this figure covers settings, rosters and the game in progress."),
                            React.createElement("button", { className: "dg hit", style: { width: "100%", marginTop: 6 }, onClick: runRecovery }, "\uD83D\uDD0D Find my saved games"))),
                    setPane === "App look" && PANEL_LOOK,
                    setPane === "Backup & restore" && PANEL_BACKUP,
                    setPane === "Public games" && PANEL_PUBLIC,
                    React.createElement("div", { className: "set-foot" },
                        React.createElement("button", { className: "dg ghost", style: { width: "100%" }, onClick: () => { setSettingsOpen(false); setSetPane(null); } }, "Done"),
                        React.createElement("p", { className: "set-ver" },
                            "DugoutIQ \u2014 Manage the Game \u00B7 App v",
                            APP_VERSION + " · Game Day 5"))))); })(),
            liveOpen && (React.createElement("div", { className: "modal-back", onClick: () => setLiveOpen(false) },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "Live spectator link"),
                    React.createElement("p", { style: { marginBottom: "6px" } },
                        React.createElement("span", { style: {
                                display: "inline-block",
                                width: "9px",
                                height: "9px",
                                borderRadius: "50%",
                                background: liveOn ? "#3ad07a" : "#888",
                                marginRight: "7px",
                            } }),
                        liveOn ? "Broadcasting live" : "Paused",
                        " \u00B7 this link stays the same even if you close or reload the app."),
                    React.createElement("p", null, "Share it. Anyone who opens it watches the game update live \u2014 view only, no controls. It refreshes itself every few seconds."),
                    liveCode && game && phase==="game" && React.createElement("button",{type:"button",className:"u-fanlink",onClick:showFans},"Open fan view"), React.createElement("input", { readOnly: true, value: liveLink(), onFocus: (e) => e.target.select(), style: {
                            width: "100%",
                            padding: "10px",
                            borderRadius: "8px",
                            border: "1px solid #2B5AA0",
                            background: "#0E1A3A",
                            color: "#fff",
                            fontSize: "13px",
                            marginBottom: "10px",
                        } }),
                    React.createElement("label", { style: {
                            display: "flex",
                            alignItems: "flex-start",
                            gap: "10px",
                            margin: "2px 0 12px",
                            cursor: "pointer",
                            fontSize: "14px",
                            lineHeight: 1.35,
                        } },
                        React.createElement("input", { type: "checkbox", checked: liveList, onChange: (e) => setLiveList(e.target.checked), style: { width: "18px", height: "18px", marginTop: "1px", flex: "0 0 auto" } }),
                        React.createElement("span", null,
                            "List on the public ",
                            React.createElement("strong", null, "Games"),
                            " page",
                            React.createElement("span", { style: { color: "#A9C5E8" } },
                                " ",
                                "\u2014 team names & score only, never player names. Shows while you\u2019re broadcasting; untick to remove it."))),
                    liveList && (React.createElement("a", { href: "/games.html", target: "_blank", rel: "noopener", style: { display: "inline-block", color: "#F5C518", fontSize: "13px", marginBottom: "10px", textDecoration: "none" } }, "View the public Games page \u2192")),
                    React.createElement("div", { style: { margin: "4px 0 12px" } },
                        React.createElement("label", { style: { display: "block", fontSize: "14px", marginBottom: "5px", color: "#fff" } },
                            "\uD83D\uDCFA Live video link ",
                            React.createElement("span", { style: { color: "#A9C5E8", fontWeight: 400 } }, "(optional)")),
                        liveVideo && React.createElement("button", { className: "dg ghost", style: { width: "100%", marginBottom: 6 }, onClick: () => setLiveVideo("") }, "\u00D7 Remove the stream (hides the video window)"),
                        React.createElement("input", { type: "url", value: liveVideo, placeholder: "Paste a YouTube, Facebook, Instagram, TikTok, or StreamYard link", onChange: (e) => setLiveVideo(e.target.value), style: {
                                width: "100%",
                                padding: "10px",
                                borderRadius: "8px",
                                border: "1px solid #2B5AA0",
                                background: "#0E1A3A",
                                color: "#fff",
                                fontSize: "13px",
                            } }),
                        React.createElement("div", { style: { fontSize: "12px", marginTop: "5px", lineHeight: 1.35, color: liveVideo ? (parseStreamUrl(liveVideo) ? "#3ad07a" : "#E8915A") : "#A9C5E8" } }, (() => {
                            const v = parseStreamUrl(liveVideo);
                            if (!liveVideo) return "Stream on YouTube, Facebook, Instagram, TikTok, or StreamYard, then paste the link \u2014 it shows on the spectator page.";
                            if (!v) return "Link not recognized \u2014 paste a YouTube, Facebook, Instagram, TikTok, or StreamYard link.";
                            const names = { youtube: "YouTube", facebook: "Facebook", streamyard: "StreamYard", instagram: "Instagram", tiktok: "TikTok" };
                            if (v.mode === "embed") return "\u2713 " + names[v.type] + " video will play on the spectator page." + (v.type === "facebook" ? " (The post must be Public.)" : "");
                            if (v.type === "instagram" || v.type === "tiktok") return "\u2713 " + names[v.type] + " \u2014 spectators get a \u201CWatch live\u201D button (" + names[v.type] + " live can\u2019t play inside the page).";
                            return "\u2713 Saved as a \u201CWatch on " + names[v.type] + "\u201D button. Tip: for an in-page player, paste the video\u2019s watch link (youtube.com/watch?v=\u2026 or youtu.be/\u2026).";
                        })())),
                    React.createElement("div", { className: "btnrow" },
                        React.createElement("button", { className: "dg hit", onClick: async () => {
                                try {
                                    await navigator.clipboard.writeText(liveLink());
                                    setLiveCopied(true);
                                    setTimeout(() => setLiveCopied(false), 1500);
                                }
                                catch (_a) { }
                            } }, liveCopied ? "Copied!" : "Copy link"),
                        typeof navigator !== "undefined" && navigator.share && (React.createElement("button", { className: "dg", onClick: () => navigator
                                .share({ title: "DugoutIQ — live game", url: liveLink() })
                                .catch(() => { }) }, "Share\u2026")),
                        liveOn ? (React.createElement("button", { className: "dg ghost", onClick: stopLive }, "Stop sharing")) : (React.createElement("button", { className: "dg", onClick: () => setLiveOn(true) }, "Resume sharing")),
                        React.createElement("button", { className: "dg ghost", onClick: () => setLiveOpen(false) }, "Done")),
                    React.createElement("p", { style: { fontSize: "12px", opacity: 0.7, marginTop: "10px" } }, "Live sharing needs an internet connection. Scoring still works offline \u2014 viewers just see updates when you have signal.")))),
            bookChoose && game && (React.createElement("div", { className: "modal-back", onClick: () => setBookChoose(false) },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "Scorebook page"),
                    React.createElement("p", null, "The classic paper card, filled in automatically. Which team?"),
                    React.createElement("div", { className: "btnrow" },
                        React.createElement("button", { className: "dg", onClick: () => shareScorebook("away") },
                            teams.away.name,
                            " (visitors)"),
                        React.createElement("button", { className: "dg", onClick: () => shareScorebook("home") },
                            teams.home.name,
                            " (home)"),
                        React.createElement("button", { className: "dg ghost", onClick: () => setBookChoose(false) }, "Cancel"))))),
            lineupCardSide === "choose" && (React.createElement("div", { className: "modal-back", onClick: () => setLineupCardSide(null) },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "Lineup card"),
                    React.createElement("p", null, "Which team's lineup? Renders a printable card with the batting order, numbers, and positions."),
                    React.createElement("div", { className: "btnrow" },
                        React.createElement("button", { className: "dg hit", onClick: () => shareLineupCard("away") }, teams.away.name || "Visitors"),
                        React.createElement("button", { className: "dg hit", onClick: () => shareLineupCard("home") }, teams.home.name || "Home"),
                        React.createElement("button", { className: "dg ghost", onClick: () => setLineupCardSide(null) }, "Cancel"))))),
            sitOpen && game && (() => {
                const sp = buildSituational(game, sitSide, sitBi);
                const lu = teams[sitSide].lineup || [];
                const heading = sitBi == null ? `${teams[sitSide].name} — team` : `${lu[sitBi] ? lu[sitBi].name : "Batter"}`;
                const section = (title, rows) => React.createElement("div", { style: { marginBottom: 14 } },
                    React.createElement("div", { className: "sit-sec" }, title),
                    React.createElement("div", { className: "sit-table" },
                        React.createElement("div", { className: "sit-row sit-head" },
                            React.createElement("span", null, "Split"),
                            React.createElement("span", null, "PA"),
                            React.createElement("span", null, "AB"),
                            React.createElement("span", null, "H"),
                            React.createElement("span", null, "BB"),
                            React.createElement("span", null, "K"),
                            React.createElement("span", null, "AVG"),
                            React.createElement("span", null, "OBP")),
                        rows.map((r) => React.createElement("div", { className: "sit-row", key: r.key },
                            React.createElement("span", { className: "sit-lbl" }, r.label),
                            React.createElement("span", null, r.line.pa),
                            React.createElement("span", null, r.line.ab),
                            React.createElement("span", null, r.line.h),
                            React.createElement("span", null, r.line.bb),
                            React.createElement("span", null, r.line.k),
                            React.createElement("span", null, fmt3(lineAvg(r.line))),
                            React.createElement("span", null, fmt3(lineObp(r.line)))))));
                return (React.createElement("div", { className: "modal-back", onClick: () => setSitOpen(false) },
                    React.createElement("div", { className: "modal set-modal", onClick: (e) => e.stopPropagation() },
                        React.createElement("h3", null, "Situational stats"),
                        React.createElement("div", { className: "btnrow", style: { gridTemplateColumns: "1fr 1fr", marginBottom: 8 } },
                            React.createElement("button", { className: `dg ${sitSide === "away" ? "" : "ghost"}`, onClick: () => { setSitSide("away"); setSitBi(null); } }, teams.away.name.slice(0, 14)),
                            React.createElement("button", { className: `dg ${sitSide === "home" ? "" : "ghost"}`, onClick: () => { setSitSide("home"); setSitBi(null); } }, teams.home.name.slice(0, 14))),
                        React.createElement("select", { className: "dg-sel", style: { marginBottom: 10 }, value: sitBi == null ? "" : String(sitBi), onChange: (e) => setSitBi(e.target.value === "" ? null : Number(e.target.value)), "aria-label": "Player or team" },
                            React.createElement("option", { value: "" }, "Whole team"),
                            lu.map((p, i) => React.createElement("option", { key: i, value: String(i) }, `${i + 1}. ${p.num ? "#" + p.num + " " : ""}${p.name}`))),
                        React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, marginTop: 0, color: "var(--powder)", fontSize: 13 } }, sitBi != null ? heading + " \u00B7 small youth samples get noisy fast" : "Team totals across the game"),
                        section("Game state", sp.gameState),
                        section("Count", sp.count),
                        React.createElement("button", { className: "dg ghost", style: { width: "100%" }, onClick: () => setSitOpen(false) }, "Done")))); })(),
            recapPreview && (React.createElement("div", { className: "modal-back", onClick: () => setRecapPreview(null) },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, recapPreview.title || "Score graphic"),
                    React.createElement("img", { src: recapPreview.dataUrl, alt: "Game recap graphic", className: "recap-img" }),
                    React.createElement("p", { className: "recap-hint" }, "On iPhone you can also long-press the image \u2192 Save Image"),
                    React.createElement("div", { className: "btnrow" },
                        recapPreview.canShare && (React.createElement("button", { className: "dg hit", onClick: shareRecapFile }, "Share\u2026")),
                        React.createElement("button", { className: "dg", onClick: downloadRecapFile }, "Save to Downloads"),
                        React.createElement("button", { className: "dg ghost", onClick: () => setRecapPreview(null) }, "Close"))))),
            confirmNew && (React.createElement("div", { className: "modal-back", onClick: () => setConfirmNew(false) },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "Start a new game?"),
                    React.createElement("p", null, "The current game \u2014 score, stats, pitch counts, and play-by-play \u2014 will be cleared. \"Fresh lineups\" also resets both rosters (your saved teams in \uD83D\uDCC2 My Teams are kept). This can't be undone."),
                    React.createElement("div", { className: "btnrow" },
                        React.createElement("button", { className: "dg hit", onClick: () => {
                                setHistory([]);
                                setLiveVideo(""); // last game's stream is over
                                setConfirmNew(false);
                                playBall(); window.scrollTo(0,0);
                            } }, inSetup?"Start with these lineups":"Rematch \u2014 same lineups (double-header)"),
                        React.createElement("button", { className: "dg outb", onClick: () => {
                                setTeams({
                                    away: { name: "VISITORS", lineup: freshLineup("Batter") },
                                    home: { name: "HOME", lineup: freshLineup("Batter") },
                                });
                                setPhase("setup"); setHomeMode(false);
                                setGame(null);
                                setHistory([]);
                                setLiveVideo("");
                                setConfirmNew(false);
                            } }, "New game \u2014 fresh lineups"),
                        React.createElement("button", { className: "dg ghost", onClick: () => setConfirmNew(false) }, "Keep current game"))))),
            errKind && (React.createElement("div", { className: "modal-back", onClick: () => setErrKind(null) },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, errKind.title),
                    React.createElement("p", null, "What kind of error?"),
                    React.createElement("div", { className: "btnrow" },
                        React.createElement("button", { className: "dg", onClick: () => { const f = errKind.onPick; setErrKind(null); f("f"); } }, "Fielding \u2014 misplayed the ball"),
                        React.createElement("button", { className: "dg", onClick: () => { const f = errKind.onPick; setErrKind(null); f("t"); } }, "Throwing \u2014 bad throw"),
                        React.createElement("button", { className: "dg ghost", onClick: () => { const f = errKind.onPick; setErrKind(null); f(""); } }, "Skip \u2014 just E"),
                        React.createElement("button", { className: "dg ghost", onClick: () => setErrKind(null) }, "Cancel"))))),
            schedOpen && (() => {
                const isSeason = schedMode === "season";
                const kindOf = (r) => r.kind || "tournament"; // anything older is a tournament
                const mine = schedule.filter((r) => kindOf(r) === schedMode);
                const inEvent = mine.filter((r) => !schedEvent.trim() || lc(r.event) === lc(schedEvent));
                const doneN = inEvent.filter((r) => r.played).length;
                // scored games drop out of the list so the next one to score is
                // at the top, rather than buried under everything already played
                const rows = inEvent
                    .filter((r) => showPlayed || !r.played)
                    .slice().sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
                const upd = (id, k, v) => saveSchedule(schedule.map((r) => (r.id === id ? Object.assign({}, r, { [k]: v }) : r)));
                return (React.createElement("div", { className: "modal-back", onClick: () => setSchedOpen(false) },
                    React.createElement("div", { className: "modal set-modal", onClick: (e) => e.stopPropagation() },
                        React.createElement("h3", null, isSeason ? "\u26BE Season schedule" : "\uD83C\uDFC6 Tournament schedule"),
                        React.createElement("p", { style: { textTransform: "none", letterSpacing: 0 } }, isSeason
                            ? "Your league games. They show on the games hub as upcoming, then turn live and final as you score them."
                            : "Fixtures show on the games hub as upcoming, then turn live and final as you score them."),
                        // The event name is what groups these games on the hub and
                        // what parents filter by, so it belongs to the schedule as a
                        // whole rather than being inherited silently per fixture.
                        // Pick which tournament you're working on — a real dropdown, so two
                        // schedules never share the screen.
                        (() => {
                            const evs = [];
                            mine.forEach((r) => { const e = (r.event || "").trim(); if (e && !evs.some((x) => lc(x) === lc(e))) evs.push(e); });
                            evs.sort((a, b) => a.localeCompare(b));
                            const known = evs.find((x) => lc(x) === lc(schedEvent));
                            return React.createElement(React.Fragment, null,
                                evs.length > 0 && React.createElement("div", { className: "limitrow", style: { marginBottom: 4 } },
                                    React.createElement("select", { className: "dg-sel", value: known || "__new", onChange: (e) => {
                                            const v = e.target.value;
                                            if (v === "__new") { setSchedEvent(""); setSchedRename(true); }
                                            else { setSchedEvent(v); setSchedRename(false); }
                                        }, "aria-label": "Which tournament" },
                                        evs.map((n) => React.createElement("option", { key: n, value: n }, n)),
                                        React.createElement("option", { value: "__new" }, isSeason ? "+ New season\u2026" : "+ New tournament\u2026")),
                                    React.createElement("span", { className: "limithint" }, evs.length === 1 ? "1 tournament" : `${evs.length} tournaments`)),
                                // naming box: shown for a new tournament, or when renaming
                                (!evs.length || !known || schedRename) && React.createElement("div", { className: "limitrow", style: { marginBottom: 4 } },
                                    React.createElement("input", { className: "dg-in", placeholder: isSeason ? "Season name (e.g. 2026 Season)" : "Tournament name", value: schedEvent, onChange: (e) => {
                                            const v = e.target.value;
                                            const was = schedEvent.trim();
                                            setSchedEvent(v);
                                            // rename only THIS tournament's fixtures
                                            if (was)
                                                saveSchedule(schedule.map((r) => (lc(r.event) === lc(was) ? Object.assign({}, r, { event: v.trim() }) : r)));
                                        }, "aria-label": "Tournament name" }),
                                    React.createElement("span", { className: "limithint" }, "groups these games on the hub")),
                                evs.length > 0 && known && !schedRename && React.createElement("button", { className: "dg ghost", style: { width: "100%", marginBottom: 6, fontSize: 12, padding: "6px 0" }, onClick: () => setSchedRename(true) }, isSeason ? "Rename this season" : "Rename this tournament"));
                        })(),
                        !schedEvent.trim() && rows.length > 0 && React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, color: "var(--red)", fontSize: 12, margin: "0 0 8px" } }, "Name the tournament \u2014 without it these games can\u2019t be filtered on the hub."),
                        React.createElement("div", { className: "limitrow", style: { marginBottom: 4 } },
                            React.createElement("input", { className: "dg-in", placeholder: "Display title (optional)", value: evTitle, onChange: (e) => saveEvBrand(null, e.target.value), "aria-label": "Event display title" }),
                            React.createElement("span", { className: "limithint" }, "shown on the hub")),
                        React.createElement("div", { className: "limitrow", style: { marginBottom: 8 } },
                            React.createElement("label", { className: "dg ghost", style: { cursor: "pointer", textAlign: "center", padding: "8px 0" } },
                                evLogo ? "Change event logo" : "+ Event logo",
                                React.createElement("input", { type: "file", accept: "image/*", style: { display: "none" }, onChange: onEventLogoPick })),
                            evLogo
                                ? React.createElement("span", { style: { display: "flex", alignItems: "center", gap: 8 } },
                                    React.createElement("img", { src: evLogo, alt: "", style: { width: 34, height: 34, objectFit: "contain", borderRadius: 8 } }),
                                    React.createElement("button", { className: "rm", onClick: () => saveEvBrand("", null), "aria-label": "Remove event logo" }, "\u00D7"))
                                : React.createElement("span", { className: "limithint" }, "optional")),
                        schedEvent.trim() && React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, color: "var(--powder)", fontSize: 11, margin: "0 0 8px", wordBreak: "break-all" } },
                            "Parent link: ", React.createElement("b", null, hubLink(schedEvent.trim()))),
                        rows.length === 0 && React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, color: "var(--powder)" } }, "No games yet \u2014 add the first below."),
                        rows.map((r) => React.createElement("div", { key: r.id, style: { border: "1px solid var(--line)", borderRadius: 12, padding: 10, marginBottom: 8, opacity: r.played ? .6 : 1 } },
                            React.createElement("div", { className: "limitrow", style: { gridTemplateColumns: "56px 1fr 40px 1fr" } },
                                React.createElement("input", { className: "dg-in", placeholder: "Gm #", value: r.gnum || "", onChange: (e) => upd(r.id, "gnum", e.target.value), "aria-label": "Game number" }),
                                React.createElement("input", { className: "dg-in", placeholder: "Visitor", value: r.away || "", onChange: (e) => upd(r.id, "away", e.target.value), "aria-label": "Visiting team" }),
                                // home/away is a coin flip at game time — swap them
                                // once it's decided, then republish
                                React.createElement("button", { className: "dg ghost", style: { padding: 0, fontSize: 14 }, onClick: () => saveSchedule(schedule.map((x) => (x.id === r.id ? Object.assign({}, x, { away: x.home || "", home: x.away || "" }) : x))), title: "Swap home / away", "aria-label": "Swap home and away" }, "\u21C5"),
                                React.createElement("input", { className: "dg-in", placeholder: "Home", value: r.home || "", onChange: (e) => upd(r.id, "home", e.target.value), "aria-label": "Home team" })),
                            React.createElement("div", { className: "limitrow" },
                                React.createElement("input", { className: "dg-in", type: "date", value: r.date || "", onChange: (e) => upd(r.id, "date", e.target.value), "aria-label": "Date" }),
                                React.createElement("input", { className: "dg-in", type: "time", value: r.time || "", onChange: (e) => upd(r.id, "time", e.target.value), "aria-label": "Time" })),
                            React.createElement("div", { className: "limitrow" },
                                React.createElement("input", { className: "dg-in", placeholder: "Field", value: r.field || "", onChange: (e) => upd(r.id, "field", e.target.value), "aria-label": "Field" }),
                                r.played && React.createElement("button", { className: "dg ghost", style: { padding: "2px 6px", fontSize: 11 }, onClick: () => saveSchedule(schedule.map((x) => (x.id === r.id ? Object.assign({}, x, { played: false }) : x))), title: "Put this game back in the list to score again" }, "scored \u21BA"),
                                React.createElement("span", { className: "limithint", title: "Crest found for both teams?" },
                                    (teamCrest(r.away).logo ? "\u25CF" : "\u25CB"), " ",
                                    (teamCrest(r.home).logo ? "\u25CF" : "\u25CB")),
                                !isSeason && React.createElement("select", { className: "dg-sel", value: r.stage || "", onChange: (e) => upd(r.id, "stage", e.target.value), "aria-label": "Stage" },
                                    React.createElement("option", { value: "" }, "Round robin"),
                                    React.createElement("option", { value: "Tiebreaker" }, "Tiebreaker"),
                                    React.createElement("option", { value: "Quarter-final" }, "Quarter"),
                                    React.createElement("option", { value: "Semi-final" }, "Semi"),
                                    React.createElement("option", { value: "Bronze" }, "Bronze"),
                                    React.createElement("option", { value: "Championship" }, "Final"))),
                            React.createElement("div", { className: "btnrow", style: { gridTemplateColumns: "1fr 1fr 44px", marginTop: 6 } },
                                React.createElement("button", { className: "dg hit", disabled: !!game && !game.over, onClick: () => scoreFixture(r), title: game && !game.over ? "Finish the current game first" : "" }, "Score this"),
                                React.createElement("button", { className: "dg ghost", onClick: () => publishFixture(r, false) }, "Publish"),
                                React.createElement("button", { className: "rm", onClick: () => { publishFixture(r, true); saveSchedule(schedule.filter((x) => x.id !== r.id)); }, "aria-label": "Remove fixture" }, "\u00D7")))),
                        (() => {
                            const teams2 = [];
                            rows.forEach((r) => ["away", "home"].forEach((k) => {
                                const n = (r[k] || "").trim();
                                if (n && !teams2.some((t) => lc(t) === lc(n)))
                                    teams2.push(n);
                            }));
                            if (!teams2.length)
                                return null;
                            if (isSeason)
                                return null; // pools are a tournament thing
                            return React.createElement("div", { style: { marginTop: 12 } },
                                React.createElement("div", { className: "sit-sec" }, "Pools"),
                                React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, color: "var(--powder)", fontSize: 11, margin: "0 0 6px" } }, "Optional \u2014 leave blank for a single table. Republish after changing."),
                                teams2.map((t) => React.createElement("div", { className: "limitrow", key: t, style: { gridTemplateColumns: "1fr 64px" } },
                                    React.createElement("span", { style: { fontSize: 14, alignSelf: "center", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, t),
                                    React.createElement("input", { className: "dg-in", placeholder: "A", maxLength: 2, value: poolOf(t), onChange: (e) => setPoolFor(t, e.target.value), "aria-label": `Pool for ${t}` }))));
                        })(),
                        doneN > 0 && React.createElement("button", { className: "dg ghost", style: { width: "100%", marginTop: 6, fontSize: 12, padding: "7px 0" }, onClick: () => setShowPlayed(!showPlayed) },
                            showPlayed ? `Hide the ${doneN} scored game${doneN === 1 ? "" : "s"}` : `Show ${doneN} scored game${doneN === 1 ? "" : "s"}`),
                        React.createElement("button", { className: "dg ghost", style: { width: "100%", marginTop: 4 }, onClick: () => saveSchedule(schedule.concat([{
                                id: Date.now() + Math.floor(Math.random() * 999),
                                code: "S" + Math.random().toString(36).slice(2, 7).toUpperCase(),
                                away: "", home: "", date: gameDate, time: "", field: "",
                                event: schedEvent.trim() || (eventName || "").trim(), played: false, kind: schedMode,
                            }])) }, "+ Add a game"),
                        React.createElement("button", { className: `dg ${isSeason ? "hit" : "ghost"}`, style: { width: "100%", marginTop: 6 }, onClick: () => setBulkAdd({
                                opp: "", us: (teams.home.name || "").trim(), day: "2", time: "18:30",
                                field: "", start: gameDate, count: "10", every: "1", homeFirst: true,
                            }) }, "\u2795 Add a run of games (weekly)"),
                        React.createElement("div", { className: "btnrow", style: { gridTemplateColumns: "1fr 1fr", marginTop: 10 } },
                            React.createElement("button", { className: "dg hit", onClick: publishAllFixtures }, "Publish everything to hub"),
                            React.createElement("button", { className: "dg ghost", onClick: loadScheduleFromHub }, "Load from hub")),
                        React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, color: "var(--powder)", fontSize: 11, margin: "8px 0 0" } }, "\u201CLoad from hub\u201D pulls a schedule published from another device, so you can build it on one and score on another."),
                        React.createElement("button", { className: "dg ghost", style: { width: "100%", marginTop: 8 }, onClick: () => setSchedOpen(false) }, "Close")))); })(),
            resultForm && (() => {
                const f = resultForm;
                const set = (k, v) => setResultForm(Object.assign({}, f, { [k]: v }));
                const setP = (i, k, v) => { const ps = f.pitchers.slice(); ps[i] = Object.assign({}, ps[i], { [k]: v }); set("pitchers", ps); };
                const teamOf = (side) => ((side === "away" ? f.awayName : f.homeName) || "").trim() || (side === "away" ? "Visitors" : "Home");
                return (React.createElement("div", { className: "modal-back", onClick: () => setResultForm(null) },
                    React.createElement("div", { className: "modal set-modal", onClick: (e) => e.stopPropagation() },
                        React.createElement("h3", null, f.id ? "Edit result" : "Add a result"),
                        React.createElement("p", { style: { textTransform: "none", letterSpacing: 0 } }, "For a game on another field. Counts in standings; no box score is created."),
                        React.createElement("div", { className: "limitrow" },
                            React.createElement("input", { className: "dg-in", placeholder: "Visiting team", value: f.awayName, onChange: (e) => set("awayName", e.target.value), "aria-label": "Visiting team" }),
                            React.createElement("input", { className: "dg-in", type: "number", inputMode: "numeric", placeholder: "R", value: f.awayRuns, onChange: (e) => set("awayRuns", e.target.value), "aria-label": "Visiting runs" })),
                        React.createElement("div", { className: "limitrow" },
                            React.createElement("input", { className: "dg-in", placeholder: "Home team", value: f.homeName, onChange: (e) => set("homeName", e.target.value), "aria-label": "Home team" }),
                            React.createElement("input", { className: "dg-in", type: "number", inputMode: "numeric", placeholder: "R", value: f.homeRuns, onChange: (e) => set("homeRuns", e.target.value), "aria-label": "Home runs" })),
                        React.createElement("div", { className: "limitrow" },
                            React.createElement("input", { className: "dg-in", type: "date", value: f.date, onChange: (e) => set("date", e.target.value), "aria-label": "Date" }),
                            React.createElement("input", { className: "dg-in", type: "time", value: f.time, onChange: (e) => set("time", e.target.value), "aria-label": "Time" })),
                        React.createElement("div", { className: "limitrow" },
                            React.createElement("input", { className: "dg-in", placeholder: "Field", value: f.field, onChange: (e) => set("field", e.target.value), "aria-label": "Field" }),
                            React.createElement("input", { className: "dg-in", placeholder: "Event", value: f.eventName, onChange: (e) => set("eventName", e.target.value), "aria-label": "Event" })),
                        React.createElement("div", { className: "limitrow" },
                            React.createElement("input", { className: "dg-in", type: "number", inputMode: "numeric", placeholder: "Innings", value: f.inn || "", onChange: (e) => set("inn", e.target.value), "aria-label": "Innings played" }),
                            React.createElement("span", { className: "limithint" }, "innings played \u00b7 shown on the hub card")),
                        React.createElement("div", { className: "limitrow" },
                            React.createElement("input", { className: "dg-in", placeholder: "Gm #", value: f.gnum || "", onChange: (e) => set("gnum", e.target.value), "aria-label": "Game number" }),
                            React.createElement("select", { className: "dg-sel", value: f.stage || "", onChange: (e) => set("stage", e.target.value), "aria-label": "Stage" },
                                React.createElement("option", { value: "" }, "Round robin"),
                                React.createElement("option", { value: "Tiebreaker" }, "Tiebreaker"),
                                React.createElement("option", { value: "Quarter-final" }, "Quarter"),
                                React.createElement("option", { value: "Semi-final" }, "Semi"),
                                React.createElement("option", { value: "Bronze" }, "Bronze"),
                                React.createElement("option", { value: "Championship" }, "Final"))),
                        React.createElement("label", { className: "togglerow", style: { marginTop: 4 } },
                            React.createElement("input", { type: "checkbox", checked: !!f.share, onChange: (e) => set("share", e.target.checked), "aria-label": "Show on the public games hub" }),
                            React.createElement("span", null, "Show on the games hub (score only)")),
                        React.createElement("div", { className: "sit-sec", style: { marginTop: 12 } }, "Pitchers used \u00b7 from the field board"),
                        React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, color: "var(--powder)", fontSize: 11, margin: "0 0 6px" } }, "Keeps the tournament arms board complete. Leave blank to skip."),
                        f.pitchers.map((p, i) => React.createElement("div", { className: "limitrow", key: i, style: { gridTemplateColumns: "78px 1fr 62px" } },
                            React.createElement("select", { className: "dg-sel", value: p.side, onChange: (e) => setP(i, "side", e.target.value), "aria-label": "Team" },
                                React.createElement("option", { value: "away" }, teamOf("away").slice(0, 10)),
                                React.createElement("option", { value: "home" }, teamOf("home").slice(0, 10))),
                            React.createElement("input", { className: "dg-in", placeholder: "Pitcher", value: p.name, onChange: (e) => setP(i, "name", e.target.value), "aria-label": "Pitcher name" }),
                            React.createElement("input", { className: "dg-in", type: "number", inputMode: "numeric", placeholder: "P", value: p.pitches, onChange: (e) => setP(i, "pitches", e.target.value), "aria-label": "Pitches" }))),
                        React.createElement("button", { className: "dg ghost", style: { width: "100%", marginTop: 4 }, onClick: () => set("pitchers", f.pitchers.concat([{ side: "away", name: "", pitches: "" }])) }, "+ Another pitcher"),
                        React.createElement("div", { className: "btnrow", style: { gridTemplateColumns: "1fr 1fr", marginTop: 12 } },
                            React.createElement("button", { className: "dg hit", onClick: () => saveManualResult(f) }, f.id ? "Save changes" : "Save result"),
                            React.createElement("button", { className: "dg ghost", onClick: () => setResultForm(null) }, "Cancel"))))); })(),
            tourneyOpen && game && (() => {
                const ev = (eventName || "").trim();
                const dv = (game.division || division) || "";
                const rows = tourneyPitchers(ev, dv);
                return (React.createElement("div", { className: "modal-back", onClick: () => setTourneyOpen(false) },
                    React.createElement("div", { className: "modal set-modal", onClick: (e) => e.stopPropagation() },
                        React.createElement("h3", null, "Tournament arms"),
                        React.createElement("p", { style: { textTransform: "none", letterSpacing: 0 } }, ev, dv ? ` \u00b7 ${dv}` : " \u00b7 no division set"),
                        rows.length === 0
                            ? React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, color: "var(--powder)" } }, "No pitchers recorded in this event yet.")
                            : React.createElement("div", { className: "sit-table" },
                                React.createElement("div", { className: "sit-row sit-head", style: { gridTemplateColumns: "1.5fr .6fr .6fr .7fr 1fr" } },
                                    React.createElement("span", null, "Pitcher"),
                                    React.createElement("span", null, "Total"),
                                    React.createElement("span", null, "Today"),
                                    React.createElement("span", null, "Left"),
                                    React.createElement("span", null, "Next")),
                                rows.map((r, i) => React.createElement("div", { className: "sit-row", key: i, style: { gridTemplateColumns: "1.5fr .6fr .6fr .7fr 1fr" } },
                                    React.createElement("span", { className: "sit-lbl" }, r.name),
                                    React.createElement("span", null, r.total),
                                    React.createElement("span", null, r.todayCount),
                                    React.createElement("span", { style: r.st.roomToday === 0 ? { color: "var(--red)", fontWeight: 700 } : { color: "var(--amberw)" } }, r.st.roomToday === 0 ? "\u2014" : r.st.roomToday),
                                    React.createElement("span", { style: r.nextDay === "today" ? { color: "var(--amberw)" } : { color: "var(--powder)" } }, r.nextDay === "today" ? "available" : r.nextDay)))),
                        rows.filter((r) => r.st.notes.length).map((r, i) => React.createElement("p", { key: i, style: { textTransform: "none", letterSpacing: 0, color: "var(--red)", fontSize: 12, margin: "6px 0 0" } }, `${r.name}: ${r.st.notes.join(" \u00b7 ")}`)),
                        React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, color: "var(--powder)", fontSize: 11, margin: "8px 0 0" } },
                            "Both teams \u00b7 every game tagged to this event. ",
                            React.createElement("b", null, "\u201CTotal\u201D is a running tally, not a budget"),
                            THREE_DAY_MAX[dv]
                                ? ` \u2014 the limits that bind are daily (${PITCH_DIVISIONS[dv] ? PITCH_DIVISIONS[dv][4] : "\u2014"}), 2-day and the ${THREE_DAY_MAX[dv]} three-day cap.`
                                : " \u2014 this rule set has no cumulative cap; only the daily max and rest days apply, so an arm resets fully once rested."),
                        React.createElement("button", { className: "dg ghost", style: { width: "100%", marginTop: 10 }, onClick: () => setTourneyOpen(false) }, "Close")))); })(),
            popMenu && game && (React.createElement("div", { className: "modal-back", onClick: () => setPopMenu(false) },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "Pop up"),
                    React.createElement("p", null, "Fair or foul territory?"),
                    React.createElement("div", { className: "btnrow" },
                        React.createElement("button", { className: "dg outb", onClick: () => { setPopMenu(false); openFieldPick("popup", false); } }, "Fair territory"),
                        React.createElement("button", { className: "dg outb", onClick: () => { setPopMenu(false); openFieldOne("Foul pop", "Tap the fielder who caught it.", (pos) => playOut("popup", false, `P${pos} foul`)); } }, "Foul territory"),
                        React.createElement("button", { className: "dg ghost", onClick: () => setPopMenu(false) }, "Cancel"))))),
            hrMenu && game && (React.createElement("div", { className: "modal-back", onClick: () => setHrMenu(false) },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "Home run"),
                    React.createElement("p", null, "Did it leave the yard?"),
                    React.createElement("div", { className: "btnrow" },
                        React.createElement("button", { className: "dg hit", onClick: () => { setHrMenu(false); openFieldOne("Home run — over the fence", "Tap the field it went over.", (loc) => playHit(4, "HOME RUN", loc, true)); } }, "Over the fence"),
                        React.createElement("button", { className: "dg hit", onClick: () => { setHrMenu(false); openFieldOne("Home run — inside the park", "Tap where the ball was hit.", (loc) => playHit(4, "HOME RUN", loc)); } }, "Inside the park"),
                        React.createElement("button", { className: "dg ghost", onClick: () => setHrMenu(false) }, "Cancel"))))),
            baseMenu && game && (React.createElement("div", { className: "modal-back", onClick: closeBaseMenuBackdrop },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation(), style: { position: "relative" } },
                    !menuArmed && (React.createElement("div", { style: { position: "absolute", inset: 0, zIndex: 5, background: "transparent" }, onClick: (e) => { e.stopPropagation(); e.preventDefault(); }, onPointerDown: (e) => { e.stopPropagation(); e.preventDefault(); }, "aria-hidden": "true" })),
                    React.createElement("h3", null,
                        runnerLabel(baseMenu),
                        " on ",
                        baseLabel(baseMenu)),
                    React.createElement("p", null, baseMode === "adv" ? "How did he advance?" : baseMode === "out" ? "How was he out?" : "What happened?"),
                    // Two steps: safe-or-out first, then the specific call. Keeps the
                    // list short enough to hit reliably on a tablet at the field.
                    baseMode == null && React.createElement("div", { className: "btnrow" },
                        React.createElement("button", { className: "dg hit", onClick: () => setBaseMode("adv") }, "\u2713 Safe / advanced"),
                        React.createElement("button", { className: "dg outb", onClick: () => setBaseMode("out") }, "\u2715 Out"),
                        React.createElement("button", { className: "dg ghost", onClick: () => setCrMenu(baseMenu) }, game.bases[baseMenu] && game.bases[baseMenu].cr ? "Change / remove courtesy runner" : "Courtesy runner"),
                        React.createElement("button", { className: "dg ghost", onClick: () => runnerClear(baseMenu) }, "Remove runner"),
                        React.createElement("button", { className: "dg ghost", onClick: closeBaseMenu }, "Cancel")),
                    baseMode === "adv" && React.createElement("div", { className: "btnrow" },
                        baseMenu === "first" && React.createElement("button", { className: "dg", onClick: () => { const b = baseMenu; closeBaseMenu(); moveRunner(b, "second"); } }, "Advance to 2nd"),
                        (baseMenu === "first" || baseMenu === "second") && React.createElement("button", { className: "dg", onClick: () => { const b = baseMenu; closeBaseMenu(); moveRunner(b, "third"); } }, "Advance to 3rd"),
                        React.createElement("button", { className: "dg hit", onClick: () => { const b = baseMenu; closeBaseMenu(); moveRunner(b, "home"); } }, game.openHit != null ? "Advance home \u2014 scores (RBI)" : "Advance home \u2014 scores"),
                        game.openHit != null && (React.createElement("button", { className: "dg hit", onClick: () => runnerScoresOnPlay(baseMenu) },
                            "Scores on the play (RBI ",
                            game.lineup[battingSide][game.openHit.b].name,
                            ")")),
                        React.createElement("button", { className: "dg", onClick: () => stealBase(baseMenu) }, baseMenu === "third" ? "Steals home" : `Steals ${baseMenu === "first" ? "2nd" : "3rd"}`),
                        React.createElement("button", { className: "dg", onClick: () => runnerAdvanceOn(baseMenu, "wp") }, baseMenu === "third" ? "Scores on wild pitch" : `Takes ${baseMenu === "first" ? "2nd" : "3rd"} on wild pitch`),
                        React.createElement("button", { className: "dg", onClick: () => runnerAdvanceOn(baseMenu, "pb") }, baseMenu === "third" ? "Scores on passed ball" : `Takes ${baseMenu === "first" ? "2nd" : "3rd"} on passed ball`),
                        React.createElement("button", { className: "dg", onClick: () => { const b = baseMenu; closeBaseMenu(); askError("Error", (ek) => openFieldOne(ek === "t" ? "Throwing error" : ek === "f" ? "Fielding error" : "Error", "Tap the fielder charged with it.", (pos) => advanceOnError(b, pos, ek))); } }, baseMenu === "third" ? "Scores on error (E)" : `Takes ${baseMenu === "first" ? "2nd" : "3rd"} on error (E)`),
                        React.createElement("button", { className: "dg", onClick: () => obstruction(baseMenu) }, baseMenu === "third" ? "Obstruction \u2014 awarded home" : `Obstruction \u2014 awarded ${baseMenu === "first" ? "2nd" : "3rd"}`),
                        React.createElement("button", { className: "dg", onClick: () => stealBase(baseMenu, true) }, "Defensive indifference"),
                        React.createElement("button", { className: "dg", onClick: () => runnerScores(baseMenu) }, "Scores \u2014 no RBI"),
                        React.createElement("button", { className: "dg ghost", onClick: () => setBaseMode(null) }, "\u2190 Back")),
                    baseMode === "out" && React.createElement("div", { className: "btnrow" },
                        React.createElement("button", { className: "dg outb", onClick: () => { const b = baseMenu; closeBaseMenu(); openFieldSeq("Caught stealing", "Tap the throw in order (e.g. 2-6) \u2014 or Skip.", (note) => caughtStealing(b, note)); } }, baseMenu === "third" ? "Caught stealing home" : `Caught stealing ${baseMenu === "first" ? "2nd" : "3rd"}`),
                        React.createElement("button", { className: "dg outb", onClick: () => { const b = baseMenu; closeBaseMenu(); openFieldSeq("Picked off", "Tap the throw in order (e.g. 1-3) \u2014 or Skip.", (note) => pickedOff(b, note)); } }, `Picked off ${baseLabel(baseMenu)}`),
                        baseMenu === "first" && React.createElement("button", { className: "dg outb", onClick: () => { const b = baseMenu; closeBaseMenu(); openFieldSeq("Thrown out at 2nd", "Tap the throw in order (e.g. 8-4) \u2014 or Skip.", (note) => runnerOut(b, `thrown out at 2nd${note ? ` (${note})` : ""}`)); } }, "Thrown out at 2nd"),
                        (baseMenu === "first" || baseMenu === "second") && React.createElement("button", { className: "dg outb", onClick: () => { const b = baseMenu; closeBaseMenu(); openFieldSeq("Thrown out at 3rd", "Tap the throw in order (e.g. 7-5) \u2014 or Skip.", (note) => runnerOut(b, `thrown out at 3rd${note ? ` (${note})` : ""}`)); } }, "Thrown out at 3rd"),
                        React.createElement("button", { className: "dg outb", onClick: () => { const b = baseMenu; closeBaseMenu(); openFieldSeq("Thrown out at home", "Tap the throw in order (e.g. 9-2) \u2014 or Skip.", (note) => runnerOut(b, `thrown out at home${note ? ` (${note})` : ""}`)); } }, "Thrown out at home"),
                        React.createElement("button", { className: "dg outb", onClick: () => runnerOut(baseMenu, `doubled off ${baseLabel(baseMenu)}`) }, "Doubled off"),
                        React.createElement("button", { className: "dg outb", onClick: () => runnerOut(baseMenu, "out on appeal \u2014 did not tag up") }, "Did not tag up"),
                        React.createElement("button", { className: "dg outb", onClick: () => runnerOut(baseMenu, "out on appeal \u2014 missed a base") }, "Out on appeal (missed base)"),
                        React.createElement("button", { className: "dg outb", onClick: () => runnerOut(baseMenu, "out \u2014 interference") }, "Interference"),
                        React.createElement("button", { className: "dg outb", onClick: () => runnerOut(baseMenu) }, "Out on the bases"),
                        React.createElement("button", { className: "dg ghost", onClick: () => setBaseMode(null) }, "\u2190 Back"))))),
            crMenu && game && (React.createElement("div", { className: "modal-back", onClick: () => setCrMenu(null) },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "Courtesy runner"),
                    React.createElement("p", null,
                        "Runs for ",
                        (game.bases[crMenu] && game.bases[crMenu].b != null && game.lineup[battingSide][game.bases[crMenu].b].name) || "the runner",
                        " at ",
                        baseLabel(crMenu),
                        ". Stats stay with the player he runs for."),
                    React.createElement("div", { className: "btnrow" },
                        crCandidates().map((c) => (React.createElement("button", { key: c.i, className: `dg ${c.last ? "hit" : "ghost"}`, onClick: () => setCourtesyRunner(crMenu, c) },
                            c.num ? `#${c.num} ${c.name}` : c.name,
                            c.last ? " \u2014 last out" : ""))),
                        game.bases[crMenu] && game.bases[crMenu].cr && (React.createElement("button", { className: "dg outb", onClick: () => setCourtesyRunner(crMenu, null) }, "Remove courtesy runner")),
                        React.createElement("button", { className: "dg ghost", onClick: () => setCrMenu(null) }, "Cancel"))))),
            fieldPick && game && (React.createElement("div", { className: "modal-back", onClick: cancelFieldPick },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, fieldPick.title || ({ groundout: "Groundout", flyout: "Fly out", popup: "Pop out", lineout: "Line out" })[fieldPick.label] || "Out"),
                    React.createElement("p", null, fieldPick.instr || (isAirOut(fieldPick.label)
                        ? "Tap the fielder who made the catch."
                        : "Tap the fielders in order (e.g. SS then 1B = 6-3).")),
                    !isAirOut(fieldPick.label) && !fieldPick.single && (React.createElement("div", { style: { textAlign: "center", fontFamily: "'Saira Condensed', sans-serif", fontSize: "26px", fontWeight: 700, color: "#F5C518", letterSpacing: ".05em", margin: "4px 0 10px", minHeight: "30px" } }, fieldNote(fieldPick.label, fieldSeq) || "\u2014")),
                    React.createElement("div", { style: { display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "8px", marginBottom: "12px" } }, FPOS.map((p) => React.createElement("button", { key: p.n, className: "dg outb", onClick: () => pickField(p.n) },
                        p.l,
                        React.createElement("span", { style: { opacity: .55, fontSize: "11px", marginLeft: "5px" } }, p.n)))),
                    React.createElement("div", { className: "btnrow" },
                        !isAirOut(fieldPick.label) && !fieldPick.single && (React.createElement("button", { className: "dg ghost", onClick: () => setFieldSeq((s) => s.slice(0, -1)), disabled: !fieldSeq.length }, "Undo")),
                        React.createElement("button", { className: "dg ghost", onClick: skipFieldOut }, "Skip (no detail)"),
                        !isAirOut(fieldPick.label) && !fieldPick.single && (React.createElement("button", { className: "dg", onClick: recordFieldOut, disabled: !fieldSeq.length }, "Record")))))),
            fcMenu && game && (React.createElement("div", { className: "modal-back", onClick: () => setFcMenu(false) },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "Fielder's choice"),
                    React.createElement("p", null, "Who was out on the play?"),
                    React.createElement("div", { className: "btnrow" },
                        ["third", "second", "first"].map((b) => game.bases[b] && (() => {
                            // the base the out is recorded at, when it's a true force
                            const isForced = b === "first"
                                ? true
                                : b === "second"
                                    ? !!game.bases.first
                                    : !!game.bases.first && !!game.bases.second;
                            const at = b === "first" ? "2nd" : b === "second" ? "3rd" : "home";
                            return React.createElement("button", { key: b, className: "dg outb", onClick: () => { setFcMenu(false); openFieldSeq("Fielder's choice", "Tap fielders in order (e.g. 6-4).", (note) => playFC(b, note)); } },
                                "Runner from ",
                                baseLabel(b),
                                isForced ? ` out at ${at}` : " out",
                                " \u2014 batter reaches");
                        })()),
                        React.createElement("button", { className: "dg outb", onClick: () => { setFcMenu(false); openFieldSeq("Out at 1st", "Tap fielders in order (e.g. 5-3).", (note) => playFCBatterOut(note)); } }, "Batter out at 1st \u2014 runners advance"),
                        React.createElement("button", { className: "dg", onClick: () => { setFcMenu(false); openFieldSeq("Fielder's choice \u2014 all safe", "Tap fielders in order (e.g. 6-4).", (note) => playFCAllSafe(note)); } }, "Everyone safe \u2014 no out"),
                        // 6.01(a)(6): the runner is out, the batter is charged an
                        // at-bat with no hit — a fielder's-choice-shaped play, but
                        // he wasn't forced, so it can't say "forced out".
                        ["third", "second", "first"].map((b) => game.bases[b] && React.createElement("button", { key: `int${b}`, className: "dg outb", onClick: () => { setFcMenu(false); openFieldOne("Runner interference", "Tap the fielder who was interfered with.", (pos) => playFC(b, `to ${posLabel(pos)}`, true)); } },
                            "Interference by runner from ",
                            baseLabel(b))),
                        React.createElement("button", { className: "dg ghost", onClick: () => setFcMenu(false) }, "Cancel"))))),
            sacMenu && game && (React.createElement("div", { className: "modal-back", onClick: () => setSacMenu(false) },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "Sacrifice"),
                    React.createElement("p", null, "Batter is out with no at-bat charged \u2014 unless an error lets the batter reach."),
                    React.createElement("div", { className: "btnrow" },
                        React.createElement("button", { className: "dg hit", onClick: () => { setSacMenu(false); openFieldOne("Infield hit \u2014 runners hold", "Tap the infielder the ball went to.", (pos) => playHit(1, "infield single", pos, false, true)); } }, "Infield hit \u00b7 hold"),
                        React.createElement("button", { className: "dg hit", onClick: () => { setSacMenu(false); openFieldOne("Infield hit \u2014 runners advance", "Tap the infielder the ball went to.", (pos) => playHit(1, "infield single", pos, false, false)); } }, "Infield hit \u00b7 advance"),
                        React.createElement("button", { className: "dg hit", onClick: () => { setSacMenu(false); openFieldOne("Bunt single \u2014 runners hold", "Tap the fielder who played it.", (pos) => playHit(1, "bunt single", pos, false, true)); } }, "Bunt single \u00b7 hold"),
                        React.createElement("button", { className: "dg hit", onClick: () => { setSacMenu(false); openFieldOne("Bunt single \u2014 runners advance", "Tap the fielder who played it.", (pos) => playHit(1, "bunt single", pos, false, false)); } }, "Bunt single \u00b7 advance"),
                        React.createElement("button", { className: "dg outb", onClick: () => { setSacMenu(false); openFieldOne("Sacrifice fly", "Tap the fielder who caught it.", (pos) => playSac("fly", "F" + pos)); }, disabled: !game.bases.third }, "Sac fly \u2014 runner on 3rd scores (RBI)"),
                        React.createElement("button", { className: "dg outb", onClick: () => { setSacMenu(false); openFieldSeq("Sacrifice bunt", "Tap the throw in order (e.g. 1-3) \u2014 or Skip.", (note) => playSac("bunt", note)); } }, "Sac bunt \u2014 runners advance"),
                        React.createElement("button", { className: "dg", onClick: () => { setSacMenu(false); openFieldOne("Sacrifice + error", "Tap the fielder who made the error.", (pos) => playSacError("bunt", pos)); } }, "Error on the play \u2014 batter safe, runners take extra base"),
                        React.createElement("button", { className: "dg ghost", onClick: () => setSacMenu(false) }, "Cancel"))))),
            decisionsOpen && game && (React.createElement("div", { className: "modal-back", onClick: () => setDecisionsOpen(false) },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "Pitching decisions"),
                    (() => {
                        const aw = totals("away");
                        const hm = totals("home");
                        if (aw === hm)
                            return React.createElement("p", null, "Game is tied \u2014 no decision is recorded.");
                        const winSide = aw > hm ? "away" : "home";
                        const loseSide = winSide === "away" ? "home" : "away";
                        const roles = [
                            ["w", "Win", winSide],
                            ["l", "Loss", loseSide],
                            ["s", "Save (optional)", winSide],
                        ];
                        return roles.map(([role, label, side]) => (React.createElement("div", { key: role, className: "dec-block" },
                            React.createElement("div", { className: "dec-label" },
                                label,
                                " \u2014 ",
                                teams[side].name),
                            React.createElement("div", { className: "dec-row" }, game.pitchers[side].map((pp, i) => {
                                const d = game.decisions || {};
                                const sel = d[role] && d[role].side === side && d[role].idx === i;
                                const blockedSave = role === "s" &&
                                    d.w &&
                                    d.w.side === side &&
                                    d.w.idx === i;
                                return (React.createElement("button", { key: i, disabled: blockedSave, className: `dg ${sel ? "" : "ghost"}`, onClick: () => setDecision(role, side, i) }, pp.name));
                            })))));
                    })(),
                    React.createElement("p", { className: "dec-note" }, "Auto-filled from the final line. Tap to change; tap again to clear."),
                    React.createElement("div", { className: "btnrow", style: { marginTop: 8 } },
                        React.createElement("button", { className: "dg ghost", onClick: () => setDecisionsOpen(false) }, "Done"))))),
            batterMenu && game && game.lineup && (React.createElement("div", { className: "modal-back", onClick: () => setBatterMenu(false) },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "At the plate"),
                    React.createElement("p", null,
                        currentBatterName(),
                        " \u2014 spot ",
                        game.batter[battingSide] + 1,
                        " in the order"),
                    React.createElement("div", { className: "sub-form" },
                        React.createElement("input", { className: "dg-in", placeholder: "Batter name", value: batName, onChange: (e) => setBatName(e.target.value) }),
                        React.createElement("input", { className: "dg-in", placeholder: "#", inputMode: "numeric", style: { maxWidth: 64 }, value: batNum, onChange: (e) => setBatNum(e.target.value) }),
                        React.createElement("input", { className: "dg-in", placeholder: "Pos", style: { maxWidth: 84 }, value: batPos, onChange: (e) => setBatPos(e.target.value) })),
                    React.createElement("div", { className: "btnrow", style: { gridTemplateColumns: "1fr 1fr", marginTop: 6 } },
                        React.createElement("button", { className: "dg", disabled: !batName.trim(), onClick: () => {
                                editLineup(battingSide, game.batter[battingSide], batName, batPos, batNum);
                                setBatterMenu(false);
                            } }, "Save name"),
                        React.createElement("button", { className: "dg hit", disabled: !batName.trim(), onClick: () => {
                                substitute(battingSide, game.batter[battingSide], batName, batPos, batNum);
                                setBatterMenu(false);
                            } }, "Pinch hitter")),
                    React.createElement("p", { className: "sub-hint" },
                        React.createElement("b", null, "Save name"),
                        " fixes a typo \u2014 stats untouched.",
                        " ",
                        React.createElement("b", null, "Pinch hitter"),
                        " subs in a new batter; the original keeps their stats."),
                    React.createElement("div", { className: "btnrow", style: { marginTop: 10 } },
                        React.createElement("button", { className: "dg ghost", onClick: () => setBatterMenu(false) }, "Close"))))),
            subMenu && game && game.lineup && (React.createElement("div", { className: "modal-back", onClick: () => {
                    commitLineupNames();
                    setSubMenu(false);
                    setSubSlot(null);
                } },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "Lineup & subs"),
                    React.createElement("div", { className: "btnrow", style: { gridTemplateColumns: "1fr 1fr", marginBottom: 10 } }, ["away", "home"].map((sd) => (React.createElement("button", { key: sd, className: `dg ${subSide === sd ? "" : "ghost"}`, onClick: () => {
                            setSubSide(sd);
                            setSubSlot(null);
                        } }, teams[sd].name.slice(0, 12))))),
                    React.createElement("div", { className: "team-ident" },
                        React.createElement("input", { className: "dg-in", style: { flex: 1 }, value: teams[subSide].name, onChange: (e) => setTeamName(subSide, e.target.value), placeholder: subSide === "away" ? "Visitors" : "Home", "aria-label": "Team name" }),
                        React.createElement("input", { type: "color", className: "team-color", value: teamColor(subSide), onChange: (e) => setTeamColor(subSide, e.target.value), "aria-label": "Team color", title: "Team color" }),
                        React.createElement("label", { className: "team-logo-btn", title: "Add or change logo" },
                            teams[subSide].logo ? React.createElement("img", { src: teams[subSide].logo, alt: "logo" }) : "\uFF0B Logo",
                            React.createElement("input", { type: "file", accept: "image/*", onChange: (e) => onLogoPick(subSide, e), style: { display: "none" } })),
                        teams[subSide].logo && React.createElement("button", { type: "button", className: "team-logo-rm", onClick: () => setTeamLogo(subSide, ""), "aria-label": "Remove logo", title: "Remove logo" }, "\u2715")),
                    React.createElement("p", { style: { marginTop: 0 } }, "Edit any name, number, or position directly \u2014 changes save as you go. Tap a spot for subs, pinch-hitters, or to remove it."),
                    React.createElement("p", { className: "order-state" }, orderOpen(subSide)
                        ? "Order open — add or remove spots until it turns over once."
                        : "Order set — first time through the order is complete."),
                    React.createElement("div", { className: "sub-list" }, game.lineup[subSide].map((p, i) => {
                        const onBase = ["first", "second", "third"].find((b) => subSide === battingSide &&
                            game.bases[b] &&
                            game.bases[b].b === i);
                        const atBat = subSide === battingSide && i === game.batter[battingSide];
                        return (React.createElement("div", { key: i, className: `lu-row ${subSlot === i ? "open" : ""} ${rowDrag && rowDrag.live && rowDrag.side === subSide && rowDrag.from === i ? "dragging" : ""}`, style: rowStyle(subSide, i), onPointerDown: rowPressDown(subSide, i, true), onPointerMove: rowPressMove, onPointerUp: rowPressUp, onPointerCancel: rowPressUp },
                            React.createElement("button", { className: "drag-handle", onPointerDown: (e) => { clearHold(); rowHandleDown(subSide, i, true)(e); }, onPointerMove: rowHandleMove, onPointerUp: rowHandleUp, onPointerCancel: rowHandleUp, "aria-label": `Spot ${i + 1} \u2014 drag to reorder` },
                                React.createElement("span", null, i + 1),
                                React.createElement("span", { className: "grip" }, "\u2261")),
                            React.createElement("input", { className: "dg-in lu-num", value: p.num || "", onChange: (e) => setBatterField(subSide, i, "num", e.target.value), inputMode: "numeric", placeholder: "#", "aria-label": `Spot ${i + 1} number` }),
                            React.createElement("input", { className: "dg-in lu-name", value: p.name, onChange: (e) => setBatterField(subSide, i, "name", e.target.value), "aria-label": `Spot ${i + 1} name` }),
                            React.createElement("input", { className: "dg-in lu-pos", value: p.pos || "", onChange: (e) => setBatterField(subSide, i, "pos", e.target.value), placeholder: "Pos", "aria-label": `Spot ${i + 1} position` }),
                            (atBat || onBase) && React.createElement("span", { className: "lu-tag" }, atBat ? "AB" : onBase === "first" ? "1B" : onBase === "second" ? "2B" : "3B"),
                            React.createElement("button", { className: "lu-more", onClick: () => {
                                    if (subSlot === i) { setSubSlot(null); return; }
                                    setSubSlot(i);
                                    setSubName(p.name);
                                    setSubPos(p.pos || "");
                                    setSubNum(p.num || "");
                                }, title: "Sub or remove", "aria-label": "Sub or remove this spot" }, subSlot === i ? "\u2715" : "\u22EF")));
                    })),
                    subSlot != null && (React.createElement("div", { className: "sub-form-wrap" },
                        React.createElement("p", { className: "sub-hint", style: { marginTop: 0 } }, "Swap in a different player (the current one keeps their stats), or remove an empty spot."),
                        React.createElement("div", { className: "sub-form" },
                            React.createElement("input", { className: "dg-in", placeholder: "New player name", value: subName, onChange: (e) => setSubName(e.target.value) }),
                            React.createElement("input", { className: "dg-in", placeholder: "#", inputMode: "numeric", style: { maxWidth: 64 }, value: subNum, onChange: (e) => setSubNum(e.target.value) }),
                            React.createElement("input", { className: "dg-in", placeholder: "Pos", style: { maxWidth: 84 }, value: subPos, onChange: (e) => setSubPos(e.target.value) })),
                        React.createElement("button", { className: "dg hit", style: { width: "100%", marginTop: 6 }, disabled: !subName.trim(), onClick: () => substitute(subSide, subSlot, subName, subPos, subNum) }, "Sub in this new player"),
                        slotRemovable(subSide, subSlot)
                            ? React.createElement("button", { className: "dg outb", style: { width: "100%", marginTop: 8 }, onClick: () => removeBatter(subSide, subSlot) }, "Remove this spot from the order")
                            : React.createElement("p", { className: "sub-hint", style: { opacity: .75, marginTop: 8 } }, "A spot can only be removed if that player has no game activity and isn\u2019t at bat or on base. If they\u2019re due up now, tap the next batter first, then remove."))),
                    React.createElement("div", { className: "btnrow", style: {
                            gridTemplateColumns: orderOpen(subSide) ? "1fr 1fr" : "1fr",
                            marginTop: 10,
                        } },
                        orderOpen(subSide) && (React.createElement("button", { className: "dg ghost", onClick: () => addBatter(subSide) }, "+ Add batter")),
                        React.createElement("button", { className: "dg ghost", onClick: () => {
                                commitLineupNames();
                                setSubMenu(false);
                                setSubSlot(null);
                            } }, "Close"))))),
            dpMenu && game && (React.createElement("div", { className: "modal-back", onClick: () => setDpMenu(false) },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "Double play"),
                    React.createElement("div", { className: "btnrow", style: { gridTemplateColumns: "1fr 1fr", marginBottom: 10 } },
                        React.createElement("button", { className: `dg ${dpKind === "ground" ? "" : "ghost"}`, onClick: () => setDpKind("ground") }, "Ground ball"),
                        React.createElement("button", { className: `dg ${dpKind === "caught" ? "" : "ghost"}`, onClick: () => setDpKind("caught") }, "Caught \u2014 doubled off")),
                    React.createElement("p", null, dpKind === "caught"
                        ? "Liner or fly caught for the first out. Which runner was doubled off? Other runners hold."
                        : "Batter is forced out at first. Which runner is also out? Other forced runners advance."),
                    React.createElement("div", { className: "btnrow" },
                        ["third", "second", "first"].map((b) => game.bases[b] && (React.createElement("button", { key: b, className: "dg outb", onClick: () => { setDpMenu(false); openFieldSeq("Double play", dpKind === "caught" ? "Tap fielders in order (e.g. 7-4)." : "Tap fielders in order (e.g. 6-4-3).", (note) => playDoublePlay(b, note, dpKind)); } },
                            "Runner from ",
                            baseLabel(b)))),
                        React.createElement("button", { className: "dg ghost", onClick: () => setDpMenu(false) }, "Cancel"))))),
            tpMenu && game && (React.createElement("div", { className: "modal-back", onClick: () => setTpMenu(false) },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "Triple play"),
                    React.createElement("div", { className: "btnrow", style: { gridTemplateColumns: "1fr 1fr", marginBottom: 10 } },
                        React.createElement("button", { className: `dg ${dpKind === "ground" ? "" : "ghost"}`, onClick: () => setDpKind("ground") }, "Ground ball"),
                        React.createElement("button", { className: `dg ${dpKind === "caught" ? "" : "ghost"}`, onClick: () => setDpKind("caught") }, "Caught \u2014 doubled off")),
                    React.createElement("p", null, "Batter is out. Tap the TWO runners also retired."),
                    React.createElement("div", { className: "btnrow" },
                        ["third", "second", "first"].map((b) => game.bases[b] && (React.createElement("button", { key: b, className: `dg ${tpSel.indexOf(b) >= 0 ? "outb" : "ghost"}`, onClick: () => setTpSel((sel) => (sel.indexOf(b) >= 0 ? sel.filter((x) => x !== b) : sel.length < 2 ? [...sel, b] : sel)) },
                            "Runner from ",
                            baseLabel(b),
                            tpSel.indexOf(b) >= 0 ? " \u2713" : ""))),
                        React.createElement("button", { className: "dg", disabled: tpSel.length !== 2, onClick: () => { const sel = tpSel; setTpMenu(false); openFieldSeq("Triple play", dpKind === "caught" ? "Tap fielders in order (e.g. 6-4-3)." : "Tap fielders in order (e.g. 5-4-3).", (note) => playTriplePlay(sel, note, dpKind)); } }, "Record triple play"),
                        React.createElement("button", { className: "dg ghost", onClick: () => { setTpMenu(false); setTpSel([]); } }, "Cancel"))))),
            moreMenu && game && (React.createElement("div", { className: "modal-back", onClick: () => setMoreMenu(false) },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "More plays"),
                    React.createElement("div", { className: "btnrow" },
                        React.createElement("button", { className: "dg", onClick: () => playWildPitch("wp"), disabled: !game.bases.first && !game.bases.second && !game.bases.third }, "Wild pitch \u2014 runners advance"),
                        React.createElement("button", { className: "dg", onClick: () => playWildPitch("pb"), disabled: !game.bases.first && !game.bases.second && !game.bases.third }, "Passed ball \u2014 runners advance"),
                        React.createElement("button", { className: "dg hit", onClick: playCatcherInt }, "Catcher's interference \u2014 batter awarded 1st"),
                        React.createElement("button", { className: "dg outb", onClick: playBatterInt }, "Batter's interference \u2014 batter is out"),
                        React.createElement("button", { className: "dg outb", onClick: () => { setMoreMenu(false); setTpSel([]); setTpMenu(true); }, disabled: game.outs !== 0 || ["first", "second", "third"].filter((b) => game.bases[b]).length < 2 }, "Triple play"),
                        React.createElement("button", { className: "dg outb", onClick: () => { setMoreMenu(false); openFieldOne("Infield fly", "Tap the fielder.", (pos) => playOut("infieldfly", false, fieldNote("infieldfly", [pos]))); }, disabled: game.outs >= 2 || !(game.bases.first && game.bases.second) }, "Infield fly \u2014 batter out, runners hold"),
                        React.createElement("button", { className: "dg outb", onClick: () => setRhbMenu(true), disabled: !game.bases.first && !game.bases.second && !game.bases.third }, "Runner hit by batted ball"),
                        React.createElement("button", { className: "dg ghost", onClick: () => setMoreMenu(false) }, "Cancel")),
                    React.createElement("p", { style: { textTransform: "none", letterSpacing: 0, marginTop: 10 } }, "WP/PB moves every runner up a base \u2014 tap the ball or strike first, then the play. For one runner only, tap his base instead. Batter's interference returns the runners; if the umpire called the runner out, use the base menu. Obstruction lives on the runner's base menu \u2014 it isn't an error, so nothing is charged to the defense.")))),

            rhbMenu && game && (React.createElement("div", { className: "modal-back", onClick: () => setRhbMenu(false) },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "Runner hit by batted ball"),
                    React.createElement("p", null, "Which runner was hit? He's out, the ball is dead, and the batter is credited a single."),
                    React.createElement("div", { className: "btnrow" },
                        ["third", "second", "first"].map((b) => game.bases[b] && (React.createElement("button", { key: b, className: "dg outb", onClick: () => playRunnerHit(b) },
                            "Runner from ",
                            baseLabel(b),
                            " \u2014 ",
                            runnerLabel(b)))),
                        React.createElement("button", { className: "dg ghost", onClick: () => setRhbMenu(false) }, "Cancel"))))),
            tagMenu && game && (React.createElement("div", { className: "modal-back", onClick: () => setTagMenu(false) },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "Tag up"),
                    React.createElement("p", null, "Runners advancing after the catch. Lead runner first."),
                    React.createElement("div", { className: "btnrow" },
                        game.bases.third && (React.createElement("button", { className: "dg hit", onClick: () => {
                                tagUpScore();
                                setTagMenu(false);
                            } }, "Runner on 3rd scores (sac fly)")),
                        game.bases.second && !game.bases.third && (React.createElement("button", { className: "dg outb", onClick: () => {
                                tagUpAdvance("second");
                                setTagMenu(false);
                            } }, "Runner 2nd \u2192 3rd")),
                        game.bases.first && !game.bases.second && (React.createElement("button", { className: "dg outb", onClick: () => {
                                tagUpAdvance("first");
                                setTagMenu(false);
                            } }, "Runner 1st \u2192 2nd")),
                        React.createElement("button", { className: "dg ghost", onClick: () => setTagMenu(false) }, "Done"))))),
            pitchMenuSide && game && (React.createElement("div", { className: "modal-back", onClick: () => setPitchMenuSide(null) },
                React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() },
                    React.createElement("h3", null, "Pitching log"),
                    React.createElement("div", { className: "btnrow", style: { gridTemplateColumns: "1fr 1fr", marginBottom: 10 } }, ["away", "home"].map((sd) => (React.createElement("button", { key: sd, className: `dg ${pitchMenuSide === sd ? "" : "ghost"}`, onClick: () => setPitchMenuSide(sd) }, teams[sd].name.slice(0, 12))))),
                    React.createElement("div", { className: "plog" },
                        React.createElement("div", { className: "plog-row head" },
                            React.createElement("span", { className: "plog-name done" }, "Pitcher"),
                            React.createElement("span", { className: "plog-stats" }, ["IP", "H", "R", "ER", "BB", "K", "HR", "NP"].map((h) => (React.createElement("span", { key: h }, h))))),
                        game.pitchers[pitchMenuSide].map((p, i) => {
                            const isCur = i === game.pitchers[pitchMenuSide].length - 1;
                            return (React.createElement("div", { className: `plog-row ${isCur ? "cur" : ""}`, key: i },
                                React.createElement("span", { className: "plog-name pn-wrap" },
                                    React.createElement("input", { className: "dg-in jersey-in", value: p.num || "", onChange: (e) => setPitcherNum(e.target.value, i), inputMode: "numeric", placeholder: "#", "aria-label": "Pitcher number" }),
                                    React.createElement("input", { className: "dg-in", value: p.name, onChange: (e) => renamePitcher(e.target.value, i), onBlur: () => commitPitcherName(i), "aria-label": "Pitcher name" }),
                                    decisionTag(pitchMenuSide, i) && (React.createElement("b", { className: "dtag" }, decisionTag(pitchMenuSide, i)))),
                                React.createElement("span", { className: "plog-stats" },
                                    React.createElement("span", null, ipDisplay(p.outs)),
                                    React.createElement("span", null, p.h),
                                    React.createElement("span", null, p.r),
                                    React.createElement("span", null, earnedOf(p)),
                                    React.createElement("span", null, p.bb),
                                    React.createElement("span", null, p.k),
                                    React.createElement("span", null, p.hr),
                                    React.createElement("span", null, p.pitches))));
                        }),
                        React.createElement("div", { className: "plog-row total" },
                            React.createElement("span", { className: "plog-name done" }, "Staff"),
                            React.createElement("span", { className: "plog-stats" },
                                React.createElement("span", null, ipDisplay(game.pitchers[pitchMenuSide].reduce((s, p) => s + p.outs, 0))),
                                React.createElement("span", null, game.pitchers[pitchMenuSide].reduce((s, p) => s + p.h, 0)),
                                React.createElement("span", null, game.pitchers[pitchMenuSide].reduce((s, p) => s + p.r, 0)),
                                React.createElement("span", null, game.pitchers[pitchMenuSide].reduce((s, p) => s + earnedOf(p), 0)),
                                React.createElement("span", null, game.pitchers[pitchMenuSide].reduce((s, p) => s + p.bb, 0)),
                                React.createElement("span", null, game.pitchers[pitchMenuSide].reduce((s, p) => s + p.k, 0)),
                                React.createElement("span", null, game.pitchers[pitchMenuSide].reduce((s, p) => s + p.hr, 0)),
                                React.createElement("span", null, staffTotal(game, pitchMenuSide))))),
                    React.createElement("div", { className: "uer-row" },
                        React.createElement("span", null,
                            "Unearned runs \u00B7 ",
                            curP(game, pitchMenuSide).name,
                            " (ER =",
                            " ",
                            earnedOf(curP(game, pitchMenuSide)),
                            ")"),
                        React.createElement("div", { className: "uer-ctl" },
                            React.createElement("button", { className: "dg ghost", onClick: () => adjustUER(-1) }, "\u2212"),
                            React.createElement("b", null, curP(game, pitchMenuSide).uer || 0),
                            React.createElement("button", { className: "dg ghost", onClick: () => adjustUER(1) }, "\uFF0B"))),
                    game.pitchers[pitchMenuSide].some((pp) => pInnStr(pp)) && (React.createElement("div", { style: { margin: "6px 0 12px", padding: "10px 12px", background: "rgba(43,90,160,.12)", border: "1px solid rgba(43,90,160,.35)", borderRadius: "10px" } },
                        React.createElement("div", { style: { fontSize: "11px", letterSpacing: ".07em", textTransform: "uppercase", color: "#A9C5E8", marginBottom: "6px" } }, "Pitches by inning"),
                        game.pitchers[pitchMenuSide].filter((pp) => pInnStr(pp)).map((pp, i) => React.createElement("div", { key: i, style: { fontSize: "13px", margin: "3px 0", color: "#fff" } },
                            React.createElement("b", null, pp.name + ":  "),
                            pInnStr(pp, "  \u00B7  ", "Inn "))))),
                    (() => {
                        const pp = curP(game, pitchMenuSide);
                        const cred = creditedOf(pp);
                        const nt = division ? nextThresholdFor(division, pp.pitches + 1) : null;
                        const rest = division ? daysRestFor(division, cred) : null;
                        const boxStyle = { margin: "6px 0 12px", padding: "10px 12px", background: "rgba(198,57,57,.10)", border: "1px solid rgba(198,57,57,.4)", borderRadius: "10px" };
                        return React.createElement("div", { style: boxStyle },
                            division && (React.createElement("div", { style: { fontSize: "13px", color: "#fff", marginBottom: "8px" } },
                                React.createElement("b", null, `BNS ${division}: `),
                                nt != null
                                    ? `next threshold ${nt} (${Math.max(0, nt - pp.pitches)} away)`
                                    : "past daily max",
                                ` \u00B7 ${rest} day${rest === 1 ? "" : "s"} rest required so far`)),
                            pp.lastB
                                ? React.createElement("div", { className: "limitrow" },
                                    React.createElement("span", { style: { color: "#fff", fontSize: "13px", flex: 1 } },
                                        "Last batter called \u2014 credited",
                                        pp.pitches !== pp.lastB.at ? ` (threw ${pp.pitches})` : ""),
                                    React.createElement("input", { className: "dg-in", type: "number", min: "0", max: "200", style: { width: 64 }, value: pp.lastB.at, onChange: (e) => editLastBatter(e.target.value), "aria-label": "Credited pitch count" }),
                                    React.createElement("button", { className: "dg ghost", style: { padding: "6px 10px" }, onClick: clearLastBatter }, "Clear"))
                                : React.createElement("button", { className: "dg outb", style: { width: "100%" }, disabled: pitchMenuSide !== fieldingSide || game.over || pp.pitches <= 0, onClick: callLastBatter },
                                    "\uD83D\uDD90 Last batter called \u2014 credit at ",
                                    pp.pitches,
                                    " pitches"));
                    })(),
                    pitchLimit > 0 && (React.createElement("p", { className: `limitstatus ${pitchStatus(curP(game, pitchMenuSide).pitches)}` }, pitchStatus(curP(game, pitchMenuSide).pitches) === "over"
                        ? `At/over the ${pitchLimit}-pitch limit — change pitchers`
                        : `${Math.max(0, pitchLimit - curP(game, pitchMenuSide).pitches)} pitches remaining of ${pitchLimit}`)),
                    React.createElement("div", { className: "limitrow", style: { marginBottom: 10 } },
                        React.createElement("input", { className: "dg-in", type: "number", min: "0", max: "200", value: pitchLimit, onChange: (e) => setPitchLimit(Math.max(0, parseInt(e.target.value || "0", 10))), "aria-label": "Pitch limit per pitcher" }),
                        React.createElement("span", { className: "limithint" }, "pitch limit (0 = off)")),
                    React.createElement("select", { className: "dg-sel", style: { marginBottom: 10 }, value: incomingName, onChange: (e) => setIncomingName(e.target.value), "aria-label": "Incoming pitcher" },
                        React.createElement("option", { value: "" },
                            "Incoming pitcher\u2026 (default P",
                            game.pitchers[pitchMenuSide].length + 1,
                            ")"),
                        ((game.lineup && game.lineup[pitchMenuSide]) || teams[pitchMenuSide].lineup).map((p, i) => (React.createElement("option", { key: i, value: p.name },
                            p.num ? `#${p.num} ` : "",
                            p.name,
                            p.pos ? ` (${p.pos})` : "")))),
                    React.createElement("button", { className: "dg hit", style: { width: "100%", marginBottom: 8 }, onClick: newPitcher }, "Bring in new pitcher"),
                    pitchMenuSide === fieldingSide &&
                        !game.over &&
                        (game.bases.first || game.bases.second || game.bases.third) && (React.createElement("button", { className: "dg outb", style: { width: "100%", marginBottom: 8 }, onClick: playBalk }, "Balk \u2014 all runners advance one base")),
                    React.createElement("button", { className: "dg ghost", style: { width: "100%", marginBottom: 8 }, onClick: () => {
                            setPitchMenuSide(null);
                            setSheetOpen(true);
                        } }, "\uD83D\uDCCB Pitch count sheet"),
                    React.createElement("div", { className: "btnrow" },
                        React.createElement("button", { className: "dg ghost", onClick: () => setPitchMenuSide(null) }, "Cancel"))))))));
}
// A crash anywhere below used to leave a blank screen with no way out. This
// catches it and offers a reload, so the scorer is never stranded mid-game.
class DGBoundary extends React.Component {
    constructor(p) {
        super(p);
        this.state = { err: null };
    }
    static getDerivedStateFromError(err) {
        return { err };
    }
    componentDidCatch(err) {
        try {
            console.error("DugoutIQ crashed:", err);
        }
        catch (_a) { }
    }
    render() {
        if (!this.state.err)
            return this.props.children;
        return React.createElement("div", { style: { padding: "28px 20px", color: "#fff", fontFamily: "'Saira Condensed',sans-serif", textAlign: "center" } },
            React.createElement("h2", { style: { margin: "0 0 8px" } }, "Something went wrong"),
            React.createElement("p", { style: { color: "#A9C5E8", fontSize: 14, lineHeight: 1.5 } },
                "Your saved games are safe. Reload to carry on \u2014 a game in progress is restored from its last autosave."),
            React.createElement("p", { style: { color: "#A9C5E8", fontSize: 11, wordBreak: "break-word", opacity: .7 } }, String(this.state.err && this.state.err.message || this.state.err || "")),
            React.createElement("button", { style: { marginTop: 14, padding: "12px 22px", fontFamily: "inherit", fontSize: 15, fontWeight: 700, background: "#F5C518", color: "#0A1A33", border: 0, borderRadius: 10 }, onClick: () => location.reload() }, "Reload"),
            React.createElement("button", { style: { display: "block", margin: "10px auto 0", padding: "10px 18px", fontFamily: "inherit", fontSize: 13, background: "transparent", color: "#A9C5E8", border: "1px solid rgba(169,197,232,.35)", borderRadius: 10 }, onClick: () => {
                    // last resort: drop the game in progress, keep everything else
                    try {
                        localStorage.removeItem("dugoutiq-save-v1");
                    }
                    catch (_a) { }
                    location.reload();
                } }, "Close the game in progress and reload"));
    }
}
ReactDOM.createRoot(document.getElementById("root")).render(React.createElement(DGBoundary, null, React.createElement(DugoutScorecard)));
