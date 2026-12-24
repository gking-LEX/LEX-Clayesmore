#!/usr/bin/env node
/*
 * LEX regression suite — covers the behaviour added in v133 to v165.
 *
 *   node lex-tests.js [LEX-2026-27.html] [full_backup.json] [iSAMS_export.csv]
 *
 * Defaults to ./LEX-2026-27.html in the current directory. The backup and CSV are
 * optional: checks that need them are reported as SKIPPED rather than failing, so
 * the suite is useful even with nothing but the app file to hand.
 *
 * How it works: it pulls the real functions out of the shipped HTML and runs them.
 * It does not re-implement any logic, so a test passing means the deployed code
 * behaves correctly — not that a copy of it does.
 *
 * If a check fails with "missing anchor", a function has been renamed or
 * restructured. Update the anchor string; don't delete the test.
 */
"use strict";
const fs = require("fs");

const HTML = process.argv[2] || "LEX-2026-27.html";
const BACKUP = process.argv[3] || null;
const CSV = process.argv[4] || null;

if (!fs.existsSync(HTML)) {
  console.error(`Cannot find ${HTML}\nUsage: node lex-tests.js <LEX html> [backup.json] [export.csv]`);
  process.exit(2);
}
// v217: a misplaced block once ended this file half-way, quietly and with exit code 0. Only the last line
// calls process.exit, so stopping any other way is a failure.
let finished = false;
process.on("exit", () => { if (!finished) { console.log("  FAIL  the tests stopped before the end"); process.exitCode = 1; } });
const src = fs.readFileSync(HTML, { encoding: "utf-8" });
const BK = BACKUP && fs.existsSync(BACKUP) ? JSON.parse(fs.readFileSync(BACKUP, "utf-8")) : null;
const CSVTEXT = CSV && fs.existsSync(CSV) ? fs.readFileSync(CSV, "utf-8").replace(/^\uFEFF/, "") : null;

// ── harness ──────────────────────────────────────────────────────────────────
let pass = 0, fail = 0, skip = 0, section = "";
const failures = [];
const S = name => { section = name; console.log("\n" + name); };
const t = (label, cond, extra) => {
  if (cond) { pass++; }
  else { fail++; failures.push(section + " → " + label + (extra ? " (" + extra + ")" : "")); console.log("  FAIL  " + label + (extra ? " — " + extra : "")); }
};
const skipIf = (cond, why) => { if (cond) { skip++; console.log("  SKIP  " + why); return true; } return false; };

function grab(start, end, what) {
  const i = src.indexOf(start);
  if (i < 0) throw new Error(`missing anchor for ${what}: ${start.slice(0, 60)}`);
  const j = src.indexOf(end, i);
  if (j < 0) throw new Error(`missing end anchor for ${what}`);
  return src.slice(i, j + end.length);
}
const has = s => src.includes(s);
const ne = e => String(e || "").trim().toLowerCase();

// ── shared shipped helpers ───────────────────────────────────────────────────
const CORE = [
  grab("function ygRank(", "\r\n}", "ygRank"),
  grab("function displayYg(", "\r\n}", "displayYg"),
  grab("function cmpPupilYgSurname(", "\r\n}", "cmpPupilYgSurname"),
  grab("function normaliseHouse(raw){", "\r\n}", "normaliseHouse"),
  grab("function normaliseYg(raw){", "\r\n}", "normaliseYg"),
  grab("function parseDateDmy(", "\r\n}", "parseDateDmy"),
  grab("function _termOfHalf(half){", "\r\n", "_termOfHalf")
].join("\n");
const core = new Function(CORE + "\nreturn {ygRank,displayYg,cmpPupilYgSurname,normaliseHouse,normaliseYg,parseDateDmy,_termOfHalf};")();

// ════════════════════════════════════════════════════════════════════════════
S("Normalisers");
t("bare year number becomes 'Year N'", core.normaliseYg("9") === "Year 9");
t("Y-prefixed year normalises", core.normaliseYg("Y11") === "Year 11");
t("house full stop stripped (iSAMS export)", core.normaliseHouse("Wolverton.") === "W");
t("apostrophe house normalises", core.normaliseHouse("King's.") === "K");
t("plain house name normalises", core.normaliseHouse("Manor") === "M");
t("already-normalised code passes through", core.normaliseHouse("W") === "W");
t("unknown house is returned unchanged, not guessed", core.normaliseHouse("Devine") === "Devine");
t("year ordering puts Y9 first", core.ygRank("Year 9") < core.ygRank("Year 13"));
t("parseDateDmy returns [y,m,d]", JSON.stringify(core.parseDateDmy("19/09/2026")) === "[2026,9,19]");
t("parseDateDmy sentinel on junk", core.parseDateDmy("nonsense")[0] === 9999);

// ════════════════════════════════════════════════════════════════════════════
S("v134 — Parent Contacts search");
{
  const i = src.indexOf("  if(window._pcFilter){\r\n    const ft=");
  if (i < 0) throw new Error("missing anchor for pc search predicate");
  const block = src.slice(i, src.indexOf("\r\n  }\r\n", i) + "\r\n  }".length);
  const run = new Function("window", "filtered", "displayYg", block + "\nreturn filtered;");
  const P = [{ surname: "Bell", forename: "Thomas", pref: "Tom", email: "tbell@clayesmore.com",
    yg: "Year 9", house: "Manor", p1Name: "Susan Bell", p1Email: "s@h.com", p1Phone: "01258 472910",
    p2Name: "Andrew Bell", p2Email: "a@w.org", p2Phone: "07555 000111" }];
  const hit = q => run({ _pcFilter: q }, [...P], core.displayYg).length === 1;
  t("surname", hit("bell"));
  t("preferred name", hit("tom"));
  t("house", hit("manor"));
  t("year group", hit("Year 9"));
  t("pupil email", hit("tbell@clayesmore.com"));
  t("parent email", hit("a@w.org"));
  t("phone with spaces", hit("01258 472"));
  t("phone without spaces", hit("07555000111"));
  t("case-insensitive", hit("BELL"));
  t("whitespace tolerated", hit("  bell  "));
  t("no false positives", run({ _pcFilter: "zzzz" }, [...P], core.displayYg).length === 0);
  t("empty query returns everything", run({ _pcFilter: "" }, [...P], core.displayYg).length === 1);
}

// ════════════════════════════════════════════════════════════════════════════
S("v135/v136 — Import header mapping");
const IMP = new Function([
  grab("function _hdrNorm(s){", "\r\n", "_hdrNorm"),
  grab("function _hdrTokens(s){", "\r\n", "_hdrTokens"),
  grab("function resolveHeaderMap(header,spec){", "\r\n}", "resolveHeaderMap"),
  grab("const PC_IMPORT_SPEC=[", "\r\n];", "PC_IMPORT_SPEC"),
  grab("const PC_NON_FAMILY=[", "];", "PC_NON_FAMILY"),
  grab("function _pcIsFamily(rel){", "\r\n}", "_pcIsFamily"),
  grab("function _pcContactKey(c){", "\r\n}", "_pcContactKey")
].join("\n") + "\nreturn {resolveHeaderMap,PC_IMPORT_SPEC,_pcIsFamily,_pcContactKey};")();
{
  const m = h => IMP.resolveHeaderMap(h, IMP.PC_IMPORT_SPEC).map;
  let r = m(["Surname", "Forename", "Year", "House", "Parent 1 Name", "Parent 1 Email", "Parent 1 Phone", "Parent 2 Name", "Parent 2 Email", "Parent 2 Phone"]);
  t("legacy combined-name sheet maps", r.c1Name === 4 && r.c1Email === 5 && r.c1Mobile === 6 && r.c2Name === 7);
  r = m(["Parent 1 Email", "Surname", "Parent 2 Phone", "Forename"]);
  t("reordered columns map", r.c1Email === 0 && r.surname === 1 && r.c2Mobile === 2 && r.forename === 3);
  r = m(["  SURNAME  ", "Fore-name", "Parent_1_Name", "parent.1.email"]);
  t("punctuation and case noise tolerated", r.surname === 0 && r.forename === 1 && r.c1Name === 2 && r.c1Email === 3);
  r = m(["Surname", "Forename", "Parent 1 Email Address"]);
  t("pupil email field does not steal a parent column", r.email == null && r.c1Email === 2);
  r = m(["Surname", "Forename", "Parent One Phone"]);
  t("phone column not claimed by a name field", r.c1Mobile === 2 && r.c1Name == null);
  r = m(["Surname", "Forename", "Parent 2 Email", "Parent 1 Email"]);
  t("parent 1 and 2 never transposed", r.c2Email === 2 && r.c1Email === 3);
  r = m(["Forename", "Parent 1 Email"]);
  t("absent required field left unmapped", r.surname == null);
  const rr = IMP.resolveHeaderMap(["Surname", "Forename", "Swimming Ability", "Parent 1 Email"], IMP.PC_IMPORT_SPEC);
  t("unrelated column ignored", rr.unusedCols.includes(2));
  t("no column serves two fields", (() => { const v = Object.values(rr.map); return new Set(v).size === v.length; })());
}
{
  if (!skipIf(!CSVTEXT, "iSAMS export.csv not supplied — real-data import checks")) {
    const lines = CSVTEXT.split(/\r?\n/).filter(l => l.trim());
    const cut = l => { const o = []; let c = "", q = false;
      for (let i = 0; i < l.length; i++) { const ch = l[i];
        if (ch === '"') { if (q && l[i + 1] === '"') { c += '"'; i++; } else q = !q; }
        else if (ch === "," && !q) { o.push(c); c = ""; } else c += ch; }
      o.push(c); return o.map(x => x.trim()); };
    const header = cut(lines[0]);
    const res = IMP.resolveHeaderMap(header, IMP.PC_IMPORT_SPEC);
    const rows = lines.slice(1).map(cut).filter(c => c.some(v => v));
    t("blank rows dropped", rows.length === 404, String(rows.length));
    t("25 of 26 columns mapped", Object.keys(res.map).length === 25, String(Object.keys(res.map).length));
    t("only Pupil Home Email left unmapped", res.unusedCols.length === 1 && header[res.unusedCols[0]] === "Pupil Home Email Address");
    t("pupil email maps to the pupil column", header[res.map.email] === "Pupil Email Address");
    const g = (c, k) => { const i = res.map[k]; return i == null ? "" : String(c[i] || "").trim(); };
    const groups = new Map();
    rows.forEach(c => { const k = ne(g(c, "email")) || ("n|" + g(c, "surname") + g(c, "forename")).toLowerCase();
      if (!groups.has(k)) groups.set(k, []); groups.get(k).push(c); });
    t("404 contact rows collapse to 246 pupils", groups.size === 246, String(groups.size));
    let total = 0, agencyFirst = 0, max = 0;
    groups.forEach(rs => {
      const seen = new Map();
      rs.forEach(c => [1, 2].forEach(n => {
        const name = [g(c, "c" + n + "Title"), g(c, "c" + n + "Fore"), g(c, "c" + n + "Sur")].filter(Boolean).join(" ").trim();
        const ct = { name, email: g(c, "c" + n + "Email"), phone: g(c, "c" + n + "Mobile"), relation: g(c, "relation") };
        if (!ct.name && !ct.email && !ct.phone) return;
        const k = IMP._pcContactKey(ct); if (k && !seen.has(k)) seen.set(k, ct);
      }));
      const list = [...seen.values()];
      const ordered = list.filter(c => IMP._pcIsFamily(c.relation)).concat(list.filter(c => !IMP._pcIsFamily(c.relation)));
      total += ordered.length; max = Math.max(max, ordered.length);
      if (ordered[0] && !IMP._pcIsFamily(ordered[0].relation)) agencyFirst++;
    });
    t("595 contacts preserved across the merge", total === 595, String(total));
    t("up to 5 contacts for one pupil", max === 5, String(max));
    t("no pupil gets an agency as Parent 1", agencyFirst === 0, String(agencyFirst));
  }
}

// ════════════════════════════════════════════════════════════════════════════
S("v137/v138 — Response linking");
{
  const LINK = (pupils, formData, confirmAnswer = true) => new Function(
    "pupils", "formData", "normEmail", "confirm", "logAction", "invalidateCaches", "saveAll",
    "attendance", "allocOverrides", "allocDateOverrides", "HALF_TERMS", "_touchedOvrKeys",
    "dateOvrUpsert", "_queueOvrDelete",
    [grab("const PC_NON_FAMILY=[", "];", "PC_NON_FAMILY"),
     grab("function _pcIsFamily(rel){", "\r\n}", "_pcIsFamily"),
     grab("function _pupilFamilyEmails(p){", "\r\n}", "_pupilFamilyEmails"),
     grab("function _familyEmailIndex(){", "\r\n}", "_familyEmailIndex"),
     grab("function resolveFormPupil(submitted,ix){", "\r\n}", "resolveFormPupil"),
     grab("function autoLinkFormEmails(){", "\r\n}", "autoLinkFormEmails"),
     grab("function unresolvedResponses(){", "\r\n}", "unresolvedResponses"),
     grab("function _migrateRecordsToPupil(fromEmail,toEmail){", "\r\n}", "_migrateRecordsToPupil"),
     grab("function linkResponseToPupil(f,pupil){", "\r\n}", "linkResponseToPupil")].join("\n") +
    "\nreturn {resolveFormPupil,autoLinkFormEmails,unresolvedResponses,linkResponseToPupil,_migrateRecordsToPupil,_familyEmailIndex};")(
    pupils, formData, ne, () => confirmAnswer, () => {}, () => {}, () => {},
    {}, {}, {}, ["A1", "A2"], new Set(), () => Promise.resolve(true), () => {});

  const pupils = [
    { forename: "Mia", surname: "Langerhorst", email: "mlang@clayesmore.com",
      contacts: [{ email: "mum@icloud.com", relation: "Mother" }] },
    { forename: "Ana", surname: "Gomez", email: "agomez@clayesmore.com",
      contacts: [{ email: "agency@aeidiomas.com", relation: "Agency" }] },
    { forename: "Luis", surname: "Ruiz", email: "lruiz@clayesmore.com",
      contacts: [{ email: "agency@aeidiomas.com", relation: "Guardian" }] },
    { forename: "Noemail", surname: "Pupil", email: "" }
  ];
  let api = LINK(pupils, []);
  t("unique family address resolves", api.resolveFormPupil("mum@icloud.com").pupil === pupils[0]);
  t("agency address never auto-resolves", !api.resolveFormPupil("agency@aeidiomas.com").pupil);
  t("an address seen as Agency anywhere is disqualified everywhere",
    !api._familyEmailIndex()["agency@aeidiomas.com"]);
  t("unknown address returns none", api.resolveFormPupil("nobody@x.test").reason === "none");

  const fd = [{ email: "mum@icloud.com", s1c1: "Chess" }, { email: "agency@aeidiomas.com", s1c1: "Golf" }];
  api = LINK(pupils, fd);
  const r = api.autoLinkFormEmails();
  t("autoLink links only the unambiguous one", r.linked === 1 && r.pending === 1);
  t("linked row now carries the school email", fd[0].email === "mlang@clayesmore.com");
  t("submitted address preserved", fd[0].submittedEmail === "mum@icloud.com");
  t("address remembered on the pupil", (pupils[0].altEmails || []).includes("mum@icloud.com"));
  t("re-running links nothing new", LINK(pupils, fd).autoLinkFormEmails().linked === 0);
  t("a stored link re-applies after a repaste", (() => {
    const fresh = [{ email: "mum@icloud.com", s1c1: "Chess" }];
    return LINK(pupils, fresh).autoLinkFormEmails().linked === 1 && fresh[0].email === "mlang@clayesmore.com";
  })());

  // v138 — every Link outcome reported
  let fd2 = [{ email: "x@y.com", s1c1: "Chess" }];
  t("pupil with no email is refused with a reason",
    (() => { const res = LINK(pupils, fd2).linkResponseToPupil(fd2[0], pupils[3]);
      return res.ok === false && res.reason === "no-pupil-email"; })());
  t("refusal leaves the response untouched", fd2[0].email === "x@y.com");
  fd2 = [{ email: "x@y.com" }, { email: "mlang@clayesmore.com" }];
  t("declined duplicate is reported",
    (() => { const res = LINK(pupils, fd2, false).linkResponseToPupil(fd2[0], pupils[0]);
      return res.ok === false && res.reason === "cancelled"; })());
  t("declined duplicate writes nothing", fd2[0].email === "x@y.com");
  t("blank-address response is still listed as unresolved",
    LINK(pupils, [{ email: "" }]).unresolvedResponses().length === 1);

  // v149 — records move with the pupil
  const att = { "1|Astronomy|old@gmail.com": { a: "present", b: "" } };
  const mig = new Function("attendance", "allocOverrides", "allocDateOverrides", "normEmail",
    "HALF_TERMS", "_touchedOvrKeys", "dateOvrUpsert", "_queueOvrDelete",
    grab("function _migrateRecordsToPupil(fromEmail,toEmail){", "\r\n}", "_migrateRecordsToPupil") +
    "\nreturn _migrateRecordsToPupil;")(att, {}, {}, ne, ["A1"], new Set(), () => Promise.resolve(true), () => {});
  const moved = mig("old@gmail.com", "new@clayesmore.com");
  t("register moves to the school address", att["1|Astronomy|new@clayesmore.com"] !== undefined);
  t("old key removed", att["1|Astronomy|old@gmail.com"] === undefined);
  t("the move is counted", moved.attendance === 1);
  const att2 = { "1|X|old@g.com": { a: "present", b: "" }, "1|X|new@c.com": { a: "", b: "late" } };
  const mig2 = new Function("attendance", "allocOverrides", "allocDateOverrides", "normEmail",
    "HALF_TERMS", "_touchedOvrKeys", "dateOvrUpsert", "_queueOvrDelete",
    grab("function _migrateRecordsToPupil(fromEmail,toEmail){", "\r\n}", "_migrateRecordsToPupil") +
    "\nreturn _migrateRecordsToPupil;")(att2, {}, {}, ne, ["A1"], new Set(), () => Promise.resolve(true), () => {});
  mig2("old@g.com", "new@c.com");
  t("an existing register is not overwritten", att2["1|X|new@c.com"].b === "late");
  t("a blank session is filled from the stale row", att2["1|X|new@c.com"].a === "present");
  t("the stale duplicate is removed", att2["1|X|old@g.com"] === undefined);
}

// ════════════════════════════════════════════════════════════════════════════
S("v141 — Indexed lookups");
t("results grid indexes allocRes once", has('const _resIdx=new Map();'));
t("results grid indexes formData once", has('const _fdIdx=new Map();'));
t("by-date grid indexes allocRes once", has('const _bdResIdx=new Map();'));
t("no per-pupil scan remains in the results grid",
  !has('allocRes.find(r=>normEmail(r.email)===ne&&r.half===_h1())'));
t("index keeps the first match, as .find() did", has('if(!_resIdx.has(k))_resIdx.set(k,r);'));

// ════════════════════════════════════════════════════════════════════════════
S("v143 — Year and term narrowing");
{
  const dates = [];
  const add = (n, half) => { for (let i = 0; i < n; i++) dates.push({ half, label: "Sat " + (dates.length + 1), full: "0" + ((dates.length % 28) + 1) + "/01/2026" }); };
  add(4, "A1"); add(4, "A2"); add(4, "Sp1"); add(1, "LEX Week");
  const N = new Function("dates", "sortedDateIndices", "ygRank", "displayYg", "_termOfHalf",
    [grab("function _ygQuickList(rows){", "\r\n}", "_ygQuickList"),
     grab("function applyYgQuick(rows,current){", "\r\n}", "applyYgQuick"),
     grab("function _termsPresent(){", "\r\n}", "_termsPresent"),
     grab("function _visibleDateIndices(term){", "\r\n}", "_visibleDateIndices")].join("\n") +
    "\nreturn {_ygQuickList,applyYgQuick,_termsPresent,_visibleDateIndices};")(
    dates, () => dates.map((_, i) => i), core.ygRank, core.displayYg, core._termOfHalf);
  const rows = [];
  ["Year 9", "Year 10", "Year 11", "Year 12", "Year 13"].forEach((yg, i) => { for (let n = 0; n < 58; n++) rows.push({ yearGroup: yg, surname: "P" + i + n }); });
  t("year list in teaching order", N._ygQuickList(rows)[0] === "Year 9");
  t("filter to one year", N.applyYgQuick(rows, "Year 9").length === 58);
  t("All returns everyone", N.applyYgQuick(rows, "__ALL__").length === 290);
  t("unknown year yields nothing", N.applyYgQuick(rows, "Year 7").length === 0);
  t("terms in school order", JSON.stringify(N._termsPresent()) === JSON.stringify(["Autumn", "Spring", "LEX Week"]), JSON.stringify(N._termsPresent()));
  t("Autumn shows 8 dates", N._visibleDateIndices("Autumn").length === 8);
  t("whole year shows all", N._visibleDateIndices("__ALL__").length === 13);
  t("no term falls back to all", N._visibleDateIndices("").length === 13);
}

// ════════════════════════════════════════════════════════════════════════════
S("v144 — Per-date allocation import");
{
  const dates = [
    { half: "A1", label: "Sat 12 Sep", full: "12/09/2026" },
    { half: "A1", label: "Sat 19 Sep", full: "19/09/2026" },
    { half: "A1", label: "Sat 03 Oct", full: "03/10/2026" },
    { half: "A2", label: "Sat 07 Nov", full: "07/11/2026" }
  ];
  const D = new Function("dates", "parseDateDmy",
    [grab("function _pdiLooksLikeDate(s){", "\r\n", "_pdiLooksLikeDate"),
     grab("function _pdiMatchDate(header){", "\r\n}", "_pdiMatchDate")].join("\n") +
    "\nreturn {_pdiMatchDate,_pdiLooksLikeDate};")(dates, core.parseDateDmy);
  const one = (h, di) => { const r = D._pdiMatchDate(h); return r.length === 1 && r[0] === di; };
  t("19/09/2026", one("19/09/2026", 1));
  t("3/10/2026 without leading zero", one("3/10/2026", 2));
  t("ISO 2026-09-19", one("2026-09-19", 1));
  t("19/09 without a year", one("19/09", 1));
  t("dashes and dots", one("19-09-2026", 1) && one("19.09.2026", 1));
  t("Sat 19 Sep", one("Sat 19 Sep", 1));
  t("19 September 2026", one("19 September 2026", 1));
  t("US order 09/19/2026 refused, not mis-resolved", D._pdiMatchDate("09/19/2026").length === 0);
  t("unknown date matches nothing", D._pdiMatchDate("25/12/2026").length === 0);
  t("'Year Group' is not read as a date", D._pdiMatchDate("Year Group").length === 0);
  t("'Email' is not read as a date", D._pdiMatchDate("Email").length === 0);
  t("importer blocks on unknown activity names", has("Nothing can be saved until these names match an activity in LEX: "));
  t("blank cell leaves the allocation alone", has('if(!cell)return;                 // blank = leave alone'));
  t("CLEAR removes an override", has('if(/^clear$/i.test(cell))'));
}

// ════════════════════════════════════════════════════════════════════════════
S("v180 — Per-date import accepts designations (Out of school, Supported Study, Other)");
{
  const G = new Function(
    [grab("function _pdiDesignation(cell){", "\r\n}", "_pdiDesignation"),
     grab("function _isOutOfSchool(v){", "}", "_isOutOfSchool")].join("\n") +
    "\nreturn {_pdiDesignation,_isOutOfSchool};")();
  const d = G._pdiDesignation;
  t("'Out of school' is accepted", d("Out of school") === "Out of school");
  t("'Out Of School' is stored the way LEX spells it", d("Out Of School") === "Out of school");
  t("'OOS' (carousel sheets) means out of school", d("OOS") === "Out of school" && d("oos") === "Out of school");
  t("stray spaces are ignored", d("  out  of   school ") === "Out of school");
  t("the stored value is what the rest of LEX reads as out of school", G._isOutOfSchool(d("OOS")));
  t("'Supported Study' is accepted", d("supported study") === "Supported Study");
  t("'Other (see notes)' is accepted", d("Other (See Notes)") === "Other (see notes)");
  t("an activity name is not a designation", d("Y9 Bouldering") === null);
  t("a name that only starts like one is not a designation", d("Out of school trip") === null && d("OOS Club") === null);
  t("a blank cell is not a designation", d("") === null && d(null) === null);
  const iDes = src.indexOf("const desig=_pdiDesignation(cell);"), iBody = grab("function planDateSheet(R,opts){", "\r\n}", "planDateSheet");
  const iAct = src.indexOf("const act=findActByName_exact(cell)||findActByName(cell);", iDes);
  t("the importer checks designations before looking for an activity", iDes > 0 && iAct > iDes && iAct - iDes < 300);
  t("a designation is written as an override, not added to the unknown names",
    iBody.includes("if(desig){put(desig);return;}"));
}

// ════════════════════════════════════════════════════════════════════════════
S("v145 — Capacity counts pupils, not rows");
{
  // The per-half count of allocation rows this section tested went in v208: every screen now
  // counts pupils on a date (see v208), where a duplicate row cannot count twice.
  t("engine allocates one response per pupil per half", has("const _seenPupil=new Set();"));
  t("duplicates are reported in the log", has("duplicate response(s) ignored"));
}

// ════════════════════════════════════════════════════════════════════════════
S("v148/v150 — Central allocation");
{
  const dates = [{ half: "A1" }, { half: "A1" }, { half: "A1" }, { half: "A2" }, { half: "A2" }];
  const mk = ovr => new Function("dates", "allocDateOverrides", "normEmail",
    grab("function _centralCoverFor(email,half){", "\r\n}", "_centralCoverFor") + "\nreturn _centralCoverFor;")(dates, ovr, ne);
  const E = "p@clayesmore.com";
  t("a standing prescription is central",
    mk({ ["0|" + E]: "LEX Think", ["1|" + E]: "LEX Think", ["2|" + E]: "LEX Think" })(E, "A1") === "LEX Think");
  t("a rotation is central and names its parts",
    mk({ ["0|" + E]: "A", ["1|" + E]: "B", ["2|" + E]: "C" })(E, "A1") === "A / B / C");
  t("a four-way rotation is summarised",
    /prescribed/.test(mk({ ["0|" + E]: "A", ["1|" + E]: "B", ["2|" + E]: "C" })(E, "A1")) === false);
  t("partial cover is NOT central", mk({ ["0|" + E]: "X", ["1|" + E]: "X" })(E, "A1") === "");
  t("__UNASSIGNED__ breaks the cover",
    mk({ ["0|" + E]: "X", ["1|" + E]: "__UNASSIGNED__", ["2|" + E]: "X" })(E, "A1") === "");
  t("no overrides is not central", mk({})(E, "A1") === "");
  t("cover in one half does not cover the other",
    mk({ ["0|" + E]: "X", ["1|" + E]: "X", ["2|" + E]: "X" })(E, "A2") === "");
  t("CENTRAL rows excluded from the missed-out table", has('if(res.st==="CENTRAL")return;'));
  t("central only applies when no choices were made", has("if(!ch.length&&_central){"));
  // v167: anchor moved with the three-pass engine; behaviour is also checked in the v167 section.
  t("reasons are recorded against each rejected choice", has('s.whyNot.push({act:a,reason:"not running"})') && has('s.whyNot.push({act:a,reason:"full",'));
  t("a choice not running that half is logged", has("not running in "));
}

// ════════════════════════════════════════════════════════════════════════════
S("v151/v152 — Moving and deleting responses");
t("move card only offers real form halves", has("_formHalves().length>1"));
t("move refuses to overwrite existing destination choices", has('![1,2,3].some(i=>(f[s.to+"c"+i]||"").trim())'));
t("move clears the legacy c1/c2/c3 mirror", has('if(s.from==="s1"){f.c1="";f.c2="";f.c3="";}'));
t("delete removes the clicked row, not every row with that email", has("formData=formData.filter(f=>f!==r);"));
t("delete only cascades when no response remains", has("const _stillHasResponse=formData.some(f=>normEmail(f.email)===ne);"));
{
  const del = (formData, r) => { const fdx = formData.filter(f => f !== r);
    return { formData: fdx, cascade: !fdx.some(f => ne(f.email) === ne(r.email)) }; };
  const pair = [{ email: "a@c.com", s1c1: "X" }, { email: "a@c.com", s2c1: "Y" }];
  const res = del(pair, pair[0]);
  t("one of a duplicate pair is removed", res.formData.length === 1 && res.formData[0].s2c1 === "Y");
  t("no cascade while a response remains", res.cascade === false);
  t("cascade fires on the last response", del(res.formData, res.formData[0]).cascade === true);
}

// ════════════════════════════════════════════════════════════════════════════
S("v153 — Missing submissions respect per-date allocation");
t("cover is consulted per form half", has("_centralCoverFor(ne,hf)"));
t("cover must apply to every half to excuse a pupil", has("cov.length>=halves.length"));
t("partly-covered pupils are still listed", has("p._partialCover="));

// ════════════════════════════════════════════════════════════════════════════
S("v154 — Split activities on pupil-facing output");
{
  const staff = [{ c: "JAR", n: "J Reach" }, { c: "NJ", n: "N Jones" }];
  const sess = new Function("staff", "isSplitAct",
    [grab("const LEX_TIME_FULL=", "\r\n", "LEX times"),
     grab("function actSessions(act,email,di){", "\r\n}", "actSessions")].join("\n") + "\nreturn actSessions;")(
    staff, a => a && a.sessA !== a.sessB);
  let s = sess({ n: "Golf", v: "Range", lead: "JAR", sessA: "Golf", sessB: "Golf" });
  t("whole-day gives one session", s.length === 1 && s[0].time === "09:00–12:30");
  t("lead resolved to a name", s[0].lead === "J Reach");
  s = sess({ n: "A then B", v: "TBC", lead: "JAR", sessA: "A", sessAVenue: "Hall", sessALead: "JAR",
    sessB: "B", sessBVenue: "Astro", sessBLead: "NJ" });
  t("split gives two sessions", s.length === 2);
  t("each half keeps its own venue", s[0].venue === "Hall" && s[1].venue === "Astro");
  t("each half keeps its own staff", s[0].lead === "J Reach" && s[1].lead === "N Jones");
  t("split times are fixed", s[0].time === "09:00–10:30" && s[1].time === "11:00–12:30");
  s = sess({ n: "A then B", v: "Hall", lead: "JAR", sessA: "A", sessB: "B", sessBVenue: "Astro" });
  t("missing session venue falls back to the activity venue", s[0].venue === "Hall");
  t("TBC is treated as no venue", sess({ n: "X", v: "TBC", sessA: "X", sessB: "X" })[0].venue === "");
  t("no activity yields nothing", sess(null).length === 0);
  t("Friday notice uses the helper", has("const ss=actSessions(act);"));
  t("per-date list uses the helper", has("const _ss=actSessions(act);"));
  t("pupil tile uses the helper", has("const _ts=actSessions(act);"));
}

// ════════════════════════════════════════════════════════════════════════════
S("v155/v156 — Activities column and portal freshness");
t("activity name column widened", has('nameInp.style.minWidth="230px";'));
t("full name available on hover", has("nameInp.title=a.n"));
t("portal shows a freshness indicator", has('id:"staff-freshness"'));
t("failed sync marks data stale", has('setStaffDataState("stale")'));
t("successful sync marks data fresh", has('setStaffDataState(syncStatus==="error"?"stale":"fresh");')); // v186: unreachable → stale
t("portal refreshes on a timer", has("_staffRefreshTimer=setInterval(_staffDataRefresh,STAFF_REFRESH_MS);"));
t("portal refreshes when the tab is refocused", has('document.addEventListener("visibilitychange"'));
t("background tabs skipped", has("if(document.hidden)return;"));
t("staff mode still cannot write", has("if(isStaffView()||isPublicTimetable())return true;"));

// ════════════════════════════════════════════════════════════════════════════
S("v157 — Find a pupil from the registers");
{
  const marks = (attendance, di, email) => {
    const out = [];
    Object.keys(attendance || {}).forEach(k => {
      const first = k.indexOf("|"), last = k.lastIndexOf("|");
      if (first < 0 || last <= first) return;
      if (k.slice(0, first) !== String(di)) return;
      if (ne(k.slice(last + 1)) !== ne(email)) return;
      const v = attendance[k];
      const a = typeof v === "string" ? v : (v && v.a) || "";
      const b = typeof v === "string" ? v : (v && v.b) || "";
      if (!a && !b) return;
      out.push({ act: k.slice(first + 1, last), a, b });
    });
    return out;
  };
  const att = { "1|Flying|g@c.com": { a: "absent", b: "absent" },
                "1|The Play|g@c.com": { a: "present", b: "present" },
                "1|Flying|other@c.com": { a: "present", b: "" },
                "2|Flying|g@c.com": { a: "present", b: "" } };
  const m = marks(att, 1, "g@c.com");
  t("both registers on that date are found", m.length === 2);
  t("another pupil's mark is not picked up", !m.some(x => x.a === "present" && x.act === "Flying"));
  t("another date is excluded", marks(att, 2, "g@c.com").length === 1);
  t("blank marks are not reported", marks({ "1|X|a@b.com": { a: "", b: "" } }, 1, "a@b.com").length === 0);
  t("legacy single-value attendance handled", marks({ "1|X|a@b.com": "present" }, 1, "a@b.com").length === 1);
  t("email taken from the right of the key", marks({ "1|Odd|Name|a@b.com": { a: "present", b: "" } }, 1, "a@b.com").length === 1);
  t("finder lives in the Registers tab",
    src.indexOf("Find a pupil (v157)") > src.indexOf("function buildRosterTab(){") &&
    src.indexOf("Find a pupil (v157)") < src.indexOf("function updateRosterView(){"));
  t("finder reports a pupil on no register", has('"not on any register"'));
  t("finder can jump to a component register", has('opts.find(v=>v.startsWith("comp:")&&v.split(":")[1]===eff)'));
  t("results are capped", has(".slice(0,25)"));
}

// ════════════════════════════════════════════════════════════════════════════
S("v158 — Pupil route (pupils no longer reach the Staff Portal)");
const ROLE_SRC = [
  grab("function normEmail(e){", "\r\n", "normEmail"),
  grab("const ADMIN_EMAILS=new Set([", "]);", "ADMIN_EMAILS"),
  grab("function _lexSignedInEmail(){", "\r\n", "_lexSignedInEmail"),
  grab("function _lexFindPupilByEmail(em){", "\r\n}", "_lexFindPupilByEmail"),
  grab("function lexUserRole(){", "\r\n}", "lexUserRole"),
  grab("function _lexPortalMode(){", "\r\n}", "_lexPortalMode")
].join("\n");
// v183: the admin is the first address in the shipped ADMIN_EMAILS, read at run time, rather than a
// real person's address typed into this file. A cloud privacy guard refuses to run a script that
// holds the account owner's address, which blocked the whole suite.
const ADMIN = new Function(grab("const ADMIN_EMAILS=new Set([", "]);", "ADMIN_EMAILS") + "\nreturn [...ADMIN_EMAILS][0];")();
const role = (email, o = {}) => new Function("window", "pupils", "staff", "_staffDataState", "location",
  ROLE_SRC + "\nreturn {r:lexUserRole(),m:_lexPortalMode()};")(
  { __LEX_USER__: email ? { email } : null },
  o.pupils || [{ email: "p101@clayesmore.com" }, { email: "tbell@clayesmore.com", altEmails: ["tom@gmail.com"] }],
  o.staff || [{ c: "GHK", email: ADMIN }, { c: "JLB", email: "jbriggs@clayesmore.com" }],
  o.state || "fresh", { hash: o.hash || "#staff" });
{
  t("admin gets the Staff Portal", typeof ADMIN === "string" && ADMIN.includes("@") && role(ADMIN).m === "staff");
  t("admin at #pupil gets the pupil preview", role(ADMIN, { hash: "#pupil" }).m === "pupil");
  t("rostered staff get the Staff Portal", role("jbriggs@clayesmore.com").r === "staff");
  t("rostered pupil gets the pupil view", role("p101@clayesmore.com").m === "pupil");
  t("case and spaces in the signed-in address don't matter", role(" P101@Clayesmore.com ").r === "pupil");
  t("pupil without a digit in the address still matched by roster", role("tbell@clayesmore.com").r === "pupil");
  t("pupil cannot reach the Staff Portal by typing #staff", role("p101@clayesmore.com", { hash: "#staff" }).m === "pupil");
  t("staff typing #pupil still get the Staff Portal", role("jbriggs@clayesmore.com", { hash: "#pupil" }).m === "staff");
  t("unrostered initial+number address treated as a pupil", role("p202@clayesmore.com").r === "pupil");
  t("unrostered staff-style address keeps the Staff Portal", role("mmatron@clayesmore.com").r === "staff");
  t("staff address with a digit is not mistaken for a pupil", role("jsmith2@clayesmore.com").r === "staff");
  t("pupil format is exactly one letter and three digits",
    role("ab390@clayesmore.com").r === "staff" && role("p39@clayesmore.com").r === "staff" && role("p3901@clayesmore.com").r === "staff");
  t("roster not loaded yet → pending, not the Staff Portal",
    role("tbell@clayesmore.com", { pupils: [], state: "loading" }).r === "pending");
  t("rostered staff never wait on the pupil roster",
    role("jbriggs@clayesmore.com", { pupils: [], state: "loading" }).r === "staff");
  t("empty roster after a good load is not pending forever",
    role("mmatron@clayesmore.com", { pupils: [], state: "fresh" }).r === "staff");
  t("no gated identity (local/dev) behaves as admin", role(null).r === "admin");
  t("#pupil shares the staff-mode protections", has('function isStaffView(){return location.hash==="#staff"||location.hash==="#pupil";}'));
  const rsv = src.indexOf("function renderStaffView(){");
  t("Staff Portal dispatches before drawing anything",
    src.indexOf('if(_portalMode==="pupil"){renderPupilView();return;}', rsv) > rsv &&
    src.indexOf('if(_portalMode==="pupil"){renderPupilView();return;}', rsv) < src.indexOf('app.innerHTML="";', rsv));
  const au = grab("async function attUpsert(", "try{", "attUpsert head");
  t("attendance writes refused for pupils", au.includes('_r==="pupil"||_r==="pending")return false;'));
  const ph = grab("async function presenceHeartbeat(){", "try{", "presenceHeartbeat head");
  t("pupils don't write to the presence blob", ph.includes('_r==="pupil"||_r==="pending")return;'));
}
{
  // Schedule rows through the real effective-allocation path
  const SCHED = [
    grab("function normEmail(e){", "\r\n", "normEmail"),
    grab("function parseDateDmy(", "\r\n}", "parseDateDmy"),
    grab("function sortedDateIndices(){", "\r\n}", "sortedDateIndices"),
    grab("function getEffectiveAllocOnDate(ne,di,engMap){", "\r\n}", "getEffectiveAllocOnDate"),
    grab("function buildEngMap(){", "\r\n}", "buildEngMap"),
    grab("function _pupilYmd(full){", "\r\n", "_pupilYmd"),
    grab("function _todayYmd(d){", "\r\n", "_todayYmd"),
    grab("function pupilScheduleRows(pupil,todayYmd){", "\r\n}", "pupilScheduleRows")
  ].join("\n");
  const run = (st, pupil, today) => new Function("dates", "allocDateOverrides", "allocOverrides", "allocRes", "acts",
    "let _engMapCache=null;function findActByName_exact(n){return acts.find(a=>a.n===n)||null;}\n" + SCHED +
    "\nreturn pupilScheduleRows;")(st.dates, st.ado || {}, st.ao || {}, st.res || [], st.acts)(pupil, today);
  const st = {
    dates: [{ full: "10/10/2026", half: "A1", label: "Sat 10 Oct" }, { full: "26/09/2026", half: "A1", label: "Sat 26 Sep" },
            { full: "07/11/2026", half: "A2", label: "Sat 7 Nov" }],
    acts: [{ n: "Golf", di: [0, 1, 2] }, { n: "Kayaking", di: [0, 1] }],
    res: [{ email: "a@c.com", half: "A1", alloc: "Golf" }],
    ado: { "0|a@c.com": "Kayaking", "2|b@gmail.com": "Out of school" },
    ao: {}
  };
  const rows = run(st, { email: "A@c.com", altEmails: ["b@gmail.com"] }, 20261001);
  t("rows come back in date order", rows.map(r => r.date.label).join() === "Sat 26 Sep,Sat 10 Oct,Sat 7 Nov");
  t("engine result used where nothing overrides it", rows[0].name === "Golf");
  t("per-date override wins", rows[1].name === "Kayaking");
  t("linked address fills a date the primary has nothing for", rows[2].name === "Out of school");
  t("past dates marked past", rows[0].past === true && rows[1].past === false);
  t("today recognised", run(st, { email: "a@c.com" }, 20261010)[1].isToday === true);
  t("unallocated date is null, not an error", run(st, { email: "a@c.com" }, 20261001)[2].name === null);
  t("no pupil → no rows", run(st, null, 20261001).length === 0);
}

// ════════════════════════════════════════════════════════════════════════════
S("v159 — Pupil feedback prompt and editable questions");
{
  const FB = new Function([
    grab("function parseDateDmy(", "\r\n}", "parseDateDmy"),
    "function isSplitAct(a){return a&&a.sessA!==a.sessB;}",
    grab("const FB_DEFAULT_CFG={", "]};", "FB_DEFAULT_CFG"),
    grab("const FB_ATTENDED=[", "];", "FB_ATTENDED"),
    grab("function _fbNormCfg(c){", "\r\n}", "_fbNormCfg"),
    grab("function fbActiveQuestions(cfg){", "\r\n", "fbActiveQuestions"),
    grab("function fbItemKey(di,act,sess){", "\r\n", "fbItemKey"),
    grab("function feedbackDueItems(rows,now,cfg,done,attOf){", "\r\n}", "feedbackDueItems")
  ].join("\n") + "\nreturn {_fbNormCfg,fbActiveQuestions,fbItemKey,feedbackDueItems,FB_DEFAULT_CFG};")();
  const cfg = FB._fbNormCfg({ enabled: true, windowDays: 7, questions: FB.FB_DEFAULT_CFG.questions });
  const whole = { n: "Kayaking", sessA: "Kayaking", sessB: "Kayaking" };
  const split = { n: "Pilates then Embroidery", sessA: "Pilates", sessB: "Embroidery" };
  const row = (di, full, act) => ({ di, act, date: { full, label: full } });
  const due = (rows, now, att, done) => FB.feedbackDueItems(rows, new Date(now), cfg, done || new Set(), att ? (di, a) => att[di + "|" + a] : null);
  const r1 = [row(0, "19/09/2026", whole)];
  t("not due before 12:30 on the day", due(r1, "2026-09-19T12:29:00").length === 0);
  t("due from 12:30 on the day", due(r1, "2026-09-19T12:30:00").length === 1);
  t("still due on day 7", due(r1, "2026-09-26T12:29:00").length === 1);
  t("closed after the window", due(r1, "2026-09-26T12:31:00").length === 0);
  t("future session not due", due([row(0, "26/09/2026", whole)], "2026-09-21T09:00:00").length === 0);
  t("split activity gives one item per half",
    due([row(0, "19/09/2026", split)], "2026-09-20T09:00:00").map(i => i.label + i.name).join() === "P1Pilates,P4Embroidery");
  t("half marked absent is not asked about",
    due([row(0, "19/09/2026", split)], "2026-09-20T09:00:00", { "0|Pilates then Embroidery": { a: "present", b: "absent" } }).length === 1);
  t("unmarked register still asks (registers lag)", due(r1, "2026-09-20T09:00:00", { "0|Kayaking": { a: "", b: "" } }).length === 1);
  t("late still asks", due(r1, "2026-09-20T09:00:00", { "0|Kayaking": { a: "late", b: "late" } }).length === 1);
  t("supported study / school event not asked",
    due(r1, "2026-09-20T09:00:00", { "0|Kayaking": { a: "supported_study", b: "supported_study" } }).length === 0 &&
    due(r1, "2026-09-20T09:00:00", { "0|Kayaking": { a: "school_event", b: "school_event" } }).length === 0);
  t("already-submitted session not asked again",
    due(r1, "2026-09-20T09:00:00", null, new Set([FB.fbItemKey(0, "Kayaking", "")])).length === 0);
  t("date with no activity (Out of school etc.) not asked", due([row(0, "19/09/2026", null)], "2026-09-20T09:00:00").length === 0);
  t("off by default", FB._fbNormCfg(null).enabled === false);
  t("comments off by default", FB._fbNormCfg(null).comments === false);
  t("three starter questions", FB._fbNormCfg(null).questions.length === 3);
  const n = FB._fbNormCfg({ enabled: "yes", windowDays: 99, questions: [{ id: "a", text: "x".repeat(300), active: false }, { text: "no id" }] });
  t("only a real true switches it on", n.enabled === false);
  t("window clamped to 28 days", n.windowDays === 28);
  t("question text capped", n.questions[0].text.length === 120);
  t("question without an id dropped", n.questions.length === 1);
  t("retired question kept but not asked", FB.fbActiveQuestions(n).length === 0);
  t("preview never sends", has('if(isPreview||!ready())return;'));
  t("config saved only by its own button, not saveAll", !/_ALL_KEYS=\[[^\]]*feedback/.test(src));
  const sql = grab("const FB_SETUP_SQL=`", "`;", "FB_SETUP_SQL");
  t("table is insert-and-read only", !/for (update|delete)/i.test(sql) && /for insert/.test(sql) && /for select/.test(sql));
  t("responses never go in a blob", !has('supaSet("lex12-feedback"') && has("/rest/v1/lex_feedback"));
  t("pupil view shows the prompt", src.indexOf("renderFeedbackPrompt(pupil,rows,admin)") > src.indexOf("function renderPupilView(){"));
}

// ════════════════════════════════════════════════════════════════════════════
S("v160 — Pupil feedback results");
{
  const R = new Function([
    grab("function normEmail(e){", "\r\n", "normEmail"),
    grab("function fbResolveDi(rows,dateList){", "\r\n}", "fbResolveDi"),
    grab("function fbLatest(rows){", "\r\n}", "fbLatest"),
    grab("function feedbackSummary(rows,qIds){", "\r\n}", "feedbackSummary")
  ].join("\n") + "\nreturn {fbResolveDi,fbLatest,feedbackSummary};")();
  const rows = [
    { di: 0, act: "Golf", sess: "", email: "a@c.com", ratings: { enjoy: 2 } },
    { di: 0, act: "Golf", sess: "", email: "A@c.com ", ratings: { enjoy: 5 } },      // resubmission, messy case
    { di: 0, act: "Golf", sess: "", email: "b@c.com", ratings: { enjoy: 3, learn: 9 }, comment: "ok" },
    { di: 1, act: "Golf", sess: "", email: "a@c.com", ratings: { enjoy: 4 } },       // a different date
    { di: 0, act: "P then E", sess: "A", email: "a@c.com", ratings: { enjoy: 1 } },
    { di: 0, act: "P then E", sess: "B", email: "a@c.com", ratings: { enjoy: 5 }, comment: "  " }
  ];
  const latest = R.fbLatest(rows);
  t("newest answer per pupil per session wins", latest.length === 5 &&
    latest.find(r => r.di === 0 && r.act === "Golf" && r.email.trim().toLowerCase() === "a@c.com").ratings.enjoy === 5);
  const sum = R.feedbackSummary(latest, ["enjoy", "learn"]);
  const golf = sum.find(e => e.key === "Golf|");
  t("responses counted across dates", golf.n === 3);
  t("mean per question", Math.abs(golf.mean.enjoy - 4) < 1e-9);
  t("out-of-range rating ignored, not averaged", golf.mean.learn === null);
  t("split halves reported separately", sum.some(e => e.key === "P then E|A") && sum.some(e => e.key === "P then E|B"));
  t("blank comments not counted", sum.find(e => e.key === "P then E|B").comments.length === 0 && golf.comments.length === 1);
  t("busiest activity listed first", sum[0].key === "Golf|");
  const D = [{ full: "26/09/2026" }, { full: "19/09/2026" }];
  const res = R.fbResolveDi([{ di: 0, dt: "19/09/2026" }, { di: 1, dt: "19/09/2026" }, { di: 0 }, { di: 0, dt: "01/01/2020" }], D);
  t("answer re-found by its date after dates are edited", res[0].di === 1);
  t("answer whose index still matches is untouched", res[1].di === 1);
  t("older answer without a date keeps its index", res[2].di === 0);
  t("answer whose date has gone keeps its index", res[3].di === 0);
  t("averages hidden under the minimum", has("const FB_MIN_N=5;") && has("if(n<FB_MIN_N||v==null)"));
  t("responses stored with their date", has("dt:(dates[it.di]&&dates[it.di].full)||null") && /\n  dt text,/.test(src.replace(/\r/g, "")));
  t("results panel doesn't re-download on every redraw", has("if(st.rows===null&&!st.loading&&!st.err)"));
}

// ════════════════════════════════════════════════════════════════════════════
S("v162 — Allocation report and half-term guards");
// Shared factory: the v162 helpers over a small world.
const V162 = (w) => new Function("dates", "allocDateOverrides", "allocRes", "acts", "formData", "pupils",
  "function normEmail(e){return(e||'').trim().toLowerCase();}" +
  "function displayYg(yg){const m=(yg||'').match(/Year\\s*(\\d+)/i);return m?m[1]:yg;}" +
  "function _formSlot(h){return h==='A2'?'s2':'s1';}" +
  "function _stripChargeSuffix(x){return x;}" +
  "function findActByName_exact(n){return acts.find(a=>a.n===n)||null;}" +
  "function findActByName(n){return null;}" +
  "function findPupilByEmail(e){return pupils.find(p=>normEmail(p.email)===normEmail(e))||null;}\n" + [
    grab("function _halfCoverValues(email,half){", "\r\n}", "_halfCoverValues"),
    grab("function _isOutOfSchool(v){", "\r\n", "_isOutOfSchool"),
    grab("function _actFamily(n){", "\r\n", "_actFamily"),
    grab("function _relatedAct(a,b){", "\r\n", "_relatedAct"),
    grab("function _actYearSet(a){", "\r\n}", "_actYearSet"),
    grab("function _actOpenToYg(a,yg){", "\r\n}", "_actOpenToYg"),
    grab("function _choicesFor(fd,half){", "\r\n}", "_choicesFor"),
    grab("function _resolveChoice(raw){", "\r\n}", "_resolveChoice"),
    grab("function allocPrescribedChoiceScan(half,rows){", "\r\n}", "allocPrescribedChoiceScan"),
    grab("function allocMaskedPlacements(){", "\r\n}", "allocMaskedPlacements")
  ].join("\n") + "\nreturn {_halfCoverValues,_isOutOfSchool,_relatedAct,_actOpenToYg,_choicesFor,allocPrescribedChoiceScan,allocMaskedPlacements};")(
  w.dates, w.ado || {}, w.res || [], w.acts || [], w.fd || [], w.pupils || []);
{
  const dates = [{ full: "12/09/2026", half: "A1" }, { full: "19/09/2026", half: "A1" }, { full: "07/11/2026", half: "A2" }, { full: "14/11/2026", half: "A2" }];
  const acts = [{ n: "Polo", di: [1, 2, 3], cap: 10, yg: "10-13" }, { n: "Bake-Off", di: [1, 2, 3], cap: 16, yg: "10-13" },
                { n: "Bake-Off K", di: [1, 2, 3], cap: 8, yg: "9-12" }, { n: "Golf", di: [2, 3], cap: 5, yg: "9, 10, 11, 12, 13" }];
  // Six Y13, all prescribed in A1 but with A1 choices — the original mistake
  const pupils = [], fd = [], ado = {};
  for (let i = 0; i < 6; i++) {
    const e = "y13_" + i + "@c.com"; pupils.push({ email: e, yg: "Year 13" });
    fd.push({ email: e, s1c1: "Polo", s1c2: "Golf", s1c3: "", c1: "Polo", s2c1: "", s2c2: "", s2c3: "" });
    ado["0|" + e] = "Whole School Walk"; ado["1|" + e] = "Y13 Wellbeing";
  }
  // A Y10 moved by hand from Bake-Off to Bake-Off K on every A1 date (deliberate)
  pupils.push({ email: "y10@c.com", yg: "Year 10" });
  fd.push({ email: "y10@c.com", s1c1: "Bake-Off", c1: "Bake-Off" });
  ado["0|y10@c.com"] = "Bake-Off K"; ado["1|y10@c.com"] = "Bake-Off K";
  const W = V162({ dates, acts, pupils, fd, ado });
  const sc = W.allocPrescribedChoiceScan("A1", fd);
  t("a year group choosing in its prescribed half is caught", sc.wrongYg.length === 1 && sc.wrongYg[0].yg === "Year 13" && sc.wrongYg[0].n === 6);
  t("a hand move within the same family is not mistaken for it", !sc.hidden.has("y10@c.com"));
  t("the other half is not flagged", W.allocPrescribedChoiceScan("A2", fd).wrongYg.length === 0);
  const few = V162({ dates, acts, pupils, fd: fd.slice(0, 4), ado }).allocPrescribedChoiceScan("A1", fd.slice(0, 4));
  t("fewer than five pupils never counts as a whole year group", few.wrongYg.length === 0 && few.hidden.size === 4);
  t("a gap on any date means not covered", W._halfCoverValues("y13_0@c.com", "A2") === null);
  t("cover values returned when every date is set", W._halfCoverValues("y13_0@c.com", "A1").length === 2);
  t("out of school matched whatever the capitals", W._isOutOfSchool("Out Of School") && W._isOutOfSchool(" out of school ") && !W._isOutOfSchool("Out of school trip"));
  t("families: Bake-Off K is related to Bake-Off", W._relatedAct("Bake-Off K", "Bake-Off") && !W._relatedAct("Cookery", "Bake-Off"));
  t("year range 9-12 excludes Year 13", !W._actOpenToYg(acts[2], "Year 13") && W._actOpenToYg(acts[2], "Year 9"));
  t("year list includes Year 13", W._actOpenToYg(acts[3], "Year 13"));
  t("second half reads only second-half choices", W._choicesFor({ s1c1: "Polo", c1: "Polo", s2c1: "" }, "A2").every(x => !x));
  t("first half falls back to the legacy mirror", W._choicesFor({ c1: "Polo" }, "A1")[0] === "Polo");
  // Hidden places
  const res = [{ email: "a@c.com", half: "A2", alloc: "Bake-Off", st: "1ST" }, { email: "b@c.com", half: "A2", alloc: "Bake-Off", st: "1ST" },
               { email: "c@c.com", half: "A2", alloc: "Golf", st: "1ST" }, { email: "d@c.com", half: "A2", alloc: "Golf", st: "2ND" },
               { email: "e@c.com", half: "A2", alloc: "Y11 THINK", st: "CENTRAL" }];
  const ado2 = { "2|a@c.com": "Bake-Off K", "3|a@c.com": "Bake-Off K", "2|b@c.com": "Out of school", "3|b@c.com": "Out Of School",
                 "2|c@c.com": "Polo", "3|c@c.com": "Polo", "3|d@c.com": "Out of school" };
  const M = V162({ dates, acts, res, ado: ado2 }).allocMaskedPlacements();
  const k = e => (M.find(m => m.email === e) || {});
  t("moved within family → related", k("a@c.com").kind === "related" && k("a@c.com").full);
  t("out of school on every date → out", k("b@c.com").kind === "out");
  t("moved to something unrelated → other", k("c@c.com").kind === "other");
  t("hidden on one date only → partial", k("d@c.com").full === false);
  t("central rows are not treated as hidden places", !M.some(m => m.email === "e@c.com"));
}
{
  const eng = grab("function runAllocEngineV12(keep,dry){", "\r\n}\r\n", "runAllocEngineV12");
  t("engine skips a year group choosing in a prescribed half", eng.includes("allocPrescribedChoiceScan(half,remaining)") && eng.includes('centralReason:"prescribed half"'));
  t("engine gives no place to a pupil out of school all half", eng.includes("_cv.every(_isOutOfSchool)") && eng.includes('centralReason:"out of school"'));
  t("second-half demand no longer borrows first-half choices", eng.includes('(p.s2c1||"")') && !eng.includes('(p.s2c1||p.c1||"")'));
  t("demand line lists only activities running that half", eng.includes("capM[k]!==undefined&&v>capM[k]"));
  t("Allocation Report sub-tab wired", has('else if(window._allocSub==="report") renderAllocReport(content);'));
}

// ════════════════════════════════════════════════════════════════════════════
S("v163 — Turning per-date moves into half-term overrides");
{
  // `var` so the v165 block below can reuse this factory rather than duplicating it.
  var CONV = (w) => new Function("dates", "allocDateOverrides", "allocOverrides", "allocRes", "acts", "attendance", "TODAY",
    "function normEmail(e){return(e||'').trim().toLowerCase();}" +
    "function findActByName_exact(n){return acts.find(a=>a.n===n)||null;}" +
    // v165: pin "today" so past/future is deterministic rather than whenever the suite runs.
    "function _todayYmd(){return TODAY;}" +
    "function halfLabel(h){return h;}function logAction(){}function invalidateCaches(){}function saveAll(){}" +
    // v164: record the calls that make a deletion durable, so a regression that drops
    // them fails here instead of silently reappearing on the next cloud load.
    "const queued=[],pushed=[],snaps=[];function takeSnapshot(l){snaps.push(l);}" +
    "function _queueOvrDelete(k){queued.push(k);}function _confirmedOvrDelete(k){pushed.push(k);}" +
    "const SPECIAL_ALLOCS=new Set(['Out of school','Supported Study','Other (see notes)']);\n" + [
      grab("function _isOutOfSchool(v){", "\r\n", "_isOutOfSchool"),
      grab("function _actFamily(n){", "\r\n", "_actFamily"),
      grab("function _relatedAct(a,b){", "\r\n", "_relatedAct"),
      grab("function _sameAllocValue(a,b){", "\r\n}", "_sameAllocValue"),
      grab("function parseDateDmy(", "\r\n}", "parseDateDmy"),
      grab("function _diHasHappened(di,todayYmd){", "\r\n}", "_diHasHappened"),
      grab("function allocRegisterSaysOnDate(email,di){", "\r\n}", "allocRegisterSaysOnDate"),
      grab("function allocConvertibleMoves(){", "\r\n}", "allocConvertibleMoves"),
      grab("function getEffectiveAllocOnDate(ne,di,engMap){", "\r\n}", "getEffectiveAllocOnDate"),
      grab("function buildEngMap(){", "\r\n}", "buildEngMap"),
      grab("function _pastPlan(halves,emails){", "\r\n}", "_pastPlan"),   // v206
      grab("function _keepPast(before){", "\r\n}", "_keepPast"),
      "let _engMapCache=null,_pendingOvrDel={},supaClient=null;const _touchedOvrKeys=new Set();function _savePendingOvrDel(){}function saveLocal(){}function dateOvrWriteMany(r){return Promise.resolve(r.map(()=>true));}",
      grab("function allocApplyConversions(list){", "\r\n}", "allocApplyConversions")
    ].join("\n") + "\nreturn {allocConvertibleMoves,allocApplyConversions,allocOverrides,allocDateOverrides,queued,pushed,snaps,_sameAllocValue,_diHasHappened,allocRegisterSaysOnDate};")(
    w.dates, w.ado, w.ao || {}, w.res, w.acts, w.att || {}, w.today || 20260601);
  const dates = [{ full: "12/09/2026", half: "A1" }, { full: "19/09/2026", half: "A1" }, { full: "03/10/2026", half: "A1" }];
  const acts = [{ n: "Bake-Off", di: [1, 2], cap: 16 }, { n: "Bake-Off K", di: [1, 2], cap: 8 },
                { n: "Clay shooting", di: [1, 2], cap: 12 }, { n: "The Play", di: [1], cap: 20 }];
  const res = [
    { email: "a@c.com", half: "A1", alloc: "Bake-Off", st: "1ST" },   // moved every date → Clay shooting
    { email: "b@c.com", half: "A1", alloc: "Bake-Off", st: "1ST" },   // moved within the family
    { email: "c@c.com", half: "A1", alloc: "Bake-Off", st: "1ST" },   // out of school all half
    { email: "d@c.com", half: "A1", alloc: "Bake-Off", st: "1ST" },   // two different targets
    { email: "e@c.com", half: "A1", alloc: "Bake-Off", st: "1ST" },   // target doesn't run on every date
    { email: "f@c.com", half: "A1", alloc: "Bake-Off", st: "1ST" },   // moved on one date only
    { email: "g@c.com", half: "A1", alloc: "Y11 THINK", st: "CENTRAL" },
    { email: "h@c.com", half: "A1", alloc: "Clay shooting", st: "OVERRIDE", isOverride: true }
  ];
  const ado = { "1|a@c.com": "Clay shooting", "2|a@c.com": "Clay shooting",
                "1|b@c.com": "Bake-Off K", "2|b@c.com": "Bake-Off K",
                "1|c@c.com": "Out of school", "2|c@c.com": "Out Of School",
                "1|d@c.com": "Clay shooting", "2|d@c.com": "The Play",
                "1|e@c.com": "The Play", "2|e@c.com": "The Play",
                "1|f@c.com": "Clay shooting", "0|c@c.com": "Whole School Walk" };
  const W = CONV({ dates, acts, res, ado });
  const all = W.allocConvertibleMoves();
  const g = e => all.find(m => m.email === e);
  t("a move repeated on every date is offered", g("a@c.com").canConvert && g("a@c.com").to === "Clay shooting");
  t("a family move is offered but marked as such", g("b@c.com").canConvert && g("b@c.com").kind === "related");
  t("out of school all half is its own group", g("c@c.com").kind === "out" && g("c@c.com").canConvert);
  t("different targets on different dates can't be converted", g("d@c.com").canConvert === false);
  t("a target that doesn't run on every date can't be converted", g("e@c.com").canConvert === false);
  t("a one-off date is left alone", !g("f@c.com"));
  t("central rows are not offered", !g("g@c.com"));
  t("existing half-term overrides are not offered", !g("h@c.com"));
  const n = W.allocApplyConversions(all.filter(m => m.canConvert && m.kind !== "related"));
  t("only the ticked ones are applied", n === 2);
  t("half-term override written", W.allocOverrides.a1["a@c.com"] === "Clay shooting" && W.allocOverrides.a1["c@c.com"] === "Out of school");
  t("the per-date rows it replaces are removed", !W.allocDateOverrides["1|a@c.com"] && !W.allocDateOverrides["2|a@c.com"]);
  t("unrelated per-date rows are kept", W.allocDateOverrides["0|c@c.com"] === "Whole School Walk");
  t("family moves left untouched when not ticked", W.allocDateOverrides["1|b@c.com"] === "Bake-Off K" && !(W.allocOverrides.a1 || {})["b@c.com"]);
  t("a restore point is taken first", W.snaps.length === 1);
  // ── v164: the deletion must reach the cloud, not just memory ──────────────
  t("each removed per-date row is journalled for durable deletion",
    W.queued.length === 4 && W.queued.includes("1|a@c.com") && W.queued.includes("2|a@c.com")
      && W.queued.includes("1|c@c.com") && W.queued.includes("2|c@c.com"), W.queued.join(","));
  t("each removed per-date row is pushed to the cloud",
    W.pushed.slice().sort().join(",") === W.queued.slice().sort().join(","), W.pushed.join(","));
  t("rows left in place are not journalled for deletion", !W.queued.includes("0|c@c.com"));
  t("value compare ignores case and padding",
    W._sameAllocValue("Out Of School", " out of school ") && !W._sameAllocValue("Bake-Off", "Bake-Off K"));
  {
    // A pupil whose per-date rows spell it "Out Of School" while the tool canonicalises
    // the target to "Out of school" — v163 left every row behind and offered them forever.
    const W2 = CONV({ dates, acts,
      res: [{ email: "z@c.com", half: "A1", alloc: "Bake-Off", st: "1ST" }],
      ado: { "1|z@c.com": "Out Of School", "2|z@c.com": "out of school" } });
    const m = W2.allocConvertibleMoves();
    t("mixed capitalisation still reads as one target", m.length === 1 && m[0].canConvert);
    const applied = W2.allocApplyConversions(m);
    t("mixed-capitalisation rows are actually removed",
      applied === 1 && W2.allocDateOverrides["1|z@c.com"] === undefined
        && W2.allocDateOverrides["2|z@c.com"] === undefined);
    t("and their deletions are journalled too", W2.queued.length === 2 && W2.pushed.length === 2);
  }
  {
    // A list that is non-empty but has nothing convertible must not burn a snapshot
    // slot: ten slots is the whole restore history, and repeated clicking evicted it.
    const W3 = CONV({ dates, acts,
      res: [{ email: "d@c.com", half: "A1", alloc: "Bake-Off", st: "1ST" }],
      ado: { "1|d@c.com": "Clay shooting", "2|d@c.com": "The Play" } });
    const only = W3.allocConvertibleMoves();
    t("the no-op case really is non-empty and unconvertible",
      only.length === 1 && only[0].canConvert === false);
    t("a conversion with nothing convertible takes no snapshot",
      W3.allocApplyConversions(only) === 0 && W3.snaps.length === 0);
  }
}

// ════════════════════════════════════════════════════════════════════════════
S("v165 — Past Saturdays are history, not plan");
{
  const dates = [{ full: "12/09/2026", half: "A1" }, { full: "19/09/2026", half: "A1" },
                 { full: "03/10/2026", half: "A1" }, { full: "10/10/2026", half: "A1" }];
  const acts = [{ n: "Bake-Off", di: [1, 2, 3], cap: 16 }, { n: "Bake-Off W", di: [1, 2, 3], cap: 8 },
                { n: "Cookery", di: [1, 2, 3], cap: 12 }, { n: "Polo", di: [1, 2, 3], cap: 14 }];
  const TODAY = 20260927;              // 12/09 and 19/09 are past; 03/10 and 10/10 are not
  // The real-world shape this was built for: one past Saturday spent on a different
  // activity, with the dates still to come settled on one. Names and addresses here are
  // invented — this file is in a public repository.
  const abbie = {
    dates, acts, today: TODAY,
    res: [{ email: "abbie@c.com", half: "A1", alloc: "Polo", st: "3RD" }],
    ado: { "1|abbie@c.com": "Cookery", "2|abbie@c.com": "Bake-Off W", "3|abbie@c.com": "Bake-Off W" },
    att: { "1|Cookery|abbie@c.com": { a: "present", b: "present" } }
  };
  const W = CONV(abbie);
  const m = W.allocConvertibleMoves();
  t("a differing past date no longer blocks the conversion", m.length === 1 && m[0].canConvert === true);
  t("the target comes from the dates still to come", m[0].to === "Bake-Off W");
  t("only future dates are listed for rewriting", JSON.stringify(m[0].dis) === "[2,3]");
  t("the past date is reported as kept", m[0].past.length === 1 && m[0].past[0].di === 1 && m[0].past[0].was === "Cookery");
  t("and the register for it is surfaced", m[0].past[0].register && m[0].past[0].register.act === "Cookery");
  W.allocApplyConversions(m);
  t("the past per-date entry survives the conversion", W.allocDateOverrides["1|abbie@c.com"] === "Cookery");
  t("the future ones are removed", W.allocDateOverrides["2|abbie@c.com"] === undefined && W.allocDateOverrides["3|abbie@c.com"] === undefined);
  t("no deletion is sent for the past date", !W.queued.includes("1|abbie@c.com") && W.queued.length === 2);
  t("the half-term override covers the rest of the half", W.allocOverrides.a1["abbie@c.com"] === "Bake-Off W");
  {
    // The harder shape: the past date names the SAME activity as the dates to come, so only
    // the "future dates only" rule keeps it — the value check can't tell them apart.
    const W5 = CONV({ dates, acts, today: TODAY,
      res: [{ email: "em@c.com", half: "A1", alloc: "Bake-Off", st: "1ST" }],
      ado: { "1|em@c.com": "Cookery", "2|em@c.com": "Cookery", "3|em@c.com": "Cookery" },
      att: { "1|Cookery|em@c.com": { a: "present", b: "" } } });
    const m5 = W5.allocConvertibleMoves();
    t("a past date matching the target is still kept", m5[0].canConvert && JSON.stringify(m5[0].dis) === "[2,3]");
    W5.allocApplyConversions(m5);
    t("and is not deleted even though its value matches", W5.allocDateOverrides["1|em@c.com"] === "Cookery");
    t("nor is a deletion sent for it", !W5.queued.includes("1|em@c.com") && W5.queued.length === 2);
  }
  {
    // Every date already gone: nothing left to free, so don't offer it at all.
    const W2 = CONV({ dates, acts, today: 20261101,
      res: [{ email: "p@c.com", half: "A1", alloc: "Polo", st: "1ST" }],
      ado: { "1|p@c.com": "Cookery", "2|p@c.com": "Cookery", "3|p@c.com": "Cookery" } });
    const m2 = W2.allocConvertibleMoves();
    t("a half-term that is entirely past is not offered", m2.length === 1 && m2[0].canConvert === false);
    t("and says why", /already happened/.test(m2[0].reason));
    t("applying it changes nothing", W2.allocApplyConversions(m2) === 0 && W2.allocDateOverrides["1|p@c.com"] === "Cookery");
  }
  {
    // Disagreement among the REMAINING dates is still a judgement call.
    const W3 = CONV({ dates, acts, today: TODAY,
      res: [{ email: "q@c.com", half: "A1", alloc: "Bake-Off", st: "1ST" }],
      ado: { "1|q@c.com": "Cookery", "2|q@c.com": "Cookery", "3|q@c.com": "Bake-Off W" } });
    const m3 = W3.allocConvertibleMoves();
    t("future dates disagreeing still needs a look", m3[0].canConvert === false);
    t("and says so about the dates to come", /still to come/.test(m3[0].reason));
  }
  {
    const W4 = CONV(abbie);
    t("a past date is recognised as past", W4._diHasHappened(1, TODAY) === true);
    t("a future date is not", W4._diHasHappened(2, TODAY) === false);
    t("the register lookup finds the mark whatever the allocation says",
      W4.allocRegisterSaysOnDate("ABBIE@c.com ", 1).act === "Cookery");
    t("and returns nothing for a date with no mark", W4.allocRegisterSaysOnDate("abbie@c.com", 2) === null);
    t("a blank mark is not treated as a register entry",
      CONV({ dates, acts, today: TODAY, res: [], ado: {}, att: { "1|Cookery|z@c.com": { a: "", b: "" } } })
        .allocRegisterSaysOnDate("z@c.com", 1) === null);
  }
}
{
  // Billing accuracy: a mark taken against a different activity from the allocation.
  const MM = (w) => new Function("dates", "acts", "attendance", "allocDateOverrides", "allocOverrides", "allocRes", "TODAY",
    "function normEmail(e){return(e||'').trim().toLowerCase();}function _todayYmd(){return TODAY;}" +
    "function findActByName_exact(n){return acts.find(a=>a.n===n)||null;}let _engMapCache=null;\n" + [
      grab("function parseDateDmy(", "\r\n}", "parseDateDmy"),
      grab("function _sameAllocValue(a,b){", "\r\n}", "_sameAllocValue"),
      grab("function _diHasHappened(di,todayYmd){", "\r\n}", "_diHasHappened"),
      grab("function getEffectiveAllocOnDate(ne,di,engMap){", "\r\n}", "getEffectiveAllocOnDate"),
      grab("function buildEngMap(){", "\r\n}", "buildEngMap"),
      "function isSplitAct(a){return a&&a.sessA!==a.sessB;}",
      grab("function allocHistoryMismatches(todayYmd){", "\r\n}", "allocHistoryMismatches")
    ].join("\n") + "\nreturn allocHistoryMismatches;")(
    w.dates, w.acts, w.att, w.ado || {}, w.ao || {}, w.res || [], w.today)();
  const dates = [{ full: "19/09/2026", half: "A1" }, { full: "03/10/2026", half: "A1" }];
  const acts = [{ n: "Polo", di: [0, 1], cap: 14, cost: "50", sessA: "Polo", sessB: "Polo" },
                { n: "Cookery", di: [0, 1], cap: 12, cost: "FOC", sessA: "Cookery", sessB: "Cookery" },
                { n: "Pickle Ball then Self Defence", di: [0, 1], cap: 20, cost: "FOC",
                  sessA: "Pickle Ball", sessB: "Self Defence" }];
  const run = MM({ dates, acts, today: 20260927,
    res: [{ email: "a@c.com", half: "A1", alloc: "Polo", st: "1ST" },
          { email: "b@c.com", half: "A1", alloc: "Pickle Ball then Self Defence", st: "1ST" },
          { email: "c@c.com", half: "A1", alloc: "Polo", st: "1ST" }],
    att: { "0|Cookery|a@c.com": { a: "present", b: "" },           // real mismatch, paid activity
           "0|Pickle Ball|b@c.com": { a: "present", b: "" },        // component register — benign
           "0|Polo|c@c.com": { a: "present", b: "" },               // matches
           "1|Cookery|a@c.com": { a: "present", b: "" } } });       // future date — out of scope
  const real = run.filter(x => !x.benign), benign = run.filter(x => x.benign);
  t("a mark on a different activity is reported", real.length === 1 && real[0].ne === "a@c.com" && real[0].markedOn === "Cookery");
  t("it names what they were allocated to", real[0].allocatedTo === "Polo");
  t("a paid activity is flagged as such", real[0].paid === true);
  t("a component register is separated out as benign", benign.length === 1 && benign[0].ne === "b@c.com");
  t("a matching mark is not reported", !run.some(x => x.ne === "c@c.com"));
  t("a future date is out of scope", !run.some(x => x.di === 1));
}

// ════════════════════════════════════════════════════════════════════════════
S("v167 — Allocation priority: timestamps, fairness, repeats, override reasons");
// The whole engine, extracted from the shipped HTML. Only UI and persistence are stubbed.
// `var` so the real-data section below can run the same engine over the backup.
var ENG_SRC = [
  grab("function normEmail(e){", "\r\n", "normEmail"),
  grab("function parseDateDmy(", "\r\n}", "parseDateDmy"),
  grab("function _formTimestampMs(s){", "\r\n}", "_formTimestampMs"),
  grab("function sortedDateIndices(){", "\r\n}", "sortedDateIndices"),
  grab("function _termOfHalf(half){", "\r\n", "_termOfHalf"),
  grab("function _termsPresent(){", "\r\n}", "_termsPresent"),
  grab("function allocTerm(){", "\r\n}", "allocTerm"),
  grab("function _formHalves(){", "\r\n}", "_formHalves"),
  grab("function _formSlot(half){", "\r\n", "_formSlot"),
  grab("function _h1(){", "\r\n", "_h1"),
  grab("function _h2(){", "\r\n", "_h2"),
  grab("function displayYg(", "\r\n}", "displayYg"),
  grab("function _stripChargeSuffix(s){", "\r\n}", "_stripChargeSuffix"),
  grab("function findActByName(name){", "\r\n}", "findActByName"),
  grab("function getEffectiveAllocOnDate(ne,di,engMap){", "\r\n}", "getEffectiveAllocOnDate"),
  grab("function _halfCoverValues(email,half){", "\r\n}", "_halfCoverValues"),
  grab("function _isOutOfSchool(v){", "\r\n", "_isOutOfSchool"),
  grab("function _actFamily(n){", "\r\n", "_actFamily"),
  grab("function _relatedAct(a,b){", "\r\n", "_relatedAct"),
  grab("function _actYearSet(a){", "\r\n}", "_actYearSet"),
  grab("function _actOpenToYg(a,yg){", "\r\n}", "_actOpenToYg"),
  grab("function _choicesFor(fd,half){", "\r\n}", "_choicesFor"),
  grab("function _rowChoices(row,half){", "\r\n}", "_rowChoices"), grab("function halvesInOrder(){", "\r\n", "halvesInOrder"),
  grab("function _resolveChoice(raw){", "\r\n}", "_resolveChoice"),
  grab("function allocPrescribedChoiceScan(half,rows){", "\r\n}", "allocPrescribedChoiceScan"),
  grab("function _centralCoverFor(email,half){", "\r\n}", "_centralCoverFor"),
  grab("const OVR_REASONS={", "\r\n};", "OVR_REASONS"),
  grab("function _halfOverrideKey(half,ne){", "\r\n}", "_halfOverrideKey"),
  grab("function allocOverrideReason(half,email){", "\r\n}", "allocOverrideReason"),
  grab("function setAllocOverrideReason(half,email,why){", "\r\n}", "setAllocOverrideReason"),
  grab("function clearHalfOverride(half,email){", "\r\n}", "clearHalfOverride"),
  grab("function overrideWantsReason(half,email){", "\r\n}", "overrideWantsReason"),
  grab("function allocPriorHalves(fd,half,runRows,engMap){", "\r\n}", "allocPriorHalves"), grab("function _samePair(a,b){", "\r\n", "_samePair"),
  grab("function _allocBeats(s,h,a){", "\r\n}", "_allocBeats"),
  grab("function _preRunBackup(){", "\r\n}", "_preRunBackup"),
  // v206: places are protected
  grab("function buildEngMap(){", "\r\n}", "buildEngMap"),
  grab("function _halfDiFor(half){", "\r\n}", "_halfDiFor"),   // v208: the shared count
  grab("function getAllAllocEmails(){", "\r\n}", "getAllAllocEmails"),
  grab("function _countsOnDate(ne,di){", "\r\n", "_countsOnDate"),
  grab("function getCountPerActDate(){", "\r\n}", "getCountPerActDate"),
  grab("function _capDates(half){", "\r\n}", "_capDates"),
  grab("function busiestDayCounts(half,counts){", "\r\n}", "busiestDayCounts"),
  grab("function confirmIfFull(name,half,email){", "\r\n}", "confirmIfFull"),
  grab("function allocCountsOnDates(diList){", "\r\n}", "allocCountsOnDates"),
  grab("function _diHasHappened(di,todayYmd){", "\r\n}", "_diHasHappened"),
  grab("function _halfStarted(half,todayYmd){", "\r\n}", "_halfStarted"),
  grab("function _canKeepPlace(r,half,anyChoice){", "\r\n}", "_canKeepPlace"),
  grab("function _pastPlan(halves,emails){", "\r\n}", "_pastPlan"),
  grab("function _keepPast(before){", "\r\n}", "_keepPast"),
  grab("function allocReallocateMoves(){", "\r\n}", "allocReallocateMoves"),
  grab("let _allocLastRun=null;", "\r\n}", "_allocRunSummary"),
  // v207: Move a pupil
  grab("function _sameAllocValue(a,b){", "\r\n}", "_sameAllocValue"),
  grab("function allocRegisterSaysOnDate(email,di){", "\r\n}", "allocRegisterSaysOnDate"),
  grab("const _MOVE_SPECIALS=[", "];", "_MOVE_SPECIALS"),
  grab("function _moveDates(scope){", "\r\n}", "_moveDates"),
  grab("function _moveRunsOn(to,di){", "\r\n}", "_moveRunsOn"),
  grab("function pupilMovePlan(email,scope,to,ticks){", "\r\n}", "pupilMovePlan"),
  grab("function applyPupilMove(plan){", "\r\n}", "applyPupilMove"),
  // v211: their names
  grab("function _leaverRecord(ne){", "\r\n}", "_leaverRecord"),
  grab("function findPupilOrLeaver(email){", "\r\n", "findPupilOrLeaver"),
  grab("function _leaverLabel(ne){", "\r\n", "_leaverLabel"),
  grab("function rememberLeavers(list){", "\r\n}", "rememberLeavers"),
  grab("function unnamedLeavers(){", "\r\n}", "unnamedLeavers"),
  grab("function nameLeaversFrom(list){", "\r\n}", "nameLeaversFrom"),
  grab("function leaversOnDates(dis){", "\r\n}", "leaversOnDates"),
  grab("function getAtt(key){", "\r\n}", "getAtt"),
  grab("function getPupilsOnActDate(", "\r\n}", "getPupilsOnActDate"),
  grab("function ygRank(yg){", "\r\n}", "ygRank"),
  grab("function cmpPupilYgSurname(", "\r\n}", "cmpPupilYgSurname"),
  // v212: steps and downloads
  ...["unknownChoiceNames(){", "pupilsWithoutPlace(){", "allocStepNotes(){", "saturdayRows(list,dis){", "choiceRows(list){", "attendanceRows(list,dis,cache){", "responseRows(){",
    "letterRows(people,dis,placeOf){", "parseSheetText(raw){", "_excelDate(v){", "readSheet(rows){", "planResponses(R,opts){", "applyResponses(P){", "planDateSheet(R,opts){", "saveDateBatch(list,done){",
    "_pdiMatchDate(header){", "_pdiDesignation(cell){", "applyRememberedNameFixes(rows){", "_nameFixes(){", "normaliseHouse(raw){", "registerActNames(di){", "pupilsMissingChoices(){", "buildAllocCache(emails,diList){", "getPupilHalfInfo(ne,half,engMap){", "formatPupilHalfDisplay(info,halfOvr){",
    "resolveFormPupil(submitted,ix){", "unresolvedResponses(){", "_familyEmailIndex(){", "_pupilFamilyEmails(p){", "_pcIsFamily(rel){"].map(f => grab("function " + f, "\r\n}", f)),
  grab("async function saveUpload(R,P){", "\r\n}", "saveUpload"), grab("const UPLOAD_SLOTS=", "\r\n", "UPLOAD_SLOTS"), grab("function _pdiLooksLikeDate(s){", "\r\n", "_pdiLooksLikeDate"), grab("const _nOf=", "\r\n", "_nOf"), grab("function csvCell(v){", "\r\n", "csvCell"), grab("const PC_NON_FAMILY=", "\r\n", "PC_NON_FAMILY"), grab("const SPECIAL_ALLOCS=", "\r\n", "SPECIAL_ALLOCS"),
  // v210: pupils who have left
  grab("function _leaverKeeps(ne,di){", "\r\n", "_leaverKeeps"),
  grab("function leaversWithEntries(){", "\r\n}", "leaversWithEntries"),
  grab("function clearFutureEntries(emails){", "\r\n}", "clearFutureEntries"),
  // v209: undo
  grab("function _saveDateEntries(ne,want){", "\r\n}", "_saveDateEntries"),
  grab("let _undoList=[];", ";", "_undoList"),
  grab("function _pupilState(ne){", "\r\n}", "_pupilState"),
  grab("const _undoSig=", ";\r\n", "_undoSig"),
  grab("function _noteUndo(ne,what,before){", "\r\n}", "_noteUndo"),
  grab("function _canUndo(u){", "\r\n", "_canUndo"),
  grab("function undoChange(u){", "\r\n}", "undoChange"),
  grab("function _undoName(ne){", "\r\n", "_undoName"),
  grab("function pupilMoveNotes(plan,counts){", "\r\n}", "pupilMoveNotes"),
  grab("function runAllocEngineV12(keep,dry){", "\r\n}\r\n", "runAllocEngineV12")
].join("\n");
var ENG = (w) => new Function("W", `
  let acts=W.acts,pupils=W.pupils||[],dates=W.dates,formData=W.fd,allocOverrides=W.ao||{},
      allocDateOverrides=W.ado||{},allocHistory=W.hist||[],allocRes=W.res||[],
      waitingList={},allocLog=[],_findActFuzzyCache=null,_engMapCache=null;
  const reruns=[],actions=[];let leavers=W.leavers||{};const emptied=[];function _allowEmptySave(k){emptied.push(k);}
  const _actMap=new Map();acts.forEach(a=>_actMap.set(a.n,a));        // last wins, as _actCache does
  function findActByName_exact(n){return _actMap.get(n)||null;}
  function findPupilByEmail(e){return pupils.find(p=>normEmail(p.email)===normEmail(e))||null;}
  function halfLabel(h){return (W.labels||{})[h]||h;}
  function autoLinkFormEmails(){return {linked:0,pending:0};}
  function logAction(a,d){actions.push(a+" "+d);}
  function takeSnapshot(l){return W.onSnap?W.onSnap(l,allocRes):undefined;} function saveAll(){} function invalidateCaches(){_engMapCache=null;_allAllocEmailsCache=null;}
  let _halfDiMemo=null,_halfDiMemoSrc=null,_halfDiMemoLen=-1,_allAllocEmailsCache=null;const HALF_TERMS=["A1","A2","Sp1","Sp2","S1","S2"],asked=[];
  function confirm(m){asked.push(m);return !!W.confirmOk;} function toast(){}
  function autoRealloc(m){reruns.push(m);}
  // v206: "today" is before every date unless a test says otherwise; per-date writes are recorded.
  function _todayYmd(){return W.today||20000101;} function saveLocal(){} function updateSyncBadge(){}
  let _lastUserActivity=0,_autosnapDirty=false;const attendance=W.att||{},consentMap=W.consent||{},gone=[];
  let _upload=null,_lastUpload=null,midSave=null;const window={scrollTo(){}};function _redrawAlloc(){} async function snapshotBeforeAction(){if(midSave)midSave({acts,pupils,formData,allocDateOverrides});return !W.noBackup;}
  function _updateUndoBtn(){} function _queueOvrDelete(k){gone.push(k);} function _confirmedOvrDelete(){return Promise.resolve(true);}
  let _pendingOvrDel=W.pendingDel||{},syncStatus="",supaClient=W.online?{}:null;const _touchedOvrKeys=new Set(),sent=[];
  function _savePendingOvrDel(){} function dateOvrWriteMany(rows){sent.push(...rows);return Promise.resolve(rows.map(()=>true));}
  ${ENG_SRC}
  return {run(){runAllocEngineV12();return {res:allocRes,log:allocLog,wl:waitingList};},
    go(keep){runAllocEngineV12(keep);return {res:allocRes,log:allocLog,wl:waitingList,run:_allocLastRun};},
    leavers,emptied,find:findPupilOrLeaver,roster:findPupilByEmail,label:_leaverLabel,remember:rememberLeavers,unnamed:unnamedLeavers,nameFrom:nameLeaversFrom,leftOn:leaversOnDates,onDate:getPupilsOnActDate,
    U:{text:parseSheetText,xl:_excelDate,read:readSheet,plan:planResponses,put:applyResponses,dates:planDateSheet,async save(rows,o,mid){_upload=Object.assign({rows,name:"f.csv"},o);const R=readSheet(rows),P=R.kind==="dates"?planDateSheet(R,_upload):planResponses(R,_upload);midSave=mid||null;return saveUpload(R,P);},undo(){return _lastUpload.undo();},get last(){return _lastUpload;}},
    S:{names:unknownChoiceNames,noPlace:pupilsWithoutPlace,notes:allocStepNotes,sat:saturdayRows,choice:choiceRows,att:attendanceRows,resp:responseRows,letter:letterRows,regs:registerActNames,missing:pupilsMissingChoices,cell:csvCell},
    left:leaversWithEntries,clearLeft:clearFutureEntries,get forms(){return formData;},get wait(){return waitingList;},att:attendance,
    undo:undoChange,canUndo:_canUndo,state:_pupilState,note:_noteUndo,get undos(){return _undoList;},
    fresh(){_engMapCache=null;_allAllocEmailsCache=null;},busy:busiestDayCounts,perDay:getCountPerActDate,onDates:allocCountsOnDates,ifFull:confirmIfFull,asked,
    plan2:pupilMovePlan,apply:applyPupilMove,notes:pupilMoveNotes,gone,get pendingDel(){return _pendingOvrDel;},
    moves:allocReallocateMoves,summary:_allocRunSummary,plan:_pastPlan,pin:_keepPast,sent,get res(){return allocRes;},get ado(){return allocDateOverrides;},
    on(ne,di){_engMapCache=null;return getEffectiveAllocOnDate(ne,di,buildEngMap());},
    get ao(){return allocOverrides;},reruns,actions,_formTimestampMs,_allocBeats,allocPriorHalves,
    allocOverrideReason,setAllocOverrideReason,clearHalfOverride,overrideWantsReason,_halfOverrideKey};`)(w);
{
  // Synthetic worlds only. Every name and address below is invented (public repository).
  const D = [{ full: "05/09/2026", half: "A1" }, { full: "12/09/2026", half: "A1" },
             { full: "07/11/2026", half: "A2" }, { full: "14/11/2026", half: "A2" }];
  const act = (n, cap, di) => ({ n, cap, di: di || [0, 1, 2, 3] });
  const resp = (email, ts, a1, a2) => { a1 = a1 || []; a2 = a2 || [];
    return { email, timestamp: ts, s1c1: a1[0] || "", s1c2: a1[1] || "", s1c3: a1[2] || "",
      c1: a1[0] || "", c2: a1[1] || "", c3: a1[2] || "", s2c1: a2[0] || "", s2c2: a2[1] || "", s2c3: a2[2] || "" }; };
  const row = (out, email, half) => out.res.find(r => ne(r.email) === email && r.half === half) || {};
  const ts = n => "0" + n + "/09/2026 09:00:00";           // day n of September, UK order

  // ── Fix 1: timestamps are read day-first ──────────────────────────────────
  const E0 = ENG({ acts: [], dates: D, fd: [] });
  const ms = E0._formTimestampMs;
  t("16/06 08:00 sorts before 07/09 09:00", ms("16/06/2026 08:00:00") < ms("07/09/2026 09:00:00"));
  t("13/06 sorts before 14/06", ms("13/06/2026 10:00:00") < ms("14/06/2026 10:00:00"));
  t("time of day counts", ms("06/09/2026 11:22:06") < ms("06/09/2026 18:03:52"));
  t("an unreadable timestamp is null, not zero", ms("") === null && ms("soon") === null && ms(undefined) === null);
  t("an impossible month is refused", ms("12/13/2026 09:00:00") === null);
  {
    // 02/09 (2 Sept) and 08/03 (8 March): read US-style they swap order. One Golf place.
    const out = ENG({ dates: D, acts: [act("Golf", 1), act("Chess", 9)], fd: [
      resp("sept@c.com", "02/09/2026 09:00:00", ["Golf", "Chess"]),
      resp("march@c.com", "08/03/2026 09:00:00", ["Golf", "Chess"])] }).run();
    t("the earlier response (8 March) gets the place", row(out, "march@c.com", "A1").alloc === "Golf");
    const out2 = ENG({ dates: D, acts: [act("Golf", 1), act("Chess", 9)], fd: [
      resp("junk@c.com", "not a date", ["Golf", "Chess"]),
      resp("real@c.com", "20/09/2026 09:00:00", ["Golf", "Chess"])] }).run();
    t("an unreadable timestamp goes last, not first", row(out2, "real@c.com", "A1").alloc === "Golf"
      && row(out2, "junk@c.com", "A1").alloc === "Chess");
    t("no response scores 0 or NaN", out2.res.every(r => r.tsScore > 0 && Number.isFinite(r.tsScore)));
  }

  // ── Fix 2: priority from what each pupil actually had this year ──────────
  {
    const acts = [act("Golf", 1), act("Chess", 9), act("Cookery", 9), act("Bake-Off", 1), act("Bake-Off K", 9, [0, 1])];
    const fd = [
      resp("gina@c.com", ts(1), ["Golf", "Chess"], ["Cookery"]),       // gets Golf in A1
      resp("yuri@c.com", ts(3), ["Golf", "Chess"], ["Golf", "Chess"]), // misses Golf in A1
      resp("zoe@c.com", ts(2), ["Cookery"], ["Golf", "Chess"]),        // earlier than Yuri, had her 1st
      resp("wes@c.com", ts(1), ["Bake-Off"], ["Chess"]),               // takes the one Bake-Off place
      resp("xan@c.com", ts(4), ["Bake-Off", "Cookery"], ["Chess"])     // Cookery by engine, Bake-Off K per date
    ];
    const ado = { "0|xan@c.com": "Bake-Off K", "1|xan@c.com": "Bake-Off K" };
    const out = ENG({ dates: D, acts, fd, ado }).run();
    t("missing a 1st choice in A1 moves a pupil up in A2", row(out, "yuri@c.com", "A2").alloc === "Golf"
      && row(out, "zoe@c.com", "A2").alloc === "Chess");
    t("and the log says which half they missed", out.log.some(l => l.includes("yuri@c.com → Golf") && l.includes("missed 1st choice in A1")));
    t("a per-date move within the family counts as having had it (Bake-Off K for Bake-Off)",
      row(out, "xan@c.com", "A1").lvl === 2 && row(out, "xan@c.com", "A2").disappointmentCount === 0);
    t("the first half has no earlier half to boost from", out.res.filter(r => r.half === "A1").every(r => !r.disappointmentCount));
    t("allocHistory is no longer read", (() => {
      const o2 = ENG({ dates: D, acts, fd, ado, hist: [{ email: "zoe@c.com", activity: "Golf", choiceIndex: 2 }] }).run();
      return JSON.stringify(o2.res.map(r => r.alloc)) === JSON.stringify(out.res.map(r => r.alloc));
    })());
    // Out of school on every A1 date: a central placement never counts as missing out.
    const out3 = ENG({ dates: D, acts, fd: [resp("olly@c.com", ts(1), ["Golf"], ["Chess"])],
      ado: { "0|olly@c.com": "Out of school", "1|olly@c.com": "Out of school" } }).run();
    t("a central placement never counts as a miss", row(out3, "olly@c.com", "A1").st === "CENTRAL"
      && row(out3, "olly@c.com", "A2").disappointmentCount === 0);
    const out4 = ENG({ dates: D, acts, fd: [resp("quilla@c.com", ts(1), [], ["Chess"])] }).run();
    t("no choice made for a half is neutral", row(out4, "quilla@c.com", "A2").disappointmentCount === 0);
  }

  // ── Fix 3: override reasons ───────────────────────────────────────────────
  {
    const acts = [act("Golf", 9), act("Chess", 9)];
    const fd = [resp("vic@c.com", ts(1), ["Chess"], ["Golf"])];
    const mk = reason => {
      const ao = { a1: { "vic@c.com": "Golf" } };
      if (reason) ao._reason = { a1: { "vic@c.com": { to: "Golf", why: reason } } };
      return ENG({ dates: D, acts, fd: JSON.parse(JSON.stringify(fd)), ao });
    };
    t("an override with no reason is neutral (existing overrides keep their meaning)", row(mk("").run(), "vic@c.com", "A2").disappointmentCount === 0);
    t("'Swapped after missing out' boosts the next half", row(mk("missed").run(), "vic@c.com", "A2").disappointmentCount === 1);
    t("'Changed first choice' does not", row(mk("changed").run(), "vic@c.com", "A2").disappointmentCount === 0);
    t("'School decision' does not", row(mk("school").run(), "vic@c.com", "A2").disappointmentCount === 0);
    t("the reason shows in the engine log", mk("missed").run().log.some(l => l.includes("OVERRIDE: vic@c.com → Golf [Swapped after missing out]")));
    const W = mk("missed");
    W.ao.a1["vic@c.com"] = "Chess";
    t("a reason stops applying when the override is changed by any route", W.allocOverrideReason("A1", "vic@c.com") === "");
    const W2 = ENG({ dates: D, acts, fd, ao: { a1: { "Vic@C.com": "Golf" } } });
    W2.setAllocOverrideReason("A1", "vic@c.com", "changed");
    t("a reason finds an override stored in mixed case", W2.allocOverrideReason("a1", " VIC@c.com") === "changed");
    W2.setAllocOverrideReason("A1", "vic@c.com", "bogus");
    t("an unknown reason clears it rather than storing junk", W2.allocOverrideReason("A1", "vic@c.com") === "");
    const W3 = ENG({ dates: D, acts, fd, ao: {} });
    W3.setAllocOverrideReason("A1", "vic@c.com", "missed");
    t("no reason is stored without an override", !W3.ao._reason || !W3.ao._reason.a1 || !W3.ao._reason.a1["vic@c.com"]);
    const W4 = ENG({ dates: D, acts, fd, ao: { a1: { "vic@c.com": "Golf", "out@c.com": "Out of school", "un@c.com": "__UNASSIGNED__" } } });
    t("a reason is asked for when a chooser is put on a real activity", W4.overrideWantsReason("A1", "vic@c.com"));
    t("not for Out of school", !W4.overrideWantsReason("A1", "out@c.com"));
    t("not for Unassigned", !W4.overrideWantsReason("A1", "un@c.com"));
    t("not for a pupil with no override", !W4.overrideWantsReason("A2", "vic@c.com"));
    const rs = mk("missed").run();
    t("the _reason store is never mistaken for a half's overrides", rs.res.filter(r => r.isOverride).length === 1);
    t("both override dropdowns ask for a reason", (src.match(/askOverrideReason\((half|r\.half),ne\)/g) || []).length === 2);
    t("a changed override drops its old reason, in both dropdowns",
      has('setAllocOverrideReason(half,ne,"");   // v167: a new value needs its own reason')
      && has('setAllocOverrideReason(r.half,ne,"");   // v167: a new value needs its own reason'));
  }
  {
    // The reason moves with the override when a response is linked to a pupil.
    const ao = { a1: { "old@gmail.com": "Golf" }, _reason: { a1: { "old@gmail.com": { to: "Golf", why: "missed" } } } };
    new Function("attendance", "allocOverrides", "allocDateOverrides", "normEmail", "HALF_TERMS", "_touchedOvrKeys",
      "dateOvrUpsert", "_queueOvrDelete",
      grab("function _migrateRecordsToPupil(fromEmail,toEmail){", "\r\n}", "_migrateRecordsToPupil") + "\nreturn _migrateRecordsToPupil;")(
      {}, ao, {}, ne, ["A1"], new Set(), () => Promise.resolve(true), () => {})("old@gmail.com", "new@c.com");
    t("a reason moves with its override to the school address",
      ao._reason.a1["new@c.com"] && ao._reason.a1["new@c.com"].why === "missed" && !ao._reason.a1["old@gmail.com"]);
  }

  // ── Fix 4: repeats wait behind first-time 1st choosers; they are not barred ─
  {
    // "Held" comes from the effective allocation, so a per-date entry in A1 makes a repeater.
    const acts = [act("Golf", 1), act("Chess", 1), act("Cookery", 1), act("Karting", 9)];
    const heldGolf = e => ({ ["0|" + e]: "Golf" });
    const run = (fd, ado, golfCap) => ENG({ dates: D, fd, ado,
      acts: acts.map(a => a.n === "Golf" && golfCap ? act("Golf", golfCap) : a) }).run();

    let out = run([resp("rob@c.com", ts(1), [], ["Golf", "Cookery"]), resp("nia@c.com", ts(2), [], ["Golf", "Cookery"])],
      heldGolf("rob@c.com"), 2);
    t("a repeater GETS the place when there is room", row(out, "rob@c.com", "A2").alloc === "Golf" && row(out, "nia@c.com", "A2").alloc === "Golf");
    t("and the log flags the repeat", out.log.some(l => l.includes("rob@c.com → Golf") && l.includes("REPEAT — placed after first-time choosers (1 waiting, 2 places)")));

    out = run([resp("rob@c.com", ts(1), [], ["Golf", "Cookery"]), resp("nia@c.com", ts(2), [], ["Golf", "Cookery"])], heldGolf("rob@c.com"));
    t("a repeater LOSES it to a first-time 1st chooser when there isn't", row(out, "nia@c.com", "A2").alloc === "Golf"
      && row(out, "rob@c.com", "A2").alloc === "Cookery" && row(out, "rob@c.com", "A2").lvl === 2);
    t("the reason is recorded against the choice", (row(out, "rob@c.com", "A2").whyNot || []).some(w => w.act === "Golf" && /^repeat/.test(w.reason)));
    t("and the log says so", out.log.some(l => l.includes("rob@c.com: Golf REPEAT — placed after first-time choosers (1 waiting, 1 places) — no place left")));
    t("the repeater is on the Golf waiting list", (out.wl.Golf || []).some(w => w.email === "rob@c.com" && w.half === "A2"));

    out = run([resp("cal@c.com", ts(1), [], ["Chess"]),
               resp("rob@c.com", ts(2), [], ["Golf", "Cookery"]),
               resp("meg@c.com", ts(3), [], ["Chess", "Golf", "Karting"])], heldGolf("rob@c.com"));
    t("a first-timer's 2nd choice does not outrank a repeater's 1st", row(out, "rob@c.com", "A2").alloc === "Golf"
      && row(out, "meg@c.com", "A2").alloc === "Karting");

    out = run([resp("cal@c.com", ts(1), [], ["Chess"]),
               resp("rob@c.com", ts(2), [], ["Chess", "Golf", "Karting"]),
               resp("nia@c.com", ts(3), [], ["Golf", "Karting"])], heldGolf("rob@c.com"));
    t("the rule applies to a repeated 2nd choice too", row(out, "nia@c.com", "A2").alloc === "Golf"
      && row(out, "rob@c.com", "A2").alloc === "Karting");

    out = run([resp("rob@c.com", ts(1), [], ["Golf", "Cookery"]),
               resp("lou@c.com", ts(2), [], ["Cookery", "Karting"]),
               resp("nia@c.com", ts(3), [], ["Golf"])], heldGolf("rob@c.com"));
    t("a displaced repeater keeps their priority for their next choice", row(out, "nia@c.com", "A2").alloc === "Golf"
      && row(out, "rob@c.com", "A2").alloc === "Cookery" && row(out, "lou@c.com", "A2").alloc === "Karting");

    out = ENG({ dates: D, acts: [act("Bake-Off", 1), act("Bake-Off K", 9, [0, 1]), act("Karting", 9)],
      fd: [resp("rob@c.com", ts(1), [], ["Bake-Off", "Karting"]), resp("nia@c.com", ts(2), [], ["Bake-Off", "Karting"])],
      ado: { "0|rob@c.com": "Bake-Off K" } }).run();
    t("a family member counts as a repeat (Bake-Off K then Bake-Off)", row(out, "nia@c.com", "A2").alloc === "Bake-Off");

    out = run([resp("ann@c.com", ts(1), [], ["Golf", "Cookery"]), resp("ben@c.com", ts(2), [], ["Golf", "Cookery"])], {});
    t("with no repeaters the order is the plain priority order", row(out, "ann@c.com", "A2").alloc === "Golf"
      && row(out, "ben@c.com", "A2").alloc === "Cookery" && !out.log.some(l => l.includes("REPEAT")));

    const B = E0._allocBeats, sl = (pos, ch, rep) => ({ pos, ch, rep: rep || {} });
    t("rule: first-time 1st chooser beats a repeater", B(sl(5, ["Golf"]), sl(1, ["Golf"], { Golf: true }), "Golf"));
    t("rule: a repeater never beats a first-time 1st chooser", !B(sl(1, ["Golf"], { Golf: true }), sl(5, ["Golf"]), "Golf"));
    t("rule: a first-timer's 2nd choice uses the plain order", !B(sl(5, ["Chess", "Golf"]), sl(1, ["Golf"], { Golf: true }), "Golf"));
    t("rule: two repeaters use the plain order", B(sl(1, ["Golf"], { Golf: true }), sl(5, ["Golf"], { Golf: true }), "Golf"));
  }

  // ── Gideon's addition: a choice made more than once counts once ────────────
  {
    const acts = [act("Bake-Off", 1), act("Golf", 9)];
    const out = ENG({ dates: D, acts, fd: [resp("first@c.com", ts(1), ["Bake-Off"]),
      resp("tri@c.com", ts(2), ["Bake-Off", "Bake-Off", "Bake-Off"]),
      resp("dup@c.com", ts(3), ["Bake-Off", "Bake-Off", "Golf"])] }).run();
    t("Bake-Off three times over is one choice with no back-ups", row(out, "tri@c.com", "A1").st === "UNMATCHED");
    t("it is refused once, not three times", (row(out, "tri@c.com", "A1").whyNot || []).filter(w => w.act === "Bake-Off").length === 1
      && out.wl["Bake-Off"].filter(w => w.email === "tri@c.com").length === 1);
    t("a real back-up after a repeat moves up to 2nd", row(out, "dup@c.com", "A1").alloc === "Golf" && row(out, "dup@c.com", "A1").lvl === 2);
    t("the log notes the duplicate", out.log.some(l => l.includes("tri@c.com: Bake-Off chosen more than once — counted once")));
  }

  // ── Fix 5: a half-term override can be cleared ────────────────────────────
  {
    const W = ENG({ dates: D, acts: [act("Golf", 9)], fd: [],
      ao: { a1: { "Kim@C.com": "Golf", "other@c.com": "Golf" }, _reason: { a1: { "kim@c.com": { to: "Golf", why: "missed" } } } } });
    t("clearing removes an override stored in mixed case", W.clearHalfOverride("A1", "kim@c.com") === true && W._halfOverrideKey("A1", "kim@c.com") === null);
    t("its reason goes with it", !W.ao._reason.a1["kim@c.com"]);
    t("other pupils' overrides are untouched", W.ao.a1["other@c.com"] === "Golf");
    t("the engine re-runs so the pupil is allocated again", W.reruns.length === 1);
    t("the clear is logged", W.actions.some(a => a.startsWith("OVERRIDE kim@c.com (A1): Golf → cleared")));
    t("clearing a pupil with no override does nothing", W.clearHalfOverride("A1", "nobody@c.com") === false && W.reruns.length === 1);
    t("Results & Overrides offers Clear", has('if(_halfOverrideKey(half,normEmail(r.email))!=null){') && has('if(val==="CLEAR__"){clearHalfOverride(half,ne);return;}'));
    t("the Waiting List offers Clear", has('if(_halfOverrideKey(r.half,normEmail(r.email))!=null)ovrSel.appendChild(h("option",{value:"CLEAR__"}')
      && has('if(val==="CLEAR__"){clearHalfOverride(r.half,ne);'));
    t("the unreachable Overrides screen is gone", !has("function renderAllocOverrides("));
  }
}

// ════════════════════════════════════════════════════════════════════════════
S("v168 — Activities editor fits the screen");
{
  // _placePopupInView against a fake window and panel; it only reads sizes and writes styles.
  const place = (vw, vh, pw, ph, x, y) => {
    const panel = { style: {}, getBoundingClientRect: () => ({ width: pw, height: ph }) };
    new Function("window", grab("function _placePopupInView(panel,x,y){", "\r\n}", "_placePopupInView") +
      "\nreturn _placePopupInView;")({ innerWidth: vw, innerHeight: vh })(panel, x, y);
    return { top: parseInt(panel.style.top, 10), left: parseInt(panel.style.left, 10), maxH: parseInt(panel.style.maxHeight, 10), ov: panel.style.overflowY };
  };
  // The case that broke: a 533px panel opened from a row near the bottom of a 768px laptop screen.
  let p = place(1366, 768, 340, 533, 740, 691);
  t("a panel opened low on the screen is moved up so all of it shows", p.top + 533 <= 768 - 8 && p.top >= 8, JSON.stringify(p));
  t("a panel that fits stays where it was opened", place(1366, 768, 340, 300, 740, 100).top === 100);
  p = place(1366, 500, 340, 533, 740, 300);
  t("a panel taller than the window starts at the top and scrolls", p.top === 8 && p.maxH === 484 && p.ov === "auto", JSON.stringify(p));
  t("a panel opened near the right edge is kept on screen", place(1366, 768, 340, 300, 1300, 100).left === 1366 - 340 - 8);
  t("the Split panel is placed with it, after it is in the document",
    has("document.body.appendChild(panel);\r\n        _placePopupInView(panel,_clickX,_clickY);"));
  t("staff controls share one line (no stacked 'Additional:' label)", !has('"Additional:"') && has('const rosterLine=h("div",{className:"act-inline"})'));
  t("more than three additional staff collapse behind a +N", has("if(_tagEls.length>3){") && has('"+"+(_tagEls.length-3)'));
  t("Split sits beside Notes", has("notesLine.appendChild(splitBtn);"));
  t("rows are slimmed only inside this table", has(".acts-compact input:not([type=checkbox]),.acts-compact select{padding:2px 5px;font-size:11px;height:24px;}"));
  t("the Split help text no longer prints [object HTMLElement]", !has('both sessions. "+h("strong"'));
  t("sub-tab separators are no longer restyled as buttons", has('subTabs.querySelectorAll("button[data-sub]")') && !has("Array.from(subTabs.children).forEach"));
  t("both tab-highlight paths keep the compact size", (src.match(/b\.className="btn btn-sm "\+\(adminSub===id\?"btn-primary":"btn-ghost"\);/g) || []).length === 2);
}

// ════════════════════════════════════════════════════════════════════════════
// v169 — P0 (runs at the end, before the summary, because it is async: see p0Tests).
// A stand-in for Supabase's REST interface (PostgREST) over lex_data. It honours the parts the
// app depends on: eq/in filters, conditional PATCH, insert-or-ignore, upsert, return=representation.
// Like Postgres it rewrites timestamps into its own format ("…+00:00"), so the app cannot pass
// only by getting back exactly the stamp it sent.
var mkServer = (seed) => {
  const rows = {}, log = [];
  let clock = Date.parse("2026-09-28T08:00:00Z");
  // Postgres keeps microseconds: "…12.345678+00:00". Keep up to six fractional digits.
  const norm = s => { const m = /^(.*T\d\d:\d\d:\d\d)(\.\d+)?Z$/.exec(s || "");
    if (!m) return new Date(clock += 1000).toISOString().replace("Z", "+00:00");
    return m[1] + ((m[2] || ".") + "000000").slice(0, 7) + "+00:00"; };
  Object.entries(seed || {}).forEach(([k, v]) => { rows["lex12-" + k] = { value: JSON.stringify(v), updated_at: norm(new Date(clock += 1000).toISOString()) }; });
  const resp = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body), headers: { get: () => null } });
  const fetch = async (url, opts) => {
    opts = opts || {};
    const u = new URL(url), q = u.searchParams, method = opts.method || "GET";
    const prefer = ((opts.headers || {}).Prefer || "");
    const eq = f => { const v = q.get(f); return v && v.startsWith("eq.") ? v.slice(3) : null; };
    log.push(method + " " + (eq("key") || q.get("key") || (opts.body ? JSON.parse(opts.body).key : "")));
    if (method === "GET") {
      const inq = q.get("key");
      if (inq && inq.startsWith("in.(")) {
        const keys = inq.slice(4, -1).split(",");
        return resp(200, keys.filter(k => rows[k]).map(k => ({ key: k, updated_at: rows[k].updated_at })));
      }
      const r = rows[eq("key")];
      return resp(200, r ? [{ value: r.value, updated_at: r.updated_at }] : []);
    }
    const body = JSON.parse(opts.body);
    if (method === "PATCH") {
      const k = eq("key"), want = eq("updated_at"), r = rows[k];
      if (!r || (want !== null && r.updated_at !== want)) return resp(200, []);   // 0 rows: someone else wrote first
      r.value = body.value; r.updated_at = norm(body.updated_at);
      return resp(200, /return=representation/.test(prefer) ? [{ key: k, ...r }] : []);
    }
    if (method === "POST") {
      if (rows[body.key] && /ignore-duplicates/.test(prefer)) return resp(201, []);
      rows[body.key] = { value: body.value, updated_at: norm(body.updated_at) };
      return resp(201, /return=representation/.test(prefer) ? [{ key: body.key, ...rows[body.key] }] : []);
    }
    return resp(400, {});
  };
  return { fetch, rows, log, get: k => rows["lex12-" + k] ? JSON.parse(rows["lex12-" + k].value) : undefined,
    bump: () => { clock += 5000; } };
};
// One open copy of LEX: the shipped sync functions over its own in-memory state. `ls` is the
// browser's local storage — two tabs of one browser share it.
var P0_SRC = [
  grab("function normEmail(e){", "\r\n", "normEmail"),
  grab("function _isEmptyValue(v){", "\r\n}", "_isEmptyValue"),
  grab("function _stateForKey(k){", "\r\n}", "_stateForKey"),
  grab("const _ALL_KEYS=[", "];", "_ALL_KEYS"),
  grab("async function supaSet(key,value){", "\r\n}", "supaSet"),
  grab("async function supaGet(key){", "\r\n}", "supaGet"),
  grab("const _BLOB_KEYS=[", "];", "_BLOB_KEYS"),
  grab("const _BLOB_LABEL={", "};", "_BLOB_LABEL"),
  grab("let _blobStamps={};", "let _blobConflictLog=[];", "v169 sync state"),
  grab("function _loadBlobMeta(){", "\r\n}", "_loadBlobMeta"),
  grab("function _saveBlobMeta(){", "\r\n}", "_saveBlobMeta"),
  grab("function _strHash(s){", "\r\n", "_strHash"),
  grab("function _hasStamp(k){", "\r\n", "_hasStamp"),
  grab("function _newStamp(){", "\r\n", "_newStamp"),
  grab("async function supaGetWithStamp(key){", "\r\n}", "supaGetWithStamp"),
  grab("async function supaSetIfUnchanged(key,value,expect){", "\r\n}", "supaSetIfUnchanged"),
  grab("async function blobStampSignature(){", "\r\n}", "blobStampSignature"),
  grab("function _setStateForKey(k,v){", "\r\n}", "_setStateForKey"),
  grab("function _blobTypeOk(k,v){", "\r\n}", "_blobTypeOk"),
  grab("function _blobIdFn(k){", "\r\n}", "_blobIdFn"),
  grab("const _ABSENT={};", "\r\n", "_ABSENT"),
  grab("function _canonJson(v){", "\r\n}", "_canonJson"),
  grab("function _blobMerge(base,local,cloud,idFn){", "\r\n}", "_blobMerge"),
  grab("function _describeBlobPath(k,path){", "\r\n}", "_describeBlobPath"),
  grab("function _noteBlobConflicts(k,list){", "\r\n}", "_noteBlobConflicts"),
  grab("function _showBlobConflicts(){", "\r\n}", "_showBlobConflicts"),
  grab("function _applyCloudBlob(k,got,seq0){", "\r\n}", "_applyCloudBlob"),
  grab("async function _writeBlobKey(k){", "\r\n}", "_writeBlobKey"),
  grab("function _lexBlocked(){", "\r\n", "_lexBlocked"),
  grab("async function _pushDirtyBlobs(){", "\r\n}", "_pushDirtyBlobs"),
  grab("function markBlobsForOverwrite(keys,label){", "\r\n}", "markBlobsForOverwrite"),
  grab("function _saveBlobForce(){", "\r\n}", "_saveBlobForce"),
  grab("function _restorePending(){", "\r\n", "_restorePending"),
  grab("function _updateRestoreBanner(){", "\r\n}", "_updateRestoreBanner"),
  grab("function _primeBlobBaseline(){", "\r\n}", "_primeBlobBaseline"),
  grab("function _noteDirtyBlobsNow(){", "\r\n}", "_noteDirtyBlobsNow"),
  grab("function _refreshFingerprintsAfterLoad(){", "\r\n}", "_refreshFingerprintsAfterLoad"),
  grab("function saveSupa(){", "\r\n}", "saveSupa"),
  grab("function _flushOnUnload(){", "\r\n}", "_flushOnUnload"),
  grab("async function forceSaveNow(){", "\r\n}", "forceSaveNow"),
  grab("const _ENGINE_INPUT_KEYS=[", "];", "_ENGINE_INPUT_KEYS"),
  grab("async function _engineInputsStale(){", "\r\n}", "_engineInputsStale"),
  grab("async function _adoptCloudStamps(){", "\r\n}", "_adoptCloudStamps"),
  grab("async function _waitForSaveIdle(){", "\r\n", "_waitForSaveIdle"),
  grab("async function forceSyncNow(){", "\r\n}", "forceSyncNow"),
  // v176: the real local save (renamed: the harness's saveLocal is a no-op unless a test asks)
  grab("function _lsSet(key,val){", "\r\n}", "_lsSet"),
  grab("let _localSaveFailed=false;", "\r\n", "_localSaveFailed"),
  grab("function saveLocal(){", "\r\n}", "saveLocal").replace("function saveLocal(){", "function _realSaveLocal(){")
].join("\n");
// v175: the branch loadFromSupabase takes when every read fails (a laptop waking, Wi-Fi down).
var P0_UNREACHABLE = grab("  if(!gotAny){", "\r\n  }", "loadFromSupabase unreachable branch");
var mkClient = (server, ls, opts) => new Function("SERVER", "LS", "OPTS", `
  let acts=[],staff=[],pupils=[],dates=[],priorYTD={},allocOverrides={},allocHistory=[],formData=[],allocRes=[],venues=[],
      consentMap={},savedSubGroups={},notepadText="",designations=[],leavers={},sa={},overviewData={},attendance={};
  let _lastSyncedFingerprints={},_loadedNonEmpty={},_saveGuardBlocked={},syncStatus="online",lastSyncTime=null,
      _hasPendingSupaWrite=false,_supaDbc=null,_supaWriteInFlight=false,_saveRetryCount=0,_saveLastError=null,_autosnapDirty=false;
  const supaClient={url:"https://db.test",key:"k"};const fetch=SERVER.fetch;const localStorage=LS;
  const window=OPTS.window;   // v178: the fetch wrapper's state (_lexBlocked); undefined in older tests
  const conflicts=()=>_blobConflictLog;
  function isStaffView(){return !!OPTS.staff;} function isPublicTimetable(){return false;}
  function updateSyncBadge(){} async function saSyncPerRow(){return true;} async function _reconcileIfStale(){}
  function _markSupaWrite(){} function _announceSaved(){} function invalidateCaches(){} function saveLocal(){if(OPTS.realSave)_realSaveLocal();}
  let activityLog=[],allocDateOverrides={};
  function _onAutoUpdateView(){return false;} function _safeAutoRerender(){return false;} function _scheduleSilentRerender(){}
  function _showRemoteUpdateBanner(){} function logAction(){} function _updateSaveGuardBanner(){} function toast(){} function autoSnapshot(){}
  const console={error(){},warn(){},log(){}};
  const Math=Object.create(globalThis.Math);Math.random=()=>((SERVER.rnd=(SERVER.rnd||0)+1)%1000)/1000;
  ${P0_SRC}
  // What loadFromSupabase does for the blob keys: read each with its version, apply, re-fingerprint.
  // during: run between the reads and applying them, as a save that lands mid-load would.
  async function load(during){
    const seq0={};_BLOB_KEYS.forEach(k=>{seq0[k]=_blobWriteSeq[k]||0;});
    const got={};for(const k of _BLOB_KEYS)got[k]=await supaGetWithStamp("lex12-"+k);
    if(during)await during();
    _blobTakenClean=new Set();_BLOB_KEYS.forEach(k=>_applyCloudBlob(k,got[k],seq0[k]));
    _refreshFingerprintsAfterLoad();_saveBlobMeta();
  }
  // What a reload does before the cloud answers: local storage is the baseline.
  function loadLocalOnly(values){Object.entries(values).forEach(([k,v])=>_setStateForKey(k,JSON.parse(JSON.stringify(v))));_primeBlobBaseline();}
  // What the real loadLocal() does to the blob keys: this browser's local-storage copy replaces
  // what the tab holds. Called only if the shipped branch below still calls it.
  function loadLocal(){_BLOB_KEYS.forEach(k=>{const raw=localStorage.getItem("lex12-"+k);if(raw)_setStateForKey(k,JSON.parse(raw));});}
  async function refreshUnreachable(){const gotAny=false;${P0_UNREACHABLE}}
  return {load,loadLocalOnly,refreshUnreachable,engineStale:_engineInputsStale,adopt:_adoptCloudStamps,
    forceSync:forceSyncNow,saveLocalNow:()=>saveLocal(),reloadFromLS(){loadLocal();_primeBlobBaseline();},restorePending:_restorePending,rawSet:(k,v)=>supaSet("lex12-"+k,v),push:_pushDirtyBlobs,saveSupa,flush:_flushOnUnload,noteDirty:_noteDirtyBlobsNow,
    markOverwrite:markBlobsForOverwrite,merge:_blobMerge,ABSENT:_ABSENT,conflicts,
    get acts(){return acts;},set acts(v){acts=v;},get ovr(){return allocOverrides;},set ovr(v){allocOverrides=v;},
    get leavers(){return leavers;},set leavers(v){leavers=v;},allowEmpty:_k=>{_loadedNonEmpty[_k]=false;},get notepad(){return notepadText;},set notepad(v){notepadText=v;},get consent(){return consentMap;},
    setPending(v){_hasPendingSupaWrite=v;},stamps:()=>_blobStamps,newStamp:_newStamp};`)(server, ls, opts || {});
var mkLS = () => { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; }, _m: m }; };
var ACTS0 = [{ id: "A1", n: "Golf", cap: 14, v: "Range", di: [0, 1], staff: ["JAR"] }, { id: "A2", n: "Chess", cap: 10, v: "Library", di: [0], staff: [] },
             { id: "A3", n: "Kayaking", cap: 8, v: "River", di: [1], staff: [] }];
var clone = x => JSON.parse(JSON.stringify(x));
async function p0Tests() {
  S("v169 — P0: a stale copy never overwrites newer data");
  const act = (c, id) => c.acts.find(a => a.id === id);
  const sAct = (srv, id) => (srv.get("acts") || []).find(a => a.id === id);
  // 1. Different items / fields: both changes survive.
  {
    const srv = mkServer({ acts: ACTS0 });
    const A = mkClient(srv, mkLS()), B = mkClient(srv, mkLS());
    await A.load(); await B.load();                       // B is the morning tab
    act(A, "A1").cap = 24; await A.push();
    act(B, "A2").cap = 12; act(B, "A1").v = "Course"; await B.push();
    t("two copies editing different activities: the cloud has both changes", sAct(srv, "A1").cap === 24 && sAct(srv, "A2").cap === 12);
    t("…and a different field of the same activity merges too", sAct(srv, "A1").v === "Course");
    t("…with nothing reported as refused", B.conflicts().length === 0);
    t("…and the stale copy now shows the other copy's change", act(B, "A1").cap === 24);
  }
  // 2. Same field: the stale copy is refused, reloads, and says so.
  {
    const srv = mkServer({ acts: ACTS0 });
    const A = mkClient(srv, mkLS()), B = mkClient(srv, mkLS());
    await A.load(); await B.load();
    act(A, "A1").cap = 24; await A.push();
    act(B, "A1").cap = 20; await B.push();
    t("same field: the newer value is kept", sAct(srv, "A1").cap === 24);
    t("same field: the stale copy reloads it", act(B, "A1").cap === 24);
    t("same field: the refusal is reported, naming what", B.conflicts().length === 1 && /Activities › Golf › cap/.test(B.conflicts()[0].what), JSON.stringify(B.conflicts().map(c => c.what)));
    t("same field: the refused value is kept for the user to copy", B.conflicts()[0].mine === 20);
  }
  // 3. A stale copy that resumes and saves nothing writes nothing.
  {
    const srv = mkServer({ acts: ACTS0, notepad: "morning" });
    const A = mkClient(srv, mkLS()), B = mkClient(srv, mkLS());
    await A.load(); await B.load();
    act(A, "A2").n = "Chess Club"; await A.push();
    const before = srv.log.length;
    await B.push();
    t("a copy with no edits writes nothing", srv.log.slice(before).every(l => l.startsWith("GET")), srv.log.slice(before).join(";"));
    await B.load();
    t("…and on waking takes the newer data", act(B, "A2").n === "Chess Club");
    // The same after a reload from local storage only (the old "first sync" pushed everything).
    const C = mkClient(srv, mkLS()); C.loadLocalOnly({ acts: ACTS0, notepad: "morning" });
    const b2 = srv.log.length; await C.push();
    t("a copy reloaded from local storage pushes nothing it didn't edit", srv.log.slice(b2).every(l => l.startsWith("GET")) && sAct(srv, "A2").n === "Chess Club");
    await C.load();
    t("…and then shows the cloud's version", act(C, "A2").n === "Chess Club");
  }
  // A load whose reads were taken before this tab's own save landed must not put the old
  // version back over it (the read is older than the write).
  {
    const srv = mkServer({ acts: ACTS0, notepad: "morning" });
    const A = mkClient(srv, mkLS()); await A.load();
    A.notepad = "afternoon";
    await A.load(async () => { await A.push(); });
    t("a load that crossed this tab's own save does not undo it", A.notepad === "afternoon" && srv.get("notepad") === "afternoon", A.notepad);
    A.notepad = "evening"; const b = srv.log.length; await A.push();
    t("…and the next save goes straight through, with no false conflict", srv.get("notepad") === "evening"
      && srv.log.slice(b).filter(l => l.startsWith("PATCH")).length === 1 && !A.conflicts().length, srv.log.slice(b).join(";"));
  }
  // 4. The 28 Sept shape: a deleted activity must not come back.
  {
    const srv = mkServer({ acts: ACTS0 });
    const A = mkClient(srv, mkLS()), B = mkClient(srv, mkLS());
    await A.load(); await B.load();
    A.acts = A.acts.filter(a => a.id !== "A3"); await A.push();
    act(B, "A1").n = "Golf (Crane)"; await B.push();
    t("an activity deleted on one copy is not resurrected by a stale one", !sAct(srv, "A3") && sAct(srv, "A1").n === "Golf (Crane)");
    const C = mkClient(srv, mkLS()); await C.load();
    act(A, "A2").cap = 11; await A.push();                      // A moves on…
    act(C, "A3") || (C.acts.push({ id: "A9", n: "New one", cap: 5, v: "", di: [], staff: [] }));
    await C.push();
    t("an activity added on one copy survives another copy's edit", !!sAct(srv, "A9") && sAct(srv, "A2").cap === 11);
    // Deleted on one copy, edited on the other: the deletion stands and the edit is reported.
    const D = mkClient(srv, mkLS()), E = mkClient(srv, mkLS()); await D.load(); await E.load();
    D.acts = D.acts.filter(a => a.id !== "A2"); await D.push();
    act(E, "A2").cap = 99; await E.push();
    t("edit to an activity deleted elsewhere: deletion stands, edit reported", !sAct(srv, "A2") && E.conflicts().length === 1);
  }
  // 5. Half-term overrides merge per pupil (and the v167 reasons with them).
  {
    const O0 = { a1: {}, a2: { "p1@c.com": "Golf", "p3@c.com": "Polo" }, _reason: { a2: { "p1@c.com": { to: "Golf", why: "missed" } } } };
    const srv = mkServer({ allocoverrides: O0 });
    const A = mkClient(srv, mkLS()), B = mkClient(srv, mkLS());
    await A.load(); await B.load();
    A.ovr.a2["p2@c.com"] = "Chess"; A.ovr._reason.a2["p2@c.com"] = { to: "Chess", why: "changed" }; await A.push();
    delete B.ovr.a2["p1@c.com"]; delete B.ovr._reason.a2["p1@c.com"]; await B.push();   // a Clear on the stale copy
    const o = srv.get("allocoverrides");
    t("overrides: one copy's new override and the other's Clear both stand", o.a2["p2@c.com"] === "Chess" && !("p1@c.com" in o.a2) && o.a2["p3@c.com"] === "Polo");
    t("overrides: the reasons follow", o._reason.a2["p2@c.com"].why === "changed" && !o._reason.a2["p1@c.com"]);
    // The reverse order — the shape suspected behind "Clear didn't stick": the Clear lands first,
    // then a stale copy that still holds the override edits something else.
    const srv2 = mkServer({ allocoverrides: O0 });
    const X = mkClient(srv2, mkLS()), Y = mkClient(srv2, mkLS()); await X.load(); await Y.load();
    delete X.ovr.a2["p1@c.com"]; await X.push();
    Y.ovr.a2["p4@c.com"] = "Karting"; await Y.push();
    t("a Clear is not undone by a stale copy saving something else", !("p1@c.com" in srv2.get("allocoverrides").a2) && srv2.get("allocoverrides").a2["p4@c.com"] === "Karting");
  }
  // 6. Closing a stale tab mid-save.
  {
    const srv = mkServer({ acts: ACTS0 });
    const A = mkClient(srv, mkLS()), B = mkClient(srv, mkLS());
    await A.load(); await B.load();
    act(A, "A1").cap = 24; await A.push();
    act(B, "A1").cap = 20; B.setPending(true); B.flush();
    await new Promise(r => setTimeout(r, 20));
    t("closing a stale tab mid-save does not overwrite newer data", sAct(srv, "A1").cap === 24);
    const C = mkClient(srv, mkLS(), { staff: true }); await C.load(); act(C, "A2").cap = 1; C.setPending(true); C.flush();
    await new Promise(r => setTimeout(r, 20));
    t("a staff-portal tab never writes blobs as it closes", sAct(srv, "A2").cap === 10);
  }
  // 7. Unsaved edits left by a closed tab are finished on reload — only if still safe.
  {
    const srv = mkServer({ notepad: "v1" });
    const ls = mkLS();
    const A = mkClient(srv, ls); await A.load(); A.notepad = "v1 plus my note"; A.noteDirty();   // tab closes before the write
    const A2 = mkClient(srv, ls); A2.loadLocalOnly({ notepad: "v1 plus my note" }); await A2.load(); await A2.push();
    t("an unsaved edit is finished on reload when the cloud hasn't moved", srv.get("notepad") === "v1 plus my note");
    const srv2 = mkServer({ notepad: "v1" }); const ls2 = mkLS();
    const P = mkClient(srv2, ls2); await P.load(); P.notepad = "mine"; P.noteDirty();
    const Q = mkClient(srv2, mkLS()); await Q.load(); Q.notepad = "someone else's"; await Q.push();
    const P2 = mkClient(srv2, ls2); P2.loadLocalOnly({ notepad: "mine" }); await P2.load(); await P2.push();
    t("…but not when another copy has changed it since: that is kept and reported", srv2.get("notepad") === "someone else's" && P2.conflicts().length === 1);
    // Local storage replaced by another (stale) tab of the same browser: the hash no longer matches.
    const srv3 = mkServer({ notepad: "v1" }); const ls3 = mkLS();
    const R = mkClient(srv3, ls3); await R.load(); R.notepad = "fresh edit"; R.noteDirty();
    const R2 = mkClient(srv3, ls3); R2.loadLocalOnly({ notepad: "stale tab's copy" }); await R2.load(); await R2.push();
    t("…nor when another tab has since replaced this browser's local copy", srv3.get("notepad") === "v1");
  }
  // 8. A confirmed restore still overwrites — knowingly.
  {
    const srv = mkServer({ acts: ACTS0 });
    const A = mkClient(srv, mkLS()), B = mkClient(srv, mkLS()); await A.load(); await B.load();
    act(A, "A1").cap = 24; await A.push();
    B.acts = clone(ACTS0).map(a => ({ ...a, cap: 1 })); B.markOverwrite(); await B.push();
    t("a confirmed restore replaces the newer version", sAct(srv, "A1").cap === 1 && sAct(srv, "A2").cap === 1 && B.conflicts().length === 0);
  }
  // 9. saveSupa itself routes through the conditional writer.
  {
    const srv = mkServer({ acts: ACTS0 });
    const A = mkClient(srv, mkLS()), B = mkClient(srv, mkLS()); await A.load(); await B.load();
    act(A, "A1").cap = 24; A.saveSupa(); await new Promise(r => setTimeout(r, 250));
    act(B, "A2").cap = 12; B.saveSupa(); await new Promise(r => setTimeout(r, 250));
    t("saveSupa (the real debounced save) keeps both copies' changes", sAct(srv, "A1").cap === 24 && sAct(srv, "A2").cap === 12);
  }
  // 10. The merge itself.
  {
    const A = mkClient(mkServer({}), mkLS());
    let r = A.merge({ di: [0, 1] }, { di: [0, 1, 2] }, { di: [1] }, null);
    t("merge: date lists merge as sets (added here, removed there)", JSON.stringify(r.value.di) === "[1,2]" && !r.conflicts.length);
    r = A.merge({ x: 1, y: 1 }, { y: 1, x: 1, z: 2 }, { x: 1, y: 3 }, null);
    t("merge: key order is not a change", r.value.y === 3 && r.value.z === 2 && !r.conflicts.length);
    r = A.merge("a", "b", "c", null);
    t("merge: a real clash keeps the cloud's value and reports it", r.value === "c" && r.conflicts.length === 1);
  }
  {
    const A = mkClient(mkServer({}), mkLS());
    const s1 = A.newStamp(), s2 = A.newStamp();
    t("version stamps carry microseconds, so two saves in one millisecond still differ", /\.\d{6}Z$/.test(s1) && s1 !== s2, s1 + " " + s2);
  }
  t("loadFromSupabase applies every managed key through _applyCloudBlob", has("_BLOB_KEYS.forEach(k=>_applyCloudBlob(k,_gotBlobs[k],_seq0[k]));"));
  t("the 'local storage is newer, push everything' step is gone", !has("_lastSyncedFingerprints={};  // force full write"));
  t("no first-sync push-all anywhere", !has("isFirstSync"));
  t("a tab re-reads before edits after being hidden, cached or asleep",
    has('_refreshBeforeEdit("visible after "') && has('_refreshBeforeEdit("restored from cache")') && has('_refreshBeforeEdit("first touch after sleep")'));
  t("the Cloud Sync diagnostic tests the version check on the real database", has("Test 3b: version check"));
}

// ════════════════════════════════════════════════════════════════════════════
S("v169 — §1: checks before each Saturday");
var CHK_SRC = [
  grab("function normEmail(", "\r\n", "normEmail"),
  grab("function parseDateDmy(", "\r\n}", "parseDateDmy"),
  grab("function _rebuildCaches(){", "\r\n}", "_rebuildCaches"),
  grab("function _ensureCaches(){", "\r\n", "_ensureCaches"),
  grab("function findActByName_exact(", "\r\n}", "findActByName_exact"),
  grab("function sortedDateIndices(){", "\r\n}", "sortedDateIndices"),
  grab("function _todayYmd(", "\r\n", "_todayYmd"),
  grab("function _diHasHappened(", "\r\n}", "_diHasHappened"),
  grab("function _isOutOfSchool(", "\r\n", "_isOutOfSchool"),
  grab("function getAllDesignations(){", "\r\n}", "getAllDesignations"),
  grab("function buildEngMap(){", "\r\n}", "buildEngMap"),
  grab("function getEffectiveAllocOnDate(", "\r\n}", "getEffectiveAllocOnDate"),
  grab("function saKeysForDate(", "\r\n}", "saKeysForDate"),
  grab("function saGet(", "\r\n", "saGet"),
  grab("function saCode(", "\r\n", "saCode"),
  grab("function isSplitAct(", "\r\n", "isSplitAct"),
  grab("const SPECIAL_ALLOCS=", "\r\n", "SPECIAL_ALLOCS"),
  grab("const STAFF_DESIGNATIONS=[", "\r\n];", "STAFF_DESIGNATIONS"),
  grab("function normaliseActs(){", "\r\n}", "normaliseActs"),
  grab("const BLOCK_FREE=", "\r\n", "BLOCK_FREE"),
  grab("let _blkIdx=null", "\r\n", "_blkIdx"),
  grab("function _blockMemberIndex(", "\r\n}", "_blockMemberIndex"),
  grab("function _blockFreeRow(", "\r\n}", "_blockFreeRow"),
  grab("function allocUpcomingChecks(", "\r\n}", "allocUpcomingChecks")
].join("\n");
var CHK = w => new Function("W", `
  let acts=W.acts,pupils=W.pupils||[],dates=W.dates,formData=W.fd||[],allocOverrides=W.ao||{},
      allocDateOverrides=W.ado||{},allocRes=W.res||[],staff=W.staff||[],sa=W.sa||{};
  let _pupilCache=null,_actCache=null,_engMapCache=null,blockData=W.blockData||{batches:{},sets:[],members:[]};
  ${CHK_SRC}
  let designations=W.designations||STAFF_DESIGNATIONS.map(d=>({n:d.n,counted:d.counted!==false}));
  normaliseActs();   // as the app does on load: unset session leads take the lead
  return allocUpcomingChecks(W.today);`)(w);
{
  // Invented names throughout — this file is in a public repository.
  const dates = [{ full: "19/09/2026", half: "A1" }, { full: "03/10/2026", half: "A1" }, { full: "10/10/2026", half: "A1" }];
  const acts = [
    { n: "Kayaking", di: [0, 1, 2], sess: "A+B", sessA: "Kayaking", sessB: "Kayaking", cap: 1, lead: "ABC", staff: [] },
    { n: "Knit then Yoga", di: [1, 2], sess: "A+B", sessA: "Knitting", sessB: "Yoga", cap: 10, lead: "XYZ", sessALead: "XYZ", sessBLead: "Zed", staff: ["abc"] },
    { n: "Stretch then Self Defence", di: [1], sess: "A+B", sessA: "Stretch", sessB: "Self-Defence", cap: 10 },
    { n: "Chess then Self Defence", di: [1], sess: "A+B", sessA: "Chess", sessB: "Self Defence", cap: 10 },
    // A P1-only activity whose session name differs from its own, as Pre-season Hockey does.
    { n: "Hill Walk", di: [1, 2], sess: "A", sessA: "Rambling", sessB: "Rambling", cap: 10, lead: "ZZ" },
    { n: "Pottery", di: [1], sess: "A+B", sessA: "Pottery", sessB: "Pottery", cap: 10 },
    { n: "Orienteering", di: [0], sess: "A+B", sessA: "Orienteering", sessB: "Orienteering", cap: 10, lead: "OLD" }
  ];
  const staff = ["ABC", "XYZ", "MNO", "QRS", "TUV"].map(c => ({ c }));
  const res = [["p1", "Kayaking"], ["p2", "Kayaking"], ["p3", "Kayaking"], ["p4", "Knit then Yoga"], ["p5", "Hill Walk"],
               ["p6", "Stretch then Self Defence"], ["p7", "Chess then Self Defence"]]
    .map(([p, a]) => ({ email: p + "@x.com", half: "A1", alloc: a, st: "1ST" }));
  const pupils = res.map(r => ({ email: r.email }));
  const ado = {
    "1|p1@x.com": "Orienteering",     // exists, but doesn't run on 03/10
    "2|p2@x.com": "Ghost Club",       // no such activity
    "1|p3@x.com": "Out of school",    // not an activity: ignored
    "0|p4@x.com": "Ghost Club",       // past date: ignored
    "1|p9@x.com": "Kayaking"          // a response with no roster or engine row still counts
  };
  const sa = {
    "1|ABC": { act: "Kayaking" }, "2|ABC": { act: "Kayaking" },
    "1|XYZ|A": { act: "Knitting" },                 // nobody on Yoga that date
    "2|XYZ": { act: "Knit then Yoga" },             // the whole activity covers both sessions
    "1|QRS|A": { act: "Rambling" },                 // staffed by its session name
    "1|MNO|B": { act: "Rambling" },                 // but it doesn't run in P4
    "2|QRS": { act: "Old Club" },                   // a name no activity uses
    "2|MNO": { act: "SLT Duty" },                   // a staff designation, not an activity
    "1|TUV": { act: "Pottery" },                    // runs, but nobody is on it
    "1|NEW": { act: "Kayaking" }, "2|NEW": { act: "Kayaking" }   // a code not on the roster, on two dates: one line
  };
  const W = { dates, acts, staff, res, pupils, ado, sa, fd: [{ email: "p9@x.com" }], today: 20260928 };
  const r = CHK(W);
  const find = (l, f) => l.filter(x => Object.keys(f).every(k => JSON.stringify(x[k]) === JSON.stringify(f[k])));
  t("a per-date entry to an activity not running that date is found", find(r.missingAct, { di: 1, email: "p1@x.com", value: "Orienteering" }).length === 1);
  t("and says why", /doesn't run/.test(find(r.missingAct, { value: "Orienteering" })[0]?.why || ""));
  t("a per-date entry to a name no activity has is found", find(r.missingAct, { di: 2, value: "Ghost Club" }).length === 1
    && /no activity/.test(find(r.missingAct, { di: 2 })[0]?.why || ""));
  t("'Out of school' is not reported as a missing activity", !find(r.missingAct, { value: "Out of school" }).length);
  t("past dates are left alone", !r.missingAct.some(x => x.di === 0) && !r.idleStaff.some(x => x.di === 0) && !r.unstaffed.some(x => x.di === 0));
  t("exactly those two per-date problems", r.missingAct.length === 2, JSON.stringify(r.missingAct));
  t("a split session with pupils and no staff is found", find(r.unstaffed, { di: 1, sess: "B", name: "Yoga", pupils: 1 }).length === 1);
  t("the staffed session of it is not", !find(r.unstaffed, { di: 1, sess: "A", name: "Knitting" }).length);
  t("staff on the whole activity cover both its sessions", !find(r.unstaffed, { di: 2, name: "Yoga" }).length && !find(r.unstaffed, { di: 2, name: "Knitting" }).length);
  t("a session staffed under its session name counts as staffed", !r.unstaffed.some(x => x.di === 1 && x.acts.includes("Hill Walk")), JSON.stringify(r.unstaffed));
  t("the same activity unstaffed on another date is found", find(r.unstaffed, { di: 2, sess: "A", name: "Rambling", acts: ["Hill Walk"] }).length === 1);
  t("an activity with no pupils is not reported unstaffed", !r.unstaffed.some(x => x.name === "Pottery"));
  t("an unstaffed component names the activity it comes from", find(r.unstaffed, { di: 1, sess: "B", name: "Self Defence", acts: ["Chess then Self Defence"] }).length === 1);
  t("staff on a P1-only activity in P4 are flagged, saying it doesn't run then",
    /doesn't run in P4/.test(find(r.idleStaff, { di: 1, code: "MNO", name: "Rambling" })[0]?.why || ""));
  t("staff on a name no activity uses are flagged", /no activity/.test(find(r.idleStaff, { di: 2, code: "QRS", name: "Old Club" })[0]?.why || ""));
  t("staff on a running activity with nobody on it are flagged", /no pupils/.test(find(r.idleStaff, { di: 1, code: "TUV", name: "Pottery" })[0]?.why || ""));
  t("staff designations (SLT Duty) are not flagged", !r.idleStaff.some(x => x.name === "SLT Duty"));
  t("staff on a session name that runs, with pupils, are not flagged", !find(r.idleStaff, { di: 1, code: "QRS" }).length);
  t("'Self Defence' and 'Self-Defence' in one session are reported as near-duplicates",
    find(r.nearDup, { di: 1, sess: "B" }).length === 1 && find(r.nearDup, { di: 1, sess: "B" })[0].names.sort().join("|") === "Self Defence|Self-Defence");
  t("and nowhere else", r.nearDup.length === 1, JSON.stringify(r.nearDup));
  t("a P4 lead code not on the roster is found", find(r.badCodes, { act: "Knit then Yoga", field: "P4 lead", code: "Zed" }).length === 1);
  t("a code differing only in capitals suggests the roster's spelling", find(r.badCodes, { act: "Knit then Yoga", code: "abc" })[0]?.suggest === "ABC");
  t("a staff-calendar code not on the roster is found, with its dates", find(r.badCodes, { code: "NEW", field: "staff calendar", dis: [1, 2] }).length === 1,
    JSON.stringify(find(r.badCodes, { code: "NEW" })));
  t("one bad lead is one line, naming every field it fills", find(r.badCodes, { act: "Hill Walk", code: "ZZ" }).length === 1
    && find(r.badCodes, { act: "Hill Walk", code: "ZZ" })[0].field === "lead, P1 lead, P4 lead", JSON.stringify(find(r.badCodes, { act: "Hill Walk" })));
  t("codes on activities with no date to come are left alone", !r.badCodes.some(x => x.code === "OLD"));
  t("over capacity counts per-date entries and responses, as Results by Date does",
    find(r.overCap, { di: 1, act: "Kayaking", n: 2 }).length === 1 && find(r.overCap, { di: 2, act: "Kayaking", n: 2 }).length === 1, JSON.stringify(r.overCap));
  t("and nothing else is over", r.overCap.length === 2);
  const today = CHK(Object.assign({}, W, { today: 20261003 }));
  t("today's Saturday still counts as to come", today.missingAct.some(x => x.di === 1));
  const after = CHK(Object.assign({}, W, { today: 20261011 }));
  t("once every date has passed there is nothing to fix", Object.values(after).every(l => !l.length));
  t("the checks feed the to-do list at the top of the page (v216)", has("  renderAllocTodo(el);   // v216\r\n") && has("up=allocUpcomingChecks(todayYmd)"));
  t("Results by Date is reached through its own sub-tab", has('window._allocSub="results";window._resultsSub="bydate";'));
}

// ════════════════════════════════════════════════════════════════════════════
S("v170 — Leavers and lead codes");
var LVR_SRC = [
  grab("function h(tag,attrs,...ch){", "\r\n}", "h"),
  grab("function parseDateDmy(", "\r\n}", "parseDateDmy"),
  grab("function _todayYmd(", "\r\n", "_todayYmd"),
  grab("function saGet(", "\r\n", "saGet"),
  grab("function saCode(", "\r\n", "saCode"),
  grab("const STAFF_TAIL_ORDER=", "\r\n", "STAFF_TAIL_ORDER"),
  grab("function staffSortKey(", "\r\n}", "staffSortKey"),
  grab("function sortedStaff(", "\r\n", "sortedStaff"),
  grab("function _lazySelect(sel,fill){", "\r\n}", "_lazySelect"),
  grab("function _staffCodeSelect(", "\r\n}", "_staffCodeSelect"),
  grab("function staffRemovalPlan(", "\r\n}", "staffRemovalPlan"),
  grab("function applyStaffRemoval(", "\r\n}", "applyStaffRemoval")
].join("\n");
// Just enough of a DOM for the real h() to build a <select> the test can read.
var LVR = w => new Function("W", `
  class Node{} class El extends Node{constructor(t){super();this.tagName=t.toUpperCase();this.style={};this.kids=[];this.attrs={};this.on={};this.className="";}
    appendChild(c){this.kids.push(c);return c;} removeChild(c){this.kids=this.kids.filter(k=>k!==c);return c;} setAttribute(k,v){this.attrs[k]=String(v);} addEventListener(t,f){this.on[t]=f;}}
  class Txt extends Node{constructor(s){super();this.text=s;}}
  const document={createElement:t=>new El(t),createTextNode:s=>new Txt(s)};
  let acts=W.acts,staff=W.staff,sa=W.sa,dates=W.dates;
  ${LVR_SRC}
  const opts=sel=>sel.kids.map(o=>({v:o.attrs.value,text:o.kids.map(k=>k.text).join(""),sel:!!o.selected}));
  return {staffRemovalPlan,applyStaffRemoval,_staffCodeSelect,opts,get staff(){return staff;},get sa(){return sa;}};`)(w);
{
  // Invented staff and activities — this file is in a public repository.
  const world = () => ({
    dates: [{ full: "12/09/2026" }, { full: "03/10/2026" }, { full: "10/10/2026" }, { full: "TBC" }],
    staff: [{ c: "AAA", n: "Ann Able" }, { c: "LVR", n: "Lee Vere" }, { c: "LV", n: "Liv Vane" }, { c: "CCC", n: "Cal Cee" }],
    acts: [
      { id: "g", n: "Golf", lead: "LVR", sessALead: "LVR", sessBLead: "LVR", sessA: "Golf", sessB: "Golf", staff: ["CCC", "LVR", "LV"], di: [0, 1, 2] },
      { id: "c", n: "Chess then Draughts", lead: "AAA", sessALead: "AAA", sessBLead: "LVR", sessA: "Chess", sessB: "Draughts", staff: [], di: [1, 2] },
      { id: "k", n: "Knitting", lead: "AAA", sessALead: "AAA", sessBLead: "AAA", staff: ["LVR"], di: [2] }
    ],
    sa: { "0|LVR": { act: "Golf" }, "1|LVR|A": { act: "Golf" }, "2|LVR": { act: "Golf" }, "3|LVR": { act: "Golf" },
          "2|CCC": { act: "Golf" }, "2|LV": { act: "Golf" } }
  });
  const TODAY = 20261003;   // 12/09 past, 03/10 today, 10/10 to come, "TBC" unreadable
  const W1 = LVR(world()), plan = W1.staffRemovalPlan("LVR", TODAY);
  t("finds every lead field holding the code", plan.leads.map(l => l.act.n + ":" + l.field).join(",") ===
    "Golf:lead,Golf:sessALead,Golf:sessBLead,Chess then Draughts:sessBLead", plan.leads.map(l => l.act.n + ":" + l.field).join(","));
  t("finds every activity listing them as additional staff", plan.tags.map(x => x.act.n).join(",") === "Golf,Knitting");
  t("only dates after today count as upcoming", JSON.stringify(plan.future) === '["2|LVR"]', JSON.stringify(plan.future));
  t("past dates, today and unreadable dates are kept as the record", plan.past.sort().join(",") === "0|LVR,1|LVR|A,3|LVR", plan.past.join(","));
  t("another code that starts the same (LV) is not caught up in it", !plan.future.includes("2|LV") && !plan.past.includes("2|LV"));
  const pLV = W1.staffRemovalPlan("LV", TODAY);
  t("…nor, removing LV, is LVR", JSON.stringify(pLV.future) === '["2|LV"]' && pLV.past.length === 0 && pLV.leads.length === 0
    && pLV.tags.map(x => x.act.n).join() === "Golf", JSON.stringify(pLV.future) + JSON.stringify(pLV.past));
  W1.applyStaffRemoval(plan, true);
  t("remove and clear: off the roster", !W1.staff.some(s => s.c === "LVR") && W1.staff.length === 3);
  const W1acts = (() => { const w = world(); const W = LVR(w); W.applyStaffRemoval(W.staffRemovalPlan("LVR", TODAY), true); return { w, W }; })();
  const g = W1acts.w.acts.find(a => a.id === "g"), c = W1acts.w.acts.find(a => a.id === "c"), k = W1acts.w.acts.find(a => a.id === "k");
  t("…their leads are cleared, all three on Golf", g.lead === "" && g.sessALead === "" && g.sessBLead === "");
  t("…a split's P4 lead is cleared and its P1 lead left alone", c.sessBLead === "" && c.sessALead === "AAA" && c.lead === "AAA");
  t("…their additional-staff tags go, others stay", JSON.stringify(g.staff) === '["CCC","LV"]' && JSON.stringify(k.staff) === "[]");
  const sa1 = W1acts.W.sa;
  t("…their upcoming calendar entry goes", !("2|LVR" in sa1));
  t("…their past, today's and unreadable-date entries stay", "0|LVR" in sa1 && "1|LVR|A" in sa1 && "3|LVR" in sa1);
  t("…other people's entries on the same date stay", "2|CCC" in sa1 && "2|LV" in sa1);
  const w2 = world(), W2 = LVR(w2); W2.applyStaffRemoval(W2.staffRemovalPlan("LVR", TODAY), false);
  t("remove and leave: off the roster, nothing else touched", !W2.staff.some(s => s.c === "LVR")
    && w2.acts[0].lead === "LVR" && w2.acts[0].staff.includes("LVR") && "2|LVR" in W2.sa && Object.keys(W2.sa).length === 6);
  // The lead picker.
  const W3 = LVR(world());
  let picked = null;
  const s1 = W3._staffCodeSelect("AAA", v => { picked = v; }, "75px"), o0 = W3.opts(s1);
  t("picker (v187): before it is opened, only TBC and the current choice", o0.length === 2 && o0[0].v === "" && o0[1].v === "AAA" && o0[1].sel);
  const fire = (el, ev) => { if (el.on[ev]) el.on[ev](); };
  fire(s1, "focus"); fire(s1, "mousedown");
  const o1 = W3.opts(s1);
  t("picker: once opened, TBC first, then the roster, each once", o1[0].v === "" && o1[0].text === "TBC" && o1.length === 1 + 4
    && new Set(o1.map(o => o.v)).size === 5, JSON.stringify(o1.map(o => o.v)));
  t("picker: the stored code is the one selected", o1.filter(o => o.sel).map(o => o.v).join() === "AAA");
  s1.on.change({ target: { value: "CCC" } });
  t("picker: choosing someone hands their code back", picked === "CCC");
  const s2 = W3._staffCodeSelect("", () => {}); fire(s2, "keydown"); const o2 = W3.opts(s2);
  t("picker: an empty lead shows TBC", o2.filter(o => o.sel).map(o => o.v).join() === "");
  const s3 = W3._staffCodeSelect("Zorbo", () => {}); fire(s3, "touchstart"); const o3 = W3.opts(s3);
  t("picker: a code not on the roster stays visible and selected, marked", o3.some(o => o.v === "Zorbo" && o.sel && /not on roster/.test(o.text)));
  t("picker: …and the box is shown in red with a reason", s3.style.color === "var(--red)" && /not on the staff roster/.test(s3.attrs.title || ""));
  t("picker: a known code is not flagged", !W3._staffCodeSelect("AAA", () => {}).style.color);
  // Wiring in the page.
  t("the main Lead uses the roster picker", has('const ls=_staffCodeSelect(a.lead,v=>{a.lead=v;syncRosterToCalendar();ls.style.color="";ls.title="";},"75px"); // v170'));
  t("the Split panel's P1 and P4 leads use it too (no free text)",
    has('colA.appendChild(mkLeadSplit("Lead","sessALead"));') && has('colB.appendChild(mkLeadSplit("Lead","sessBLead"));') && !has('mkSplit("Lead code"'));
  t("removing staff goes through the dialog", has("onClick:()=>confirmStaffRemoval(s)},\"✕\")) // v170"));
  t("the old removal that deleted every date, past included, is gone", !has("Object.keys(sa).forEach(k=>{if(saCode(k)===sc)delete sa[k];});"));
}

// ════════════════════════════════════════════════════════════════════════════
// v171 — block set lists (runs at the end with P0: reading an .xlsx is async).
var BLK_SRC = [
  grab("function normEmail(", "\r\n", "normEmail"),
  grab("const BLOCK_SUBJECT_NAMES={", "};", "BLOCK_SUBJECT_NAMES"),
  grab("const BLOCK_FREE=", "\r\n", "BLOCK_FREE"),
  grab("async function _unzipXmlEntries(", "\r\n}", "_unzipXmlEntries"),
  grab("function _xmlUnescape(", "\r\n}", "_xmlUnescape"),
  grab("function _xmlRunsText(", "\r\n}", "_xmlRunsText"),
  grab("async function readXlsxSheets(", "\r\n}", "readXlsxSheets"),
  grab("function parseSetListSheets(", "\r\n}", "parseSetListSheets"),
  grab("function _nameKey(", "\r\n", "_nameKey"),
  grab("function _pupilYgNum(", "\r\n", "_pupilYgNum"),
  grab("function matchSetPupils(", "\r\n}", "matchSetPupils"),
  grab("function blockImportDiff(", "\r\n}", "blockImportDiff"),
  grab("function blockImportDefaults(", "\r\n}", "blockImportDefaults"),
  grab("function blockImportRows(", "\r\n}", "blockImportRows"),
  grab("function blockCurrent(", "\r\n}", "blockCurrent"),
  grab("function _blkHeaders(", "\r\n", "_blkHeaders"),
  grab("async function _blkPost(", "\r\n}", "_blkPost"),
  grab("async function blocksCommit(", "\r\n}", "blocksCommit")
].join("\n");
var BLK = w => new Function("W", `
  let pupils=W.pupils||[],staff=W.staff||[];const PFX=W.pfx||"lex12";const supaClient={url:"https://db.test",key:"k"};const fetch=W.fetch||(async()=>({ok:true}));
  ${BLK_SRC}
  return {readXlsxSheets,parseSetListSheets,matchSetPupils,blockImportDiff,blockImportDefaults,blockImportRows,blockCurrent,blocksCommit,_pupilYgNum};`)(w);
// A minimal .xlsx writer for invented workbooks: a zip (deflated, or stored for the names in
// `stored`) of the XML parts the reader looks at. Cells: strings → shared strings, numbers → values;
// a sheet may give its own raw XML to exercise inline strings, entities and gaps.
var mkZip = (files, stored) => {
  const zlib = require("zlib"), parts = [], cd = []; let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text, "utf8"), st = (stored || []).includes(name), data = st ? raw : zlib.deflateRawSync(raw), nb = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(st ? 0 : 8, 8);
    lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nb.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(st ? 0 : 8, 10);
    ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
    parts.push(lh, nb, data); cd.push(ch, nb); off += 30 + nb.length + data.length;
  }
  const cdb = Buffer.concat(cd), e = Buffer.alloc(22), n = Object.keys(files).length;
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(n, 8); e.writeUInt16LE(n, 10); e.writeUInt32LE(cdb.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cdb, e]);
};
var mkXlsx = (sheets, stored) => {
  const ss = [], si = s => { let i = ss.indexOf(s); if (i < 0) { ss.push(s); i = ss.length - 1; } return i; };
  const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const colL = i => { let s = ""; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  const files = {};
  sheets.forEach((sh, k) => {
    files["xl/worksheets/sheet" + (k + 1) + ".xml"] = sh.xml || ('<?xml version="1.0"?><worksheet><sheetData>' + sh.rows.map((r, ri) =>
      '<row r="' + (ri + 1) + '">' + r.map((c, ci) => c === "" || c == null ? "" : typeof c === "number"
        ? '<c r="' + colL(ci) + (ri + 1) + '"><v>' + c + '</v></c>' : '<c r="' + colL(ci) + (ri + 1) + '" t="s"><v>' + si(c) + '</v></c>').join("") + '</row>').join("") + '</sheetData></worksheet>');
  });
  files["xl/workbook.xml"] = '<workbook xmlns:r="x"><sheets>' + sheets.map((sh, k) => '<sheet name="' + esc(sh.name) + '" sheetId="' + (k + 1) + '" r:id="rId' + (k + 1) + '"/>').join("") + '</sheets></workbook>';
  files["xl/_rels/workbook.xml.rels"] = '<Relationships>' + sheets.map((sh, k) => '<Relationship Id="rId' + (k + 1) + '" Target="worksheets/sheet' + (k + 1) + '.xml"/>').join("") + '</Relationships>';
  files["xl/sharedStrings.xml"] = '<sst>' + ss.map(s => '<si><t>' + esc(s) + '</t></si>').join("") + '</sst>';
  files["docProps/thumbnail.jpeg"] = "not xml";
  return mkZip(files, stored);
};
// An invented set list in the iSAMS shape. dob is a real-looking column that must never be read.
var mkSetSheet = (code, teacher, rows) => ({ name: code.replace(/\//g, "-") + " - (13)", rows: [
  [code + " - Set List (" + code + ") - Mx TEACHER (" + teacher + ")"],
  ["Surname", "Forename (Firstname)", "Date of Birth", "Academic House", "Year Group Code", "House Code"],
  ...rows.map(r => [r[0], r[1], 38000 + r[0].length, "Manor", "13", "M"]),
  ["Total: " + rows.length + "   |   Boys: 0   |   Girls: 0"], ["Average Age: 17.5   |   Max Age: 18.0   |   Min Age: 17.0"]] });
async function blockTests() {
  S("v171 — Block set lists (import)");
  // Invented pupils — this file is in a public repository.
  const pupils = [
    { forename: "Ada", pref: "", surname: "Quill", yg: "Year 13", email: "ada.q@x.com" },
    { forename: "Benedict", pref: "Ben", surname: "Rook", yg: "Year 13", email: "ben.r@x.com" },
    { forename: "Chloé", pref: "", surname: "Stave", yg: "Year 13", email: "chloe.s@x.com" },
    { forename: "Dan", pref: "", surname: "Twill", yg: "Year 13", email: "dan.t1@x.com" },
    { forename: "Dan", pref: "", surname: "Twill", yg: "Year 13", email: "dan.t2@x.com" },
    { forename: "Eve", pref: "", surname: "Umber", yg: "Year 12", email: "eve.u@x.com" },
    { forename: "Fay", pref: "", surname: "Vole", yg: "Year 13", email: "fay.v@x.com" },
    { forename: "Kit", pref: "", surname: "Wren", yg: "Year 13", email: "kit.w@x.com" }    // known by the bracketed name only
  ];
  const staff = [{ c: "TCH", n: "Tee Chair" }, { c: "OTH", n: "Oth Er" }];
  const B = BLK({ pupils, staff });
  // Reader
  const buf = mkXlsx([
    mkSetSheet("PSY/13/A", "TCH", [["Quill", "Ada"], ["Rook", "Benedict (Ben)"], ["Stave", "Chloe"], ["Wren", "Christopher (Kit)"]]),
    mkSetSheet("ART/13/A", "NEW", [["Vole", "Fay"], ["Rook", "Ben"]]),
    mkSetSheet("BUS/13/B", "OTH", [["Twill", "Dan"], ["Umber", "Eve"], ["Nobody", "Here"], ["Quill", "Ada"], ["Quill", "Ada"]]),
    { name: "Raw & odd", xml: '<worksheet><sheetData><row r="2"><c r="A2" t="inlineStr"><is><t>R&amp;D</t><rPh><t>x</t></rPh></is></c><c r="C2" s="1"/>' +
      '<c r="D2"><v>4.5</v></c></row><row r="3" spans="1:2"/></sheetData></worksheet>' }
  ], ["xl/worksheets/sheet1.xml"]);
  const sheets = await B.readXlsxSheets(buf);
  t("reads every sheet, in workbook order", sheets.map(s => s.name).join("|") === "PSY-13-A - (13)|ART-13-A - (13)|BUS-13-B - (13)|Raw & odd");
  t("reads a stored entry and a deflated one alike", sheets[0].rows[2][0] === "Quill" && sheets[1].rows[2][0] === "Vole");
  t("shared strings, numbers and the header row come back as text", sheets[0].rows[1][0] === "Surname" && /^\d+$/.test(sheets[0].rows[2][2]));
  const raw = sheets[3].rows;
  t("inline strings, entities and phonetic hints", raw[1][0] === "R&D");
  t("row and column gaps keep positions (A2, D2)", raw.length >= 2 && raw[0].length === 0 && raw[1][3] === "4.5" && raw[1][1] === "");
  let threw = ""; try { await B.readXlsxSheets(Buffer.from("not a zip at all")); } catch (e) { threw = e.message; }
  t("a file that isn't an .xlsx is refused with a plain message", /isn't an Excel/.test(threw), threw);
  // Parse
  const P = B.parseSetListSheets(sheets);
  t("one set per set-list sheet; the odd sheet is reported, not guessed", P.sets.length === 3 && P.problems.length === 1 && P.problems[0].sheet === "Raw & odd");
  const psy = P.sets[0];
  t("set code, subject, year, block and teacher from the first cell",
    psy.setCode === "PSY/13/A" && psy.subjectCode === "PSY" && psy.yg === "13" && psy.block === "A" && psy.teacher === "TCH");
  t("footer rows are not pupils", psy.pupils.length === 4 && P.sets[2].pupils.length === 5);
  t("a bracketed first name is kept apart from the forename", psy.pupils[1].forename === "Benedict" && psy.pupils[1].alt === "Ben");
  t("Date of Birth (and every other column) is never read", P.sets.every(s => s.pupils.every(r => Object.keys(r).join() === "surname,forename,alt"))
    && !JSON.stringify(P).includes("380"));
  const P2 = B.parseSetListSheets([{ name: "x", rows: [["MATH/13/C2 - Set List (MATH/13/C2) - Mx A (AB)"], ["Surname", "Forename (Firstname)"], ["Quill", "Ada"]] }]);
  t("a set code with a suffix after the block letter", P2.sets[0].setCode === "MATH/13/C2" && P2.sets[0].block === "C");
  // Match
  const M = B.matchSetPupils(P, {});
  const set = code => M.members.filter(m => m.setCode === code).map(m => m.email).sort().join();
  t("forename, bracketed name, preferred name and accents all match", set("PSY/13/A") === "ada.q@x.com,ben.r@x.com,chloe.s@x.com,kit.w@x.com", set("PSY/13/A"));
  t("a pupil in two sets of one block is a clash", M.clashes.length === 1 && M.clashes[0].email === "ben.r@x.com" && M.clashes[0].sets.join() === "PSY/13/A,ART/13/A");
  t("two roster pupils with one name are not guessed", M.unmatched.some(u => u.row.surname === "Twill" && u.candidates.length === 2));
  t("a pupil in another year group doesn't match", M.unmatched.some(u => u.row.surname === "Umber" && /no pupil/.test(u.why)));
  t("a name nobody has is listed", M.unmatched.some(u => u.row.surname === "Nobody"));
  t("listed twice in one set counts once", M.members.filter(m => m.email === "ada.q@x.com" && m.block === "B").length === 1);
  const twill = M.unmatched.find(u => u.row.surname === "Twill"), umber = M.unmatched.find(u => u.row.surname === "Umber"), nob = M.unmatched.find(u => u.row.surname === "Nobody");
  const M2 = B.matchSetPupils(P, { [twill.key]: "dan.t2@x.com", [umber.key]: "", [nob.key]: "" });
  t("a choice on the review screen settles a name", M2.members.some(m => m.email === "dan.t2@x.com" && m.setCode === "BUS/13/B") && !M2.unmatched.length);
  t("…and 'leave out' leaves it out", !M2.members.some(m => m.email === "eve.u@x.com"));
  // Defaults, rows, current batch, diff
  const D = B.blockImportDefaults(P, { sets: [] });
  t("lead defaults to the teacher when they're on the LEX roster", D.sets["PSY/13/A"].lead === "TCH" && D.sets["BUS/13/B"].lead === "OTH");
  t("…and to TBC when they aren't — staff are never created", D.sets["ART/13/A"].lead === "");
  t("subject names offered from the built-in list", D.sets["PSY/13/A"].subject === "Psychology");
  t("Supported Study starts as the fallback in every block", D.free["13"].A.subject === "Y13 Supported Study" && D.free["13"].B.subject === "Y13 Supported Study"
    && D.free["13"].A.lead === "" && Object.keys(D.free["13"]).join() === "A,B");
  const prev = { sets: [{ yg: "13", set_code: "PSY/13/A", subject_code: "PSY", subject: "Psych (A level)", lead: "OTH", venue: "PY01" },
    { yg: "13", set_code: "HSC/13/D", subject_code: "ART", subject: "Fine Art", lead: "", venue: "" },
    { yg: "13", set_code: "__FREE__", block: "*", subject: "Study", lead: "TCH", venue: "Library" },
    { yg: "13", set_code: "__FREE__", block: "B", subject: "Study B", lead: "OTH", venue: "Hall" }] };
  const D2 = B.blockImportDefaults(P, prev);
  t("a re-import keeps the lead, venue and name chosen last time", D2.sets["PSY/13/A"].lead === "OTH" && D2.sets["PSY/13/A"].venue === "PY01" && D2.sets["PSY/13/A"].subject === "Psych (A level)");
  t("a name saved for a subject code is offered for its other sets", D2.sets["ART/13/A"].subject === "Fine Art");
  t("…and Supported Study's, per block (a year-wide row still counts)", D2.free["13"].A.subject === "Study" && D2.free["13"].A.lead === "TCH"
    && D2.free["13"].B.subject === "Study B" && D2.free["13"].B.venue === "Hall");
  const R = B.blockImportRows(P, M2, D, "B2");
  t("rows: every set, a Supported Study row per block, every member, one batch",
    R.sets.length === 5 && R.sets.filter(s => s.set_code === "__FREE__").map(s => s.block).sort().join() === "A,B" && R.members.length === M2.members.length
    && [...R.sets, ...R.members].every(r => r.batch === "B2" && r.pfx === "lex12"));
  const old = [{ yg: "13", batch: "B1", block: "A", set_code: "PSY/13/A" }, { yg: "12", batch: "B0", block: "A", set_code: "X/12/A" }];
  const oldM = [{ yg: "13", batch: "B1", block: "A", email: "ada.q@x.com", set_code: "PSY/13/A" }, { yg: "13", batch: "B1", block: "A", email: "fay.v@x.com", set_code: "PSY/13/A" },
    { yg: "13", batch: "B1", block: "B", email: "gone@x.com", set_code: "BUS/13/B" }, { yg: "12", batch: "B0", block: "A", email: "eve.u@x.com", set_code: "X/12/A" },
    { yg: "13", batch: "B3", block: "A", email: "half@x.com", set_code: "PSY/13/A" }];   // an import that never finished
  const C = B.blockCurrent(old, oldM);
  t("the current import is the newest batch with sets rows, per year group", C.batches["13"] === "B1" && C.batches["12"] === "B0");
  t("members of an unfinished import are ignored", !C.members.some(m => m.email === "half@x.com") && C.members.length === 4);
  const d = B.blockImportDiff(M2.members, C.members);
  t("diff: joiners, movers and leavers", d.joiners.some(x => x.email === "ben.r@x.com") && d.moves.some(x => x.email === "fay.v@x.com" && x.from === "PSY/13/A" && x.to === "ART/13/A")
    && d.leavers.some(x => x.email === "gone@x.com"));
  t("…and another year group is not touched by it", !d.leavers.some(x => x.email === "eve.u@x.com"));
  // Commit order: members, then sets (the switch), then tidy.
  const calls = [];
  const BC = BLK({ pupils, staff, fetch: async (url, o) => { calls.push((o.method || "GET") + " " + url.split("/rest/v1/")[1]); return { ok: true, text: async () => "" }; } });
  await BC.blocksCommit(R);
  t("commit writes members first, then sets, then removes older batches",
    /^POST lex_block_members/.test(calls[0]) && /^POST lex_block_sets/.test(calls[1]) && calls.slice(2).every(c => /^DELETE .*batch=neq\.B2/.test(c)) && calls.length === 4, calls.join(" ; "));
  const calls2 = [];
  const BF = BLK({ pupils, staff, fetch: async (url, o) => { calls2.push((o.method || "GET") + " " + url.split("/rest/v1/")[1]); return /members/.test(url) ? { ok: false, status: 500, text: async () => "boom" } : { ok: true, text: async () => "" }; } });
  let err = ""; try { await BF.blocksCommit(R); } catch (e) { err = e.message; }
  t("if the members can't be written, the sets are never switched", /lex_block_members/.test(err) && !calls2.some(c => /lex_block_sets/.test(c)));
  // Page wiring
  t("Settings has a Blocks tab", has('{id:"blocks",l:"🧱 Blocks"}') && has('else if(adminSub==="blocks")renderAdminBlocks(container); // v171'));
  t("the setup SQL keys both tables by batch (so an import switches in one step)",
    has("primary key (pfx, yg, batch, block, set_code)") && has("primary key (pfx, yg, batch, block, email)"));
}

// ════════════════════════════════════════════════════════════════════════════
// v172 — the block timetable in use. Invented data only: set lists never come near this file.
var USE_SRC = [
  grab("function normEmail(", "\r\n", "normEmail"),
  grab("function parseDateDmy(", "\r\n}", "parseDateDmy"),
  grab("function _todayYmd(", "\r\n", "_todayYmd"),
  grab("function _diHasHappened(", "\r\n}", "_diHasHappened"),
  grab("function isSplitAct(", "\r\n", "isSplitAct"),
  grab("function saKeysForDate(", "\r\n}", "saKeysForDate"),
  grab("function saGet(", "\r\n", "saGet"),
  grab("function saCode(", "\r\n", "saCode"),
  grab("function saSet(", "\r\n}", "saSet"),
  grab("const LEX_TIME_FULL=", "\r\n", "LEX times"),
  grab("function actSessions(act,email,di){", "\r\n}", "actSessions"),
  grab("const BLOCK_FREE=", "\r\n", "BLOCK_FREE"),
  grab("function parseSetListSheets(", "\r\n}", "parseSetListSheets"),
  grab("function actBlockFor(", "\r\n}", "actBlockFor"),
  grab("let _blkIdx=null", "\r\n", "_blkIdx"),
  grab("function _blockMemberIndex(", "\r\n}", "_blockMemberIndex"),
  grab("function _blockFreeRow(", "\r\n}", "_blockFreeRow"),
  grab("function blockDetailFor(", "\r\n}", "blockDetailFor"),
  grab("function blockSessionSets(", "\r\n}", "blockSessionSets"),
  grab("function blockSupportFor(", "\r\n}", "blockSupportFor"),
  grab("function _blockLive(", "\r\n", "_blockLive"),
  grab("function _blockSetOption(", "\r\n", "_blockSetOption"),
  grab("function blockSetHas(", "\r\n}", "blockSetHas"),
  grab("function _blockSessionsOf(", "\r\n", "_blockSessionsOf"),
  grab("function blockPupilSetsText(", "\r\n}", "blockPupilSetsText"),
  grab("function blockStaffLines(", "\r\n}", "blockStaffLines"),
  grab("function blockNoticeLines(", "\r\n}", "blockNoticeLines"),
  grab("function blockSwitchPlan(", "\r\n}", "blockSwitchPlan"),
  grab("function applyBlockSwitch(", "\r\n}", "applyBlockSwitch"),
  grab("function undoBlockSwitch(", "\r\n}", "undoBlockSwitch"),
  grab("function parseLeadsVenuesSheets(", "\r\n}", "parseLeadsVenuesSheets"),
  grab("function applyLeadsVenues(", "\r\n}", "applyLeadsVenues"),
  grab("function _blockGuessMapping(", "\r\n}", "_blockGuessMapping")
].join("\n");
var USE = w => new Function("W", `
  let acts=W.acts||[],staff=W.staff||[],sa=W.sa||{},dates=W.dates||[],venues=W.venues||[],blockData=W.blockData||{batches:{},sets:[],members:[]};
  function invalidateCaches(){}
  function findActByName_exact(n){return acts.find(a=>a.n===n)||null;}
  function getEffectiveAllocOnDate(ne,di){return (W.alloc||{})[di+"|"+ne]||null;}
  function buildEngMap(){return {};}
  ${USE_SRC}
  return {actBlockFor,blockDetailFor,blockSessionSets,blockSetHas,blockPupilSetsText,blockStaffLines,blockNoticeLines,blockSwitchPlan,
    applyBlockSwitch,undoBlockSwitch,parseLeadsVenuesSheets,applyLeadsVenues,_blockGuessMapping,actSessions,parseSetListSheets,_blockLive,_blockSetOption,
    get sa(){return sa;},get acts(){return acts;},setBlockData(v){blockData=v;}};`)(w);
function blockUseTests() {
  S("v172 — Block timetable in use (resolver, registers, switch)");
  // Invented names and codes — this file is in a public repository.
  const P = USE({}).parseSetListSheets([
    { name: "a", rows: [["SS/11/BLOCK A - Set List (SS/11/BA) - Mrs A (MHC)"], ["Surname", "Forename (Firstname)"], ["Quill", "Ada"]] },
    { name: "b", rows: [["ART/11/CB - Set List (ART/11/CB) - Mr B (DRP)"], ["Surname", "Forename (Firstname)"]] },
    { name: "c", rows: [["CiM/11/D - Set List (CiM/11/D) - Mr C (AST)"], ["Surname", "Forename (Firstname)"]] }]);
  t("the set code is the one in 'Set List (…)', and 'BLOCK A' gives the block", P.sets[0].setCode === "SS/11/BA" && P.sets[0].block === "A" && P.sets[0].subjectCode === "SS" && P.sets[0].yg === "11");
  t("a two-letter set suffix keeps the block letter first (ART/11/CB → C)", P.sets[1].block === "C" && P.sets[1].setCode === "ART/11/CB");
  t("lower-case subject codes are read", P.sets[2].subjectCode === "CIM" && P.sets[2].block === "D");
  const staff = ["TCH", "NEW1", "OTH", "FRL", "OLD"].map(c => ({ c, n: "Mx " + c }));
  const venues = [{ name: "PY01" }, { name: "Hall" }, { name: "Foyer" }];
  const bd = { batches: { "13": "B1" }, sets: [
    { yg: "13", block: "A", set_code: "PSY/13/A", subject: "Psychology", lead: "TCH", venue: "PY01" },
    { yg: "13", block: "A", set_code: "ART/13/A", subject: "Art", lead: "NEW1", venue: "Hall" },
    { yg: "13", block: "B", set_code: "BUS/13/B", subject: "Business", lead: "OTH", venue: "" },
    { yg: "13", block: "A", set_code: "__FREE__", subject: "Y13 Supported Study", lead: "FRL", venue: "Foyer" },
    { yg: "13", block: "B", set_code: "__FREE__", subject: "Y13 Supported Study", lead: "", venue: "" }],
    members: [{ yg: "13", block: "A", email: "ada@x.com", setCode: "PSY/13/A" }, { yg: "13", block: "B", email: "ada@x.com", setCode: "BUS/13/B" },
      { yg: "13", block: "A", email: "ben@x.com", setCode: "ART/13/A" }] };
  const dates = [{ full: "12/09/2026", label: "Sat 12 Sep" }, { full: "03/10/2026", label: "Sat 3 Oct" }];
  const split = () => ({ id: "t1", n: "LT A then B", sessA: "LT A", sessB: "LT B", di: [0, 1], yg: "13" });
  const act = Object.assign(split(), { blocks: { yg: "13", A: "A", B: "B" } });
  const W = USE({ acts: [act], staff, venues, dates, blockData: bd });
  const dA = W.blockDetailFor("Ada@x.com", 1, "A", act), dB = W.blockDetailFor("ben@x.com", 1, "B", act);
  t("a pupil's set in a block: subject, lead, room", dA.subject === "Psychology" && dA.lead === "TCH" && dA.venue === "PY01" && !dA.free && dA.block === "A");
  t("no set in that block → Supported Study, with that block's own row", dB.free && dB.subject === "Y13 Supported Study" && dB.block === "B" && dB.lead === "");
  t("an activity not switched to blocks resolves to nothing", W.blockDetailFor("ada@x.com", 1, "A", split()) === null);
  t("…nor one whose year group has no set lists loaded", W.blockDetailFor("ada@x.com", 1, "A", Object.assign(split(), { blocks: { yg: "11", A: "A", B: "B" } })) === null);
  const ss = W.actSessions(act, "ada@x.com", 1);
  t("a pupil's sessions become their sets (P1 Block A · Psychology, P4 Block B · Business)",
    ss.length === 2 && ss[0].name === "Block A · Psychology" && ss[0].venue === "PY01" && ss[0].lead === "Mx TCH" && ss[1].name === "Block B · Business" && ss[1].label === "P4");
  t("without a pupil, the split shows as before", W.actSessions(act).map(s => s.name).join() === "LT A,LT B");
  const whole = { n: "LT C", sessA: "LT C", sessB: "LT C", di: [1], blocks: { yg: "13", A: "A", B: "A" } };
  t("a whole-day block is one session, from its block", (s => s.length === 1 && s[0].name === "Block A · Art" && s[0].time === "09:00–12:30")(W.actSessions(whole, "ben@x.com", 1)));
  t("sets text for a table or letter", W.blockPupilSetsText(act, "ada@x.com", 1) === "P1 Psychology · P4 Business");
  t("a set register holds its members only", W.blockSetHas("13", "A", "PSY/13/A", "ada@x.com") && !W.blockSetHas("13", "A", "PSY/13/A", "ben@x.com"));
  t("the Supported Study register holds exactly those in no set of the block", W.blockSetHas("13", "B", "__FREE__", "ben@x.com") && !W.blockSetHas("13", "B", "__FREE__", "ada@x.com"));
  t("every set in a session, then Supported Study", W.blockSessionSets(act, "A").map(s => s.set_code).join() === "ART/13/A,PSY/13/A,__FREE__");
  t("a lead's schedule shows their set", JSON.stringify(W.blockStaffLines("TCH", "LT A", 1, "A")) === '["Block A · Psychology · PY01"]');
  const nl = W.blockNoticeLines(act).join("\n");
  t("the Friday notice lists each session's sets with room and lead", /P1 Block A:/.test(nl) && /Psychology — PY01 \(Mx TCH\)/.test(nl) && /P4 Block B:/.test(nl) && /Business — venue TBC \(Mx OTH\)/.test(nl));
  // The switch
  const sw = split();
  const sa = { "1|OLD|A": { act: "LT A", role: "support" }, "1|TCH|A": { act: "Golf", role: "lead" }, "1|OTH|B": { act: "LT B", role: "support" },
    "0|OLD|A": { act: "LT A", role: "support" } };
  const WS = USE({ acts: [sw], staff, venues, dates, blockData: bd, sa });
  const plan = WS.blockSwitchPlan(sw, { yg: "13", A: "A", B: "B" }, 20260929);
  t("only dates still to come are switched", JSON.stringify(plan.dates) === "[1]");
  t("set leads not yet on the session go on", plan.add.map(x => x.key).sort().join() === "1|FRL|A,1|NEW1|A", plan.add.map(x => x.key).join());
  t("someone already on the session who leads a set stays, with nothing added", !plan.add.some(x => x.code === "OTH") && !plan.remove.some(x => x.code === "OTH"));
  t("staff on the session who don't lead a set come off", plan.remove.map(x => x.key).join() === "1|OLD|A");
  t("a lead already down for something else is a clash, left alone", plan.clashes.length === 1 && plan.clashes[0].code === "TCH" && plan.clashes[0].onto === "Golf");
  t("a set or Supported Study with no lead is listed", plan.noLead.length === 1 && plan.noLead[0].sess === "B" && plan.noLead[0].set === "__FREE__");
  WS.applyBlockSwitch(sw, plan);
  t("switching puts the leads on as leads, and takes the others off", WS.sa["1|NEW1|A"].act === "LT A" && WS.sa["1|NEW1|A"].role === "lead" && !("1|OLD|A" in WS.sa));
  t("…never touches past dates or the clash", WS.sa["0|OLD|A"].act === "LT A" && WS.sa["1|TCH|A"].act === "Golf");
  t("…and marks the activity as running on blocks", sw.blocks.A === "A" && sw.blocks.B === "B" && sw.blocksUndo.added.length === 2);
  WS.sa["1|FRL|A"] = { act: "Chess", role: "lead" };   // changed since the switch
  const u = WS.undoBlockSwitch(sw);
  t("switching back undoes it: leads off, staff back, a split again", !("1|NEW1|A" in WS.sa) && WS.sa["1|OLD|A"].act === "LT A" && !sw.blocks && !sw.blocksUndo);
  t("…but leaves anything changed since", WS.sa["1|FRL|A"].act === "Chess" && u.off === 1 && u.back === 1);
  const W2 = USE({ acts: [], staff, venues, dates, blockData: { batches: { "13": "B" }, sets: [
    { yg: "13", block: "A", set_code: "X/13/A", subject: "X", lead: "TCH" }, { yg: "13", block: "A", set_code: "Y/13/A", subject: "Y", lead: "TCH" }], members: [] } });
  t("one person leading two sets in a session is flagged", W2.blockSwitchPlan(split(), { yg: "13", A: "A", B: "A" }, 20260929).twoSets.some(x => x.code === "TCH" && x.subjects.length === 2));
  t("block guesses from the name: 'A then B' split, 'THINK C' whole day",
    JSON.stringify(W._blockGuessMapping({ n: "Y13 LEX THINK C then D", sessA: "x", sessB: "y" }, "13")) === '{"yg":"13","A":"C","B":"D"}'
    && W._blockGuessMapping({ n: "Y11 LEX THINK C", sessA: "Y11 LEX THINK C", sessB: "Y11 LEX THINK C" }, "11").A === "C"
    && W._blockGuessMapping({ n: "Golf", sessA: "Golf", sessB: "Golf" }, "13").A === "");
  // The confirmed leads and venues spreadsheet
  const parsed = { sets: [{ setCode: "PSY/13/A", yg: "13" }, { setCode: "ART/13/A", yg: "13" }, { setCode: "BUS/13/B", yg: "13" }] };
  const L = W.parseLeadsVenuesSheets([{ name: "Y13 sets", rows: [["Title"], ["How to"], ["Mapping"],
    ["Block", "Code", "Subject (as pupils will see it)", "iSAMS set", "iSAMS teacher", "Pupils", "LEX lead", "If not on roster: name", "Venue", "Notes"],
    ["A", "PSY", "Psychology (A level)", "PSY/13/A", "TCH", "8", "TCH – Chair", "", "PY01", ""],
    ["A", "ART", "", "ART/13/A", "ZZ", "4", "Not on roster", "Mx Visitor", "Studio 9", ""],
    ["C", "GEO", "Geography", "GEO/13/C", "OTH", "5", "OTH – Other", "", "Hall", ""],
    ["A", "SS", "Y13 Supported Study", "(pupils with no set in this block)", "—", "11", "FRL – Frl", "", "Foyer", ""],
    ["B", "SS", "Y13 Supported Study", "(pupils with no set in this block)", "—", "18", "FRL – Frl", "", "Foyer", ""],
    ["", "", "", "", "", "", "", "", "", "", "", "", "OTH – Other"]] }], parsed);
  t("leads file: a set's lead code, venue and name are read", L.sets["PSY/13/A"].lead === "TCH" && L.sets["PSY/13/A"].venue === "PY01" && L.sets["PSY/13/A"].subject === "Psychology (A level)");
  t("…a lead not on the roster is left TBC and listed", L.sets["ART/13/A"].lead === "" && L.problems.some(p => /ART\/13\/A: lead .*isn't on the LEX roster/.test(p)));
  t("…a room that isn't a LEX venue is left TBC and listed", L.sets["ART/13/A"].venue === "" && L.problems.some(p => /Studio 9/.test(p)));
  t("…a set not in the set lists is listed, not invented", !L.sets["GEO/13/C"] && L.problems.some(p => /GEO\/13\/C is in the leads file but not in the set lists/.test(p)));
  t("…a set with no row is listed", L.problems.some(p => /No row for BUS\/13\/B/.test(p)));
  t("…Supported Study rows go to their blocks", L.free["13"].A.lead === "FRL" && L.free["13"].B.venue === "Foyer");
  t("…the side lists (dropdown sources) are ignored", L.applied === 4);
  const ch = { sets: { "PSY/13/A": { subject: "Psychology", lead: "OTH", venue: "" }, "ART/13/A": { subject: "Art", lead: "NEW1", venue: "Hall" } },
    free: { "13": { A: { subject: "Y13 Supported Study", lead: "", venue: "" } } } };
  W.applyLeadsVenues(ch, L);
  t("applying: lead and venue from the file, TBC included", ch.sets["PSY/13/A"].lead === "TCH" && ch.sets["ART/13/A"].lead === "" && ch.sets["ART/13/A"].venue === "");
  t("…the subject name only where the file gives one", ch.sets["PSY/13/A"].subject === "Psychology (A level)" && ch.sets["ART/13/A"].subject === "Art");
  t("…and Supported Study per block", ch.free["13"].A.lead === "FRL" && ch.free["13"].A.venue === "Foyer");
  // Wiring in the page
  t("every view loads the set lists after the cloud load, and keeps its copy on a failed read",
    has("  try{await blocksLoad();}catch(_){} // v172") && has('_loadKey("blocks",null,') && has("A failed read keeps what this device already has"));
  t("My LEX passes the pupil and date to the session helper", has("return actSessions(row.act,row.ne,row.di).map("));
  t("the public timetable shows the pupil's own sets", has("actSessions(actObj,ne,di).some(s2=>s2.block)"));
  t("the Friday notice lists sets", has("const _bl=blockNoticeLines(act);"));
  t("the parent-letter export adds each pupil's sets", has("blockPupilSetsText(findActByName_exact(n),r.ne,di)"));
  t("the Staff Portal offers a register per set and filters it",
    has("value:_blockSetOption(a,sess,comp,st.block,st.set_code)") && has("blockSetHas(blkSet.yg,blkSet.block,blkSet.setCode,p.email)"));
  // v173: support staff and single registration
  const sup = Object.assign(split(), { blocks: { yg: "13", A: "A", B: "B", support: { "A|OLD": "__FREE__", "B|NEW1": "BUS/13/B" } } });
  const W3 = USE({ acts: [sup], staff, venues, dates, blockData: bd });
  t("a support person linked to a set is listed on it, in that session only",
    JSON.stringify(W3.blockSessionSets(sup, "A").find(s => s.set_code === "__FREE__").support) === '["OLD"]'
    && !W3.blockSessionSets(sup, "A").some(s => s.set_code !== "__FREE__" && s.support.length)
    && JSON.stringify(W3.blockSessionSets(sup, "B").find(s => s.set_code === "BUS/13/B").support) === '["NEW1"]');
  t("…and their schedule shows the class they support", JSON.stringify(W3.blockStaffLines("OLD", "LT A", 1, "A")) === '["Supporting · Block A · Y13 Supported Study · Foyer"]');
  t("…but not in the other session", W3.blockStaffLines("OLD", "LT B", 1, "B").length === 0);
  t("support links don't change the sets themselves", !("support" in bd.sets[0]));
  t("a switched activity with set lists loaded has set registers only", W3._blockLive(sup) && !W3._blockLive(split())
    && !W3._blockLive(Object.assign(split(), { blocks: { yg: "11", A: "A", B: "B" } })));
  t("a set register's option names year, block, set, session and session name", W3._blockSetOption(sup, "A", "LT A", "A", "PSY/13/A") === "set:13|A|PSY/13/A|A|LT A"
    && W3._blockSetOption(sup, "", "LT", "C", "X/13/C") === "set:13|C|X/13/C|AB|LT");
  t("the Staff Portal doesn't offer a block activity's whole-session register (double registration)",
    has("if(_blockLive(a))return; // v173") && has("&&!_blockLive(findActByName_exact(n))"));
  t("…lists the signed-in person's own set registers first", has('"── Your registers ──"'));
  t("…and 'find a pupil' opens their set register", has("const target=setVals.find(v=>opts.includes(v))||"));
  t("support staff are linked to a set on the Blocks screen", has('logAction("BLOCKS_SUPPORT",'));
  t("…and a lead's schedule shows their set", has("blockStaffLines(s.c,n,rowDi,rowSess)"));
  t("the admin register shows each pupil's sets", has('if(act&&act.blocks)hdrCols.push("Sets");'));
  t("staff on the session who don't lead a set stay on unless Gideon ticks the box", has("const p2=off.checked?plan:Object.assign({},plan,{remove:[]});")
    && has("applyBlockSwitch(a,p2);"));
}

// ════════════════════════════════════════════════════════════════════════════
S("v174 — Set lists in the backup; block-timetable gaps before each Saturday");
{
  // Invented data only.
  const BK_SRC = [grab("function normEmail(", "\r\n", "normEmail"), grab("function blockCurrent(", "\r\n}", "blockCurrent"),
    grab("function blockBackupPayload(", "\r\n}", "blockBackupPayload"), grab("function blockRestoreRows(", "\r\n}", "blockRestoreRows")].join("\n");
  const RT = bd => new Function("BD", `const PFX="lex12";let blockData=BD;${BK_SRC}\nreturn {blockCurrent,blockBackupPayload,blockRestoreRows};`)(bd);
  const bd = { batches: { "13": "2026-09-29T10:00:00Z", "11": "2026-09-29T11:00:00Z" }, sets: [
    { yg: "13", batch: "2026-09-29T10:00:00Z", block: "A", set_code: "PSY/13/A", subject_code: "PSY", subject: "Psychology", lead: "TCH", venue: "PY01", teacher: "TCH" },
    { yg: "13", batch: "2026-09-29T10:00:00Z", block: "A", set_code: "__FREE__", subject_code: "", subject: "Y13 Supported Study", lead: "FRL", venue: "Foyer", teacher: "" },
    { yg: "11", batch: "2026-09-29T11:00:00Z", block: "B", set_code: "HIS/11/B", subject_code: "HIS", subject: "History", lead: "OTH", venue: "Hi01", teacher: "OTH" }],
    members: [{ yg: "13", block: "A", email: "ada@x.com", setCode: "PSY/13/A" }, { yg: "11", block: "B", email: "eve@x.com", setCode: "HIS/11/B" }] };
  const R1 = RT(bd);
  const saved = JSON.parse(JSON.stringify({ blocks: R1.blockBackupPayload() })).blocks;   // through the file
  const rows = R1.blockRestoreRows(saved, "2026-10-01T09:00:00Z");
  const back = R1.blockCurrent(rows.sets, rows.members);
  const key = s => [s.yg, s.block, s.set_code, s.subject, s.lead, s.venue, s.teacher].join("|");
  t("backup round-trip keeps every set, its subject, lead, room and teacher", JSON.stringify(back.sets.map(key).sort()) === JSON.stringify(bd.sets.map(key).sort()));
  t("…and every pupil's set", JSON.stringify(back.members.map(m => m.yg + m.block + m.email + m.setCode).sort()) === JSON.stringify(bd.members.map(m => m.yg + m.block + m.email + m.setCode).sort()));
  t("…restored as one new batch per year group (so it switches in one step)", back.batches["13"] === "2026-10-01T09:00:00Z" && back.batches["11"] === "2026-10-01T09:00:00Z"
    && rows.sets.concat(rows.members).every(r => r.pfx === "lex12"));
  t("a backup without set lists restores nothing: the current ones are kept", R1.blockRestoreRows(undefined, "x") === null && R1.blockRestoreRows({ sets: [] }, "x") === null);
  t("the backup includes the set lists, refreshed first", has("blocks:blockBackupPayload() // v174") && has("try{await blocksLoad();}catch(_){} // v174"));
  t("restore writes them back only when the backup has them", has("const _br=blockRestoreRows(data.blocks,new Date().toISOString());") && has("if(_br&&!supaClient){") && has("else if(_br){"));
  // Before each Saturday: block-timetable gaps
  const dates = [{ full: "03/10/2026", half: "A1" }, { full: "10/10/2026", half: "A1" }];
  const acts = [{ n: "LT A then B", di: [0], sess: "A+B", sessA: "LT A", sessB: "LT B", cap: 50, blocks: { yg: "13", A: "A", B: "B" } },
    { n: "Y11 Day", di: [1], sess: "A+B", sessA: "Y11 Day", sessB: "Y11 Day", cap: 50, blocks: { yg: "11", A: "C", B: "C" } }];
  const pupils = [{ email: "ada@x.com", yg: "Year 13" }, { email: "bo@x.com", yg: "Year 13" }, { email: "eve@x.com", yg: "Year 11" }];
  const ado = { "0|ada@x.com": "LT A then B", "0|bo@x.com": "LT A then B", "1|eve@x.com": "Y11 Day" };
  const bd2 = { batches: { "13": "B" }, sets: [
    { yg: "13", block: "A", set_code: "PSY/13/A", subject: "Psychology", lead: "TCH" }, { yg: "13", block: "B", set_code: "BUS/13/B", subject: "Business", lead: "OTH" },
    { yg: "13", block: "A", set_code: "__FREE__", subject: "Y13 Supported Study", lead: "FRL" }],
    members: [{ yg: "13", block: "A", email: "ada@x.com", setCode: "PSY/13/A" }, { yg: "13", block: "B", email: "ada@x.com", setCode: "BUS/13/B" }] };
  const g = CHK({ dates, acts, pupils, ado, staff: [{ c: "TCH" }, { c: "OTH" }, { c: "FRL" }], blockData: bd2, today: 20260929 }).blockGaps;
  t("a block activity whose year group has no set lists is listed", g.some(x => x.act === "Y11 Day" && /no set lists imported for Year 11/.test(x.why)));
  t("a pupil in no set of a block with no Supported Study is listed", g.some(x => x.act === "LT A then B" && x.block === "B" && x.emails.join() === "bo@x.com"));
  t("…but not where Supported Study catches them (block A)", !g.some(x => x.block === "A"));
  t("…and exactly those two", g.length === 2, JSON.stringify(g));
  t("the to-do list shows them (v216)", has('group(up.blockGaps,x=>x.act+"|"+x.why)'));
}

// ════════════════════════════════════════════════════════════════════════════
S("Real data (from the supplied backup)");
if (!skipIf(!BK, "no backup supplied — real-data checks")) {
  t("every roster house is normalised",
    BK.pupils.every(p => !p.house || ["M", "G", "K", "W"].includes(String(p.house).trim().toUpperCase())),
    [...new Set(BK.pupils.map(p => p.house))].join(","));
  t("no duplicate pupil emails",
    new Set(BK.pupils.map(p => ne(p.email))).size === BK.pupils.length);
  const cover = new Function("dates", "allocDateOverrides", "normEmail",
    grab("function _centralCoverFor(email,half){", "\r\n}", "_centralCoverFor") + "\nreturn _centralCoverFor;")(
    BK.dates, BK.allocDateOverrides, ne);
  const y11 = BK.pupils.filter(p => p.yg === "Year 11");
  if (y11.length) t("Y11 are centrally covered in A2",
    y11.filter(p => cover(ne(p.email), "A2")).length > y11.length * 0.9);
  // orphan scan — the health check's own logic
  const known = new Set();
  BK.pupils.forEach(p => { const e = ne(p.email); if (e) known.add(e);
    (p.altEmails || []).forEach(a => { const x = ne(a); if (x) known.add(x); }); });
  const orph = new Set();
  BK.formData.forEach(f => { if (!known.has(ne(f.email)) && ne(f.email)) orph.add(ne(f.email)); });
  BK.allocRes.forEach(r => { if (!known.has(ne(r.email)) && ne(r.email)) orph.add(ne(r.email)); });
  Object.keys(BK.allocDateOverrides).forEach(k => { const i = k.indexOf("|"); if (i > 0 && !known.has(ne(k.slice(i + 1)))) orph.add(ne(k.slice(i + 1))); });
  Object.keys(BK.attendance || {}).forEach(k => { const i = k.lastIndexOf("|"); if (i > 0 && !known.has(ne(k.slice(i + 1)))) orph.add(ne(k.slice(i + 1))); });
  console.log(`  note: ${orph.size} orphaned address(es) in this backup${orph.size ? " — " + [...orph].join(", ") : ""}`);
  t("orphan scan completes", true);
  // v162: with this backup, no year group should be choosing in a half prescribed for it
  const W = V162({ dates: BK.dates, acts: BK.acts, pupils: BK.pupils, fd: BK.formData, ado: BK.allocDateOverrides, res: BK.allocRes });
  ["A1", "A2"].forEach(hv => {
    if (!BK.dates.some(d => d.half === hv)) return;
    const sc = W.allocPrescribedChoiceScan(hv, BK.formData);
    t("no year group choosing in a prescribed " + hv, sc.wrongYg.length === 0, sc.wrongYg.map(w => w.yg + " " + w.n + "/" + w.withCh).join(", "));
  });
  const hiddenOut = W.allocMaskedPlacements().filter(m => m.full && m.kind === "out").length;
  console.log(`  note: ${hiddenOut} engine place(s) held by pupils out of school on every date of the activity`);

  // v167: the shipped engine over the live backup
  const world = () => ENG({ acts: BK.acts, pupils: BK.pupils, dates: BK.dates, fd: JSON.parse(JSON.stringify(BK.formData)),
    ao: JSON.parse(JSON.stringify(BK.allocOverrides || {})), ado: BK.allocDateOverrides || {}, hist: BK.allocHistory || [],
    res: JSON.parse(JSON.stringify(BK.allocRes || [])) });
  const Wr = world(), R1 = Wr.run(), keyOf = r => [ne(r.email), r.half, r.alloc, r.st].join("|");
  const first = R1.res.map(keyOf).join("\n");
  t("re-running the engine gives the same allocation", Wr.run().res.map(keyOf).join("\n") === first);
  const scored = R1.res.filter(r => "tsScore" in r);
  const unread = scored.filter(r => !(r.tsScore > 0 && r.tsScore < Number.MAX_SAFE_INTEGER));
  t("every response timestamp reads (no score of 0, NaN or unreadable)", scored.length > 0 && unread.length === 0, unread.length + " of " + scored.length);
  const fam = n => String(n || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ")[0];
  const a1di = BK.dates.map((_, i) => i).filter(i => BK.dates[i].half === "A1");
  const bakers = BK.formData.filter(f => fam(f.s1c1 || f.c1) === "bake"
    && a1di.some(di => fam(BK.allocDateOverrides[di + "|" + ne(f.email)]) === "bake"));
  const credited = bakers.filter(f => { const r = R1.res.find(x => x.half === "A2" && ne(x.email) === ne(f.email));
    return r && (r.missedHalves || []).includes("A1"); });
  if (bakers.length) t("Bake-Off by per-date entry in A1 earns no A1 'missed' credit", credited.length === 0, credited.length + " of " + bakers.length);
  t("A1 has no earlier half, so nobody there is boosted or treated as a repeat",
    R1.res.filter(r => r.half === "A1").every(r => !r.disappointmentCount && !(r.whyNot || []).some(w => /^repeat/.test(w.reason))));
  const overCap = [];
  ["A1", "A2"].forEach(hv => {
    const eng = {}, ovr = {};
    R1.res.filter(r => r.half === hv && r.alloc).forEach(r => {
      if (r.isOverride) ovr[r.alloc] = (ovr[r.alloc] || 0) + 1;
      else if (/^(1ST|2ND|3RD)$/.test(r.st)) eng[r.alloc] = (eng[r.alloc] || 0) + 1; });
    Object.entries(eng).forEach(([a, n]) => { const A = BK.acts.find(x => x.n === a);
      if (A && n > Math.max(0, A.cap - (ovr[a] || 0))) overCap.push(hv + " " + a + " " + n); });
  });
  t("the engine never places beyond capacity left after overrides", overCap.length === 0, overCap.join(", "));
  const changed = R1.res.filter(r => { const s = (BK.allocRes || []).find(x => ne(x.email) === ne(r.email) && x.half === r.half);
    return !s || s.alloc !== r.alloc || s.st !== r.st; }).length;
  console.log(`  note: ${changed} of ${R1.res.length} allocation row(s) differ from the backup's stored results; ` +
    `${bakers.length} A1 Bake-Off chooser(s) with Bake-Off per-date entries`);

  // v170: removing anyone on this roster, as of the backup's day, never clears a past entry.
  {
    const bd = +(BK._createdAt || "").slice(0, 10).replace(/-/g, "");
    const Wl = LVR({ dates: BK.dates, staff: JSON.parse(JSON.stringify(BK.staff)), acts: JSON.parse(JSON.stringify(BK.acts)), sa: JSON.parse(JSON.stringify(BK.sa || {})) });
    let fut = 0, past = 0, leads = 0, badFuture = [];
    BK.staff.forEach(s => { const p = Wl.staffRemovalPlan(s.c, bd); fut += p.future.length; past += p.past.length; leads += p.leads.length;
      p.future.forEach(k => { const d = BK.dates[parseInt(k, 10)], q = core.parseDateDmy(d && d.full); if (!(q[0] * 10000 + q[1] * 100 + q[2] > bd)) badFuture.push(k); }); });
    t("removal on the real roster only ever clears dates after today", badFuture.length === 0, badFuture.slice(0, 5).join(","));
    console.log(`  note: across all ${BK.staff.length} staff — ${past} past calendar entries a v169 removal would have deleted are kept; ${fut} upcoming entries and ${leads} lead fields would be offered for clearing`);
  }

  // v169 §1: the Saturday checks over the live backup, as of the day the backup was taken.
  const bday = (BK._createdAt || "").slice(0, 10).replace(/-/g, "");
  const ck = CHK({ dates: BK.dates, acts: BK.acts, staff: BK.staff, res: BK.allocRes, pupils: BK.pupils, fd: BK.formData,
    ao: BK.allocOverrides, ado: BK.allocDateOverrides, sa: BK.sa, designations: BK.designations, today: bday ? +bday : undefined });
  const ckUp = new Set(BK.dates.map((_, i) => i).filter(i => { const p = core.parseDateDmy(BK.dates[i].full); return p[0] * 10000 + p[1] * 100 + p[2] >= +bday; }));
  t("the Saturday checks only report dates still to come", Object.values(ck).every(l => l.every(x => x.di == null || ckUp.has(x.di))));
  console.log("  note: Saturday checks — " + Object.entries(ck).map(([k, l]) => k + " " + l.length).join(", "));
}

// ════════════════════════════════════════════════════════════════════════════
S("Structural integrity");
{
  const scripts = src.match(/<script[^>]*>([\s\S]*?)<\/script>/g) || [];
  t("inline scripts present", scripts.length >= 4, String(scripts.length));
  const names = (src.match(/^function ([A-Za-z_$][\w$]*)\(/gm) || []);
  const dupes = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
  t("no duplicate top-level function definitions", dupes.length === 0, dupes.join(","));
  t("CRLF line endings intact", src.split("\n").slice(0, -1).every(l => l.endsWith("\r")));
  const ver = (src.match(/CURRENT_VERSION = '(v\d+)'/) || [])[1];
  console.log(`  version: ${ver}`);
  t("a version constant is present", !!ver);
  t("planning mode is off (live system)", /\nconst PLANNING_YEAR_MODE = false;/.test(src));
  t("the term label is worked out from the dates, not typed in (v197)", !/TERM_LABEL/.test(src) && !/=\s*"(Autumn|Spring|Summer) 20\d\d"/.test(src));
  t("no hard-coded previous term remains", !src.includes("Summer 2026"));
  // The site root forwards to the live file, keeping #staff / #pupil (old bookmarks used to open
  // last year's app). Fails at a year rollover until index.html points at the new year's file.
  const idxPath = require("path").join(require("path").dirname(HTML), "index.html");
  if (!skipIf(!fs.existsSync(idxPath), "no index.html beside the app — site-root redirect check")) {
    const idx = fs.readFileSync(idxPath, "utf-8");
    t("the site root forwards to this file", idx.includes('var LIVE = "' + require("path").basename(HTML) + '";'));
    t("and keeps #staff / #pupil on the way", idx.includes("location.replace(LIVE + location.search + location.hash);"));
    t("the site root is a redirect, not a copy of the app", idx.length < 5000, String(idx.length));
  }
}

// ════════════════════════════════════════════════════════════════════════════
// v175 — P0: 29–30 Sept. Between two backups the half-term overrides went from 70 to 17 (and lost
// their reasons) and consent from 38 entries to 26, through v169's version check. The copy that
// went up was this browser's local storage — full, so it had stopped taking the keys that grew —
// loaded into a live tab whose version stamps still said "current". Invented data throughout.
var mkOverrides = n => { const o = { a1: {}, a2: {}, _reason: { a2: {} } };
  for (let i = 1; i <= n; i++) { o.a2["pupil" + i + "@c.com"] = i % 2 ? "Golf" : "Chess";
    if (i > 17 && i % 3 === 0) o._reason.a2["pupil" + i + "@c.com"] = { to: o.a2["pupil" + i + "@c.com"], why: "clash" }; }
  if (n <= 17) delete o._reason;                             // the old copy predates any reason
  return o; };
var mkConsent = n => { const c = {}; for (let i = 1; i <= n; i++) c["pupil" + i + "@c.com"] = { A1: true }; return c; };
async function p0v175Tests() {
  S("v175 — P0: an old local copy never reaches the cloud");
  const O70 = mkOverrides(70), O17 = mkOverrides(17), C38 = mkConsent(38), C26 = mkConsent(26);
  const nOvr = o => Object.keys((o && o.a2) || {}).length;
  const nRsn = o => Object.keys(((o && o._reason) || {}).a2 || {}).length;
  // 1. The incident: a refresh that finds the network down, then any save.
  {
    const srv = mkServer({ acts: ACTS0, allocoverrides: O70, consentmap: C38 });
    const ls = mkLS();
    const T = mkClient(srv, ls); await T.load();
    // Local storage filled up days ago: the keys that grew since kept their old values.
    ls.setItem("lex12-allocoverrides", JSON.stringify(O17)); ls.setItem("lex12-consentmap", JSON.stringify(C26));
    await T.refreshUnreachable();
    t("a refresh that cannot reach the cloud keeps what the tab holds", nOvr(T.ovr) === 70 && Object.keys(T.consent).length === 38, nOvr(T.ovr) + " overrides");
    T.acts.find(a => a.id === "A1").cap = 15; await T.push();          // an unrelated save later
    const o = srv.get("allocoverrides");
    t("…and the next save leaves all 70 overrides in the cloud", nOvr(o) === 70, nOvr(o) + " in the cloud");
    t("…with their reasons", nRsn(o) === nRsn(O70) && nRsn(o) > 0, nRsn(o) + " reasons");
    t("…and all 38 consent entries", Object.keys(srv.get("consentmap")).length === 38, Object.keys(srv.get("consentmap")).length + " consent entries");
    t("…while the edit that was made goes up", srv.get("acts").find(a => a.id === "A1").cap === 15);
  }
  // 2. A reload beside a full local storage: stamps say "current", data is old; edit before the cloud answers.
  {
    const srv = mkServer({ allocoverrides: O70, consentmap: C38 });
    const ls = mkLS();
    const T = mkClient(srv, ls); await T.load();                        // records the current versions
    const R = mkClient(srv, ls); R.loadLocalOnly({ allocoverrides: O17, consentmap: C26 });
    R.ovr.a2["newcomer@c.com"] = "Polo"; R.consent["newcomer@c.com"] = { A1: true };
    await R.load(); await R.push();
    const o = srv.get("allocoverrides");
    t("reload with an old local copy: the edit is added to the cloud's 70, not written over them", nOvr(o) === 71 && o.a2["newcomer@c.com"] === "Polo", nOvr(o) + " in the cloud");
    t("…reasons kept", nRsn(o) === nRsn(O70));
    t("…consent: 38 kept plus the new one", Object.keys(srv.get("consentmap")).length === 39);
    t("…and the tab now shows the cloud's overrides", nOvr(R.ovr) === 71);
  }
  // 3. The same, when the cloud load never lands before the save (focus on an input bails it).
  {
    const srv = mkServer({ allocoverrides: O70 });
    const ls = mkLS();
    const T = mkClient(srv, ls); await T.load();
    const R = mkClient(srv, ls); R.loadLocalOnly({ allocoverrides: O17 });
    R.ovr.a2["newcomer@c.com"] = "Polo"; await R.push();
    t("save before the cloud load: the old copy is merged onto the cloud's, not written", nOvr(srv.get("allocoverrides")) === 71, nOvr(srv.get("allocoverrides")) + " in the cloud");
  }
  // 4. A reload whose local copy IS the version it recorded still writes straight through.
  {
    const srv = mkServer({ allocoverrides: O70 });
    const ls = mkLS();
    const T = mkClient(srv, ls); await T.load();
    const R = mkClient(srv, ls); R.loadLocalOnly({ allocoverrides: O70 });
    R.ovr.a2["newcomer@c.com"] = "Polo";
    const b = srv.log.length; await R.push();
    t("a reload with a matching local copy keeps its version: one write, no extra read",
      srv.log.slice(b).join(";") === "PATCH lex12-allocoverrides" && nOvr(srv.get("allocoverrides")) === 71, srv.log.slice(b).join(";"));
  }
  // 5. The engine refuses to run on a copy another device has moved past.
  {
    const srv = mkServer({ allocoverrides: O70, formdata: [], acts: ACTS0, pupils: [], dates: [] });
    let down = false;
    const net = Object.assign({}, srv, { fetch: async (u, o) => { if (down) throw new TypeError("Failed to fetch"); return srv.fetch(u, o); } });
    const A = mkClient(net, mkLS()), B = mkClient(srv, mkLS()); await A.load(); await B.load();
    t("engine check: a current copy may run", JSON.stringify(await A.engineStale()) === "[]");
    B.ovr.a2["late@c.com"] = "Golf"; await B.push();
    t("engine check: overrides changed on another device → refused", JSON.stringify(await A.engineStale()) === '["allocoverrides"]');
    await A.load();
    t("engine check: after loading them, it may run", JSON.stringify(await A.engineStale()) === "[]");
    A.ovr.a2["mine@c.com"] = "Polo"; A.setPending(true);
    t("engine check: this copy's own unsaved edit is saved first, not taken for someone else's",
      JSON.stringify(await A.engineStale()) === "[]" && srv.get("allocoverrides").a2["mine@c.com"] === "Polo");
    const C = mkClient(srv, mkLS()); C.loadLocalOnly({ allocoverrides: O17 });
    t("engine check: a copy whose version is unknown is not treated as current", (await C.engineStale()).includes("allocoverrides"));
    down = true;
    t("engine check: no network → 'could not check', not 'current'", (await A.engineStale()) === null);
  }
  // 5b. "Push local data to Supabase" (unconditional), then another copy writes before this tab
  // records the cloud's versions: the tab must take that version, not pair its own copy with it.
  {
    const srv = mkServer({ allocoverrides: O70 });
    const A = mkClient(srv, mkLS()), B = mkClient(srv, mkLS()); await A.load();
    A.ovr.a2["pushed@c.com"] = "Golf"; await A.rawSet("allocoverrides", A.ovr);   // the push
    await B.load(); B.ovr.a2["between@c.com"] = "Chess"; await B.push();        // lands in between
    await A.adopt();
    A.ovr.a2["after@c.com"] = "Polo"; await A.push();
    const o = srv.get("allocoverrides");
    t("after a push-all, a write that landed in between is not overwritten by the next save",
      o.a2["between@c.com"] === "Chess" && o.a2["pushed@c.com"] === "Golf" && o.a2["after@c.com"] === "Polo" && nOvr(o) === 73, nOvr(o) + " in the cloud");
  }
  // 6. Every run leaves a pre-run backup, taken BEFORE the run.
  {
    const D = [{ full: "05/09/2026", half: "A1" }, { full: "12/09/2026", half: "A1" },
               { full: "07/11/2026", half: "A2" }, { full: "14/11/2026", half: "A2" }];
    const act = (n, cap) => ({ n, cap, di: [0, 1, 2, 3] });
    const fd = [{ email: "new@c.com", timestamp: "01/09/2026 09:00:00", s1c1: "Golf", c1: "Golf", s1c2: "", s1c3: "", c2: "", c3: "", s2c1: "", s2c2: "", s2c3: "" }];
    const old = [{ email: "old@c.com", half: "A1", alloc: "Chess", st: "1ST" }];
    let seen = null;
    const out = ENG({ dates: D, acts: [act("Golf", 4), act("Chess", 4)], fd, res: clone(old),
      onSnap: (l, res) => { seen = { l, res: clone(res) }; } }).run();
    t("the engine takes a 'Pre-run backup' on every run", seen && seen.l === "Pre-run backup");
    t("…before the run: it holds the results being replaced", seen && JSON.stringify(seen.res) === JSON.stringify(old));
    t("…and the run then goes ahead", out.res.some(r => r.email === "new@c.com"));
    const refused = ENG({ dates: D, acts: [act("Golf", 4)], fd, res: clone(old), onSnap: () => false, confirmOk: false }).run();
    t("no backup and no file → the engine does not run", JSON.stringify(refused.res) === JSON.stringify(old) && /NOT RUN/.test(refused.log[0] || ""));
  }
  // 7. takeSnapshot on a full local storage.
  {
    const SNAP = new Function("LS", [
      "let acts=[{n:'Golf'}],sa={},allocRes=[{email:'x@c.com',alloc:'Golf'}],allocOverrides={a1:{}},allocDateOverrides={},pupils=[],snapshots=[];",
      "const localStorage=LS;const log=[];function logAction(a,d){log.push(a+': '+d);}",
      grab("function takeSnapshot(label){", "\r\n}", "takeSnapshot"),
      "return {take:takeSnapshot,get snaps(){return snapshots;},set snaps(v){snapshots=v;},log};"].join("\n"));
    const quotaLS = limit => { const m = {}; return { getItem: k => (k in m ? m[k] : null), removeItem: k => { delete m[k]; }, _m: m,
      setItem: (k, v) => { const rest = Object.keys(m).filter(x => x !== k).reduce((s, x) => s + m[x].length, 0);
        if (rest + String(v).length > limit) { const e = new Error("quota"); e.name = "QuotaExceededError"; throw e; } m[k] = String(v); } }; };
    let ls = quotaLS(1e9), S1 = SNAP(ls);
    t("snapshot: saved when there is room", S1.take("Pre-run backup") === true && JSON.parse(ls.getItem("lex12-snapshots"))[0].label === "Pre-run backup");
    const one = ls.getItem("lex12-snapshots").length;
    ls = quotaLS(one * 3.5); const S2 = SNAP(ls);
    S2.snaps = Array.from({ length: 9 }, (_, i) => ({ ts: "2026-09-0" + (i + 1), label: "older " + i, data: clone(S1.snaps[0].data) }));
    t("snapshot: a full store drops the oldest to make room, and does not throw", S2.take("Pre-run backup") === true
      && JSON.parse(ls.getItem("lex12-snapshots"))[0].label === "Pre-run backup" && S2.log.some(l => /dropped \d+ older/.test(l)), S2.log.join(" | "));
    ls = quotaLS(10); const S3 = SNAP(ls);
    t("snapshot: no room even for one → false (kept in memory), and does not throw", S3.take("Pre-run backup") === false
      && S3.snaps[0].label === "Pre-run backup" && S3.log.some(l => /NOT saved/.test(l)));
  }
  t("the unreachable-cloud branch no longer loads local storage over the tab", !P0_UNREACHABLE.split("\r\n").filter(l => !l.trim().startsWith("//")).join("\n").includes("loadLocal("));
  t("the Run button goes through the stale check", has('onClick:async()=>{if(!(await runAllocationChecked(false)))return; // v175'));
  t("automatic re-runs go through it too", has("    if(!(await runAllocationChecked(true)))return; // v175"));
  t("the engine is called from one place only: the checked runner", (src.match(/runAllocEngineV12\(/g) || []).length === 3 && has('const d=runAllocEngineV12("started",true);if(!d)return null;')
    && grab("async function runAllocationChecked(auto,everyone){", "\r\n}", "runAllocationChecked").includes('  runAllocEngineV12(everyone?"started":"all");'));
  t("the engine no longer takes its snapshot after the run", !grab("function runAllocEngineV12(keep,dry){", "\r\n}\r\n", "runAllocEngineV12").includes('takeSnapshot("Pre-run backup")'));
}

// ════════════════════════════════════════════════════════════════════════════
// v176 — Force sync, and a restore that has not reached the cloud yet. Invented data.
async function p0v176Tests() {
  S("v176 — Force sync pushes; a restore survives a reload until it is in the cloud");
  const O70 = mkOverrides(70), O17 = mkOverrides(17);
  const nOvr = o => Object.keys((o && o.a2) || {}).length;
  // 1. Force sync writes this tab's changes, and later saves still work.
  {
    const srv = mkServer({ acts: ACTS0 });
    const A = mkClient(srv, mkLS()); await A.load();
    A.acts.find(a => a.id === "A1").cap = 30; A.setPending(true);
    t("Force sync pushes this tab's changed keys", (await A.forceSync()) === true && srv.get("acts").find(a => a.id === "A1").cap === 30);
    A.acts.find(a => a.id === "A2").cap = 7; await A.push();
    t("…and a save after it still goes up", srv.get("acts").find(a => a.id === "A2").cap === 7);
    t("Force sync no longer empties the last-synced fingerprints (only the declaration remains)", (src.match(/_lastSyncedFingerprints=\{\};/g) || []).length === 1 && has("let _lastSyncedFingerprints={};"));
  }
  // 2. Restore, then the tab reloads before the push lands: the restore goes up after the reload.
  {
    const srv = mkServer({ allocoverrides: O17, acts: ACTS0 });   // the damaged cloud
    const ls = mkLS();
    const A = mkClient(srv, ls, { realSave: true }); await A.load();
    A.ovr = clone(O70); A.markOverwrite(["allocoverrides"], "backup file from 29 Sept"); A.saveLocalNow();   // restore; no push yet
    t("restore: pending until it is in the cloud", JSON.stringify(A.restorePending()) === '["allocoverrides"]');
    const A2 = mkClient(srv, ls, { realSave: true }); A2.reloadFromLS();
    t("…still pending after a reload", JSON.stringify(A2.restorePending()) === '["allocoverrides"]');
    await A2.load();
    t("…the cloud load does not replace the restored data", nOvr(A2.ovr) === 70, nOvr(A2.ovr) + " held");
    await A2.push();
    t("…and the next save puts it in the cloud", nOvr(srv.get("allocoverrides")) === 70, nOvr(srv.get("allocoverrides")) + " in the cloud");
    t("…after which nothing is pending, here or on the next reload", A2.restorePending().length === 0
      && (() => { const A3 = mkClient(srv, ls, { realSave: true }); A3.reloadFromLS(); return A3.restorePending().length === 0; })());
  }
  // 3. …but not beside different data: another tab replaced this browser's copy before the reload.
  {
    const srv = mkServer({ allocoverrides: O17 });
    const ls = mkLS();
    const A = mkClient(srv, ls, { realSave: true }); await A.load();
    A.ovr = clone(O70); A.markOverwrite(["allocoverrides"], "backup file from 29 Sept"); A.saveLocalNow();
    ls.setItem("lex12-allocoverrides", JSON.stringify(mkOverrides(5)));      // another tab's copy
    const A2 = mkClient(srv, ls, { realSave: true }); A2.reloadFromLS();
    const before = srv.log.length; await A2.load(); await A2.push();
    t("a stored restore beside different data is not used to overwrite the cloud", nOvr(srv.get("allocoverrides")) === 17
      && !srv.log.slice(before).some(l => l.startsWith("PATCH")), srv.log.slice(before).join(";"));
    t("…and the loss is reported, saying to restore again", A2.conflicts().some(c => /had not reached the cloud.*Restore it again/.test(c.what)));
  }
  // 4. A restore goes up even where it equals this tab's last-synced copy (the cloud moved meanwhile).
  {
    const srv = mkServer({ allocoverrides: O70 });
    const A = mkClient(srv, mkLS()), B = mkClient(srv, mkLS()); await A.load(); await B.load();
    ["pupil1@c.com", "pupil2@c.com", "pupil3@c.com"].forEach(e => delete B.ovr.a2[e]); await B.push();
    A.ovr = clone(O70); A.markOverwrite(["allocoverrides"], "auto-snapshot"); await A.push();
    t("a restore matching this tab's old copy still replaces the cloud's", nOvr(srv.get("allocoverrides")) === 70, nOvr(srv.get("allocoverrides")) + " in the cloud");
    // The same with a refresh landing between the restore and its save.
    const srv2 = mkServer({ allocoverrides: O70 });
    const C = mkClient(srv2, mkLS()), D = mkClient(srv2, mkLS()); await C.load(); await D.load();
    ["pupil1@c.com", "pupil2@c.com", "pupil3@c.com"].forEach(e => delete D.ovr.a2[e]); await D.push();
    C.ovr = clone(O70); C.markOverwrite(["allocoverrides"], "auto-snapshot"); await C.load(); await C.push();
    t("…even when a refresh lands before its save", nOvr(C.ovr) === 70 && nOvr(srv2.get("allocoverrides")) === 70, nOvr(srv2.get("allocoverrides")) + " in the cloud");
  }
  // 5. Keys the restore did not touch are not overwritten.
  {
    const srv = mkServer({ allocoverrides: O17, acts: ACTS0 });
    const A = mkClient(srv, mkLS()), B = mkClient(srv, mkLS()); await A.load(); await B.load();
    B.acts.find(a => a.id === "A3").n = "Canoeing"; await B.push();
    A.ovr = clone(O70); A.markOverwrite(["allocoverrides"], "backup file"); await A.push();
    t("restoring overrides leaves another device's newer activities alone", srv.get("acts").find(a => a.id === "A3").n === "Canoeing" && nOvr(srv.get("allocoverrides")) === 70);
  }
  // 6. A failed push leaves it pending; a later one clears it.
  {
    const srv = mkServer({ allocoverrides: O17 });
    let down = false;
    const net = Object.assign({}, srv, { fetch: async (u, o) => { if (down) throw new TypeError("Failed to fetch"); return srv.fetch(u, o); } });
    const A = mkClient(net, mkLS()); await A.load();
    A.ovr = clone(O70); A.markOverwrite(["allocoverrides"], "backup file"); down = true; await A.push();
    t("restore: still pending after a failed push", A.restorePending().length === 1 && nOvr(srv.get("allocoverrides")) === 17);
    down = false; await A.push();
    t("…and cleared by the one that lands", A.restorePending().length === 0 && nOvr(srv.get("allocoverrides")) === 70);
  }
  t("the three restores each name the keys they restored", !has("markBlobsForOverwrite();") && (src.match(/markBlobsForOverwrite\(\[/g) || []).length === 3);
  t("a restore waiting to go up is shown at startup and after each save and load",
    has("try{_updateRestoreBanner();_showBlobConflicts();}catch(_){} // v176") && has("_showBlobConflicts();_updateRestoreBanner();\r\n  return {wrote,failed};"));
  t("Sync Health stops showing sa as pending after a per-row save", has("if(allOk){_markSupaWrite();_lastSyncedFingerprints.sa=_saFp;}"));
}

// ════════════════════════════════════════════════════════════════════════════
// v177 — the shared activity log (lex_log). A stand-in for the table's REST endpoint: insert with
// ignore-duplicates on the id, read with pfx/action filters, newest first. It can be "down", lose
// the reply to a write it did store, or not exist yet. Invented names and addresses.
var mkLogServer = () => {
  const rows = new Map(), st = { missing: false, down: false, loseReply: false, posts: 0 };
  const resp = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
  const fetch = async (url, opts) => {
    opts = opts || {};
    if (st.down) throw new TypeError("Failed to fetch");
    if (st.missing) return resp(404, '{"code":"42P01","message":"relation \\"public.lex_log\\" does not exist"}');
    const q = new URL(url).searchParams;
    if ((opts.method || "GET") === "POST") {
      st.posts++;
      const body = JSON.parse(opts.body), prefer = (opts.headers || {}).Prefer || "";
      if (!/ignore-duplicates/.test(prefer) && body.some(r => rows.has(r.id))) return resp(409, '{"code":"23505","message":"duplicate key value violates unique constraint"}');
      body.forEach(r => { if (!rows.has(r.id)) rows.set(r.id, { ...r, logged_at: "2026-10-01T09:00:00+00:00" }); });
      if (st.loseReply) { st.loseReply = false; throw new TypeError("Failed to fetch"); }
      return resp(201, "");
    }
    let out = [...rows.values()].filter(r => "eq." + r.pfx === q.get("pfx"));
    const a = q.get("action");
    if (a && a.startsWith("in.(")) { const set = a.slice(4, -1).split(","); out = out.filter(r => set.includes(r.action)); }
    if (a && a.startsWith("like.")) { const pre = a.slice(5).replace(/\*$/, ""); out = out.filter(r => r.action.startsWith(pre)); }
    out.sort((x, y) => y.ts.localeCompare(x.ts));
    return resp(200, out.slice(0, +q.get("limit") || 300));
  };
  return { fetch, rows, st };
};
var LOG_SRC = [
  grab("function logAction(action,detail){", "\r\n}", "logAction"),
  grab("let _logQueue=null;", "let _logTableState=null;", "shared log state"),
  grab("function _logUuid(){", "\r\n}", "_logUuid"),
  grab("function _deviceLabel(uaIn){", "\r\n}", "_deviceLabel"),
  grab("function _logQueueSync(){", "\r\n}", "_logQueueSync"),
  grab("function _sharedLog(action,detail,ts){", "\r\n}", "_sharedLog"),
  grab("async function _flushSharedLog(){", "\r\n}", "_flushSharedLog"),
  grab("async function sharedLogLoad(kind,limit,like){", "\r\n}", "sharedLogLoad")
].join("\n");
var mkLogClient = (srv, ls, o) => new Function("SRV", "LS", "O", `
  let activityLog=[],_logUser="Gideon";const PFX=O.pfx||"lex12",CURRENT_VERSION="vTEST",_clientId=O.id||"cDEVICE0001";
  const supaClient={url:"https://db.test",key:"k"};const fetch=SRV.fetch;const localStorage=LS;
  const window={__LEX_USER__:O.user||{email:"head.of.lex@c.com",name:"Head of LEX"}};
  const navigator={userAgent:O.ua||"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36"};
  function saveLocal(){} function isStaffView(){return !!O.staff;} function isPublicTimetable(){return false;}
  const console={warn(){},error(){},log(){}};
  ${LOG_SRC}
  return {log:logAction,flush:_flushSharedLog,load:sharedLogLoad,device:_deviceLabel,
    queue:()=>(_logQueueSync(),_logQueue.length),state:()=>_logTableState,get local(){return activityLog;}};`)(srv, ls, o || {});
async function v177Tests() {
  S("v177 — a shared activity log: who, which device, every device");
  const settle = () => new Promise(r => setTimeout(r, 15));
  const rowsOf = srv => [...srv.rows.values()];
  {
    const srv = mkLogServer(), A = mkLogClient(srv, mkLS());
    A.log("ALLOCATION_RUN", "S1: 120 allocated"); await settle();
    const r = rowsOf(srv)[0] || {};
    t("an admin action reaches the shared log", srv.rows.size === 1 && r.action === "ALLOCATION_RUN" && r.detail === "S1: 120 allocated");
    t("…naming the signed-in user", r.user_email === "head.of.lex@c.com" && r.user_name === "Head of LEX");
    t("…and the device", r.device_id === "cDEVICE0001" && r.device === "Chrome on Windows" && r.pfx === "lex12" && r.app_version === "vTEST");
    t("…and stays in this browser's own log too", A.local.length === 1 && A.local[0].action === "ALLOCATION_RUN");
    const S = mkLogClient(srv, mkLS(), { staff: true }); S.log("ATTENDANCE", "register"); await settle();
    t("the staff portal does not write to the shared log", srv.rows.size === 1);
  }
  {
    const srv = mkLogServer(), A = mkLogClient(srv, mkLS());
    srv.st.down = true; A.log("OVERRIDE", "a → b"); A.log("RESTORE", "backup file"); await settle();
    t("offline: entries wait in the queue", A.queue() === 2 && srv.rows.size === 0);
    srv.st.down = false; await A.flush();
    t("…and go up when the cloud answers", srv.rows.size === 2 && A.queue() === 0);
    srv.st.loseReply = true; A.log("SNAPSHOT", "Pre-run backup"); await settle();
    t("a write whose reply was lost stays queued", A.queue() === 1);
    await A.flush();
    t("…and its retry does not duplicate it", srv.rows.size === 3 && A.queue() === 0 && srv.st.posts >= 2);
    srv.st.missing = true; A.log("RESTORE_SAVED", "x"); await settle();
    t("no table yet: says so and keeps the entry", A.state() === "missing" && A.queue() === 1);
    srv.st.missing = false; await A.flush();
    t("…which goes up once the table exists", srv.rows.size === 4 && A.queue() === 0 && A.state() === "ok");
  }
  {
    const srv = mkLogServer(), ls = mkLS();
    const A = mkLogClient(srv, ls, { id: "cTABA" }), B = mkLogClient(srv, ls, { id: "cTABB" });
    srv.st.down = true; A.log("OVERRIDE", "from tab A"); B.log("OVERRIDE", "from tab B"); await settle();
    t("two tabs of one browser: neither's queued entry is lost", A.queue() === 2 && B.queue() === 2);
    srv.st.down = false; await A.flush(); await B.flush();
    t("…both go up, once each", srv.rows.size === 2 && A.queue() === 0 && B.queue() === 0
      && rowsOf(srv).map(r => r.device_id).sort().join() === "cTABA,cTABB");
  }
  {
    const L = ua => mkLogClient(mkLogServer(), mkLS(), { ua }).device();
    t("device: iPad", L("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1") === "Safari on iPad");
    t("device: Android phone", L("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36") === "Chrome on Android");
    t("device: Edge on Windows", L("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36 Edg/140.0") === "Edge on Windows");
    t("device: Safari on a Mac", L("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 Version/17.5 Safari/605.1.15") === "Safari on Mac");
  }
  {
    const srv = mkLogServer(), A = mkLogClient(srv, mkLS());
    A.log("OVERRIDE", "first"); await settle(); await new Promise(r => setTimeout(r, 5));
    A.log("ALLOCATION_RUN", "second"); await settle(); await new Promise(r => setTimeout(r, 5));
    A.log("RESTORE", "third"); await settle();
    srv.rows.set("other-year", { id: "other-year", pfx: "lex11", ts: "2027-01-01T00:00:00Z", action: "RESTORE", detail: "last year" });
    const all = await A.load("all"), ovr = await A.load("overrides"), runs = await A.load("runs");
    t("reading: newest first, this year's system only", all.rows.map(r => r.detail).join() === "third,second,first");
    t("reading: filter to override changes", ovr.rows.length === 1 && ovr.rows[0].action === "OVERRIDE");
    t("reading: filter to allocation runs", runs.rows.length === 1 && runs.rows[0].action === "ALLOCATION_RUN");
    srv.st.missing = true;
    t("reading with no table: says it is missing", (await A.load("all")).error === "missing");
  }
  {
    const D = [{ full: "05/09/2026", half: "A1" }, { full: "12/09/2026", half: "A1" }, { full: "07/11/2026", half: "A2" }, { full: "14/11/2026", half: "A2" }];
    const fd = [{ email: "new@c.com", timestamp: "01/09/2026 09:00:00", s1c1: "Golf", c1: "Golf", s1c2: "", s1c3: "", c2: "", c3: "", s2c1: "", s2c2: "", s2c3: "" }];
    const E = ENG({ dates: D, acts: [{ n: "Golf", cap: 4, di: [0, 1, 2, 3] }], fd,
      ao: { a1: { "x@c.com": "Golf", "y@c.com": "Golf" }, a2: { "x@c.com": "Golf" }, _reason: { a1: { "x@c.com": { to: "Golf", why: "clash" } } } } });
    E.run();
    t("an allocation run records how many overrides and responses it used", E.actions.some(a => a.startsWith("ALLOCATION_RUN") && a.includes("using 3 half-term overrides and 1 form responses")), E.actions.join(" | "));
  }
  t("the log table is insert and read only", /for insert to anon, authenticated/.test(grab("const LOG_SETUP_SQL=", "`;", "LOG_SETUP_SQL"))
    && !/for (update|delete|all)/.test(grab("const LOG_SETUP_SQL=", "`;", "LOG_SETUP_SQL")));
  t("queued entries go up on every cloud load", has("  try{_flushSharedLog();}catch(_){} // v177"));
  t("the Activity Log screen shows the shared log", has("_renderSharedLog(sharedBox); // v177"));
}

// ════════════════════════════════════════════════════════════════════════════
// v178 — database lock against old copies. The database side (LEX-version-lock.sql) cannot run
// here, so mkLock does what its trigger does, by the same rule: refuse an API write whose
// x-lex-version is missing or below lex_config.min_app_version while enforce is on; never refuse
// lex_log / lex_signins, record the version there instead. The SQL text is checked against that
// rule further down. Everything on the app side is the shipped code: the fetch wrapper (first
// <script>) and the functions around it. All names, emails and activities are invented.
var WRAP_SRC = grab("(function(W){\r\n  'use strict';\r\n  var V=", "})(window);", "v178 fetch wrapper");
var LOCK_SRC = [
  grab("const CURRENT_VERSION = '", "';", "CURRENT_VERSION"),
  grab("const _BLOB_LABEL={", "};", "_BLOB_LABEL"),
  grab("let _lockCfg=null,_lockCfgAt=0;", "\r\n", "lock state"),
  grab("function _lexVerNum(){", "\r\n", "_lexVerNum"),
  grab("function _lexBlocked(){", "\r\n", "_lexBlocked"),
  grab("async function _checkVersionGate(force){", "\r\n}", "_checkVersionGate"),
  grab("async function _lockSeenLoad(){", "\r\n}", "_lockSeenLoad"),
  grab("function _lockSql(kind,v){", "\r\n}", "_lockSql"),
  grab("function _lockStatusLines(cfg,seen,ver,blocked){", "\r\n}", "_lockStatusLines"),
  grab("function _describeBlockedWrite(e){", "\r\n}", "_describeBlockedWrite"),
  grab("function _deviceLabel(uaIn){", "\r\n}", "_deviceLabel"),
  grab("async function attUpsert(di,act,email,sess,code){", "\r\n}", "attUpsert"),
  grab("if(typeof window!==\"undefined\"){\r\n  window.__lexOnVersionBlocked", "\r\n}", "v178 hooks")
].join("\n");
var LOCK_UA_PHONE = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36";
// Just enough DOM for the wrapper's banners.
var mkDom = () => {
  class El {
    constructor(t) { this.tagName = String(t).toUpperCase(); this.kids = []; this.style = {}; this.attrs = {}; this._t = ""; this.parent = null; this.id = ""; }
    get textContent() { return this._t + this.kids.map(k => k.textContent).join(""); }
    set textContent(v) { this._t = String(v); this.kids.forEach(k => { k.parent = null; }); this.kids = []; }
    get firstChild() { return this.kids[0] || null; }
    appendChild(c) { if (c.parent) c.remove(); c.parent = this; this.kids.push(c); return c; }
    insertBefore(c, ref) { if (c.parent) c.remove(); c.parent = this; const i = this.kids.indexOf(ref); this.kids.splice(i < 0 ? this.kids.length : i, 0, c); return c; }
    remove() { if (this.parent) { this.parent.kids = this.parent.kids.filter(k => k !== this); this.parent = null; } }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    click() { if (this.onclick) this.onclick(); }
    find(f) { if (f(this)) return this; for (const k of this.kids) { const r = k.find(f); if (r) return r; } return null; }
    all(f, out) { out = out || []; if (f(this)) out.push(this); this.kids.forEach(k => k.all(f, out)); return out; }
  }
  const body = new El("body");
  return { body, createElement: t => new El(t), getElementById: id => body.find(e => e.id === id), addEventListener() {} };
};
var mkWin = (fetchFn, ls) => ({ fetch: fetchFn, localStorage: ls, document: mkDom(), navigator: { userAgent: LOCK_UA_PHONE },
  location: { href: "https://lex.test/LEX-2026-27.html?view=x#staff", replace(u) { this.replaced = u; }, reload() { this.reloaded = true; } },
  crypto: require("crypto").webcrypto, __LEX_USER__: { email: "a.teacher@example.test", name: "A Teacher" } });
// A page load: the shipped wrapper wraps window.fetch.
var installWrap = W => { new Function("window", WRAP_SRC)(W); return W; };
// What the database does once LEX-version-lock.sql is installed (see the note above).
var mkLock = (inner, cfg) => {
  const st = Object.assign({ installed: true, min: 0, enforce: false, seen: [], refused: 0, log: [], signins: [], sent: 0 }, cfg || {});
  const verOf = h => { const m = /^\s*v?([0-9]+(\.[0-9]+)?)\s*$/.exec(h == null ? "" : String(h)); return m ? Number(m[1]) : null; };
  const plain = H => { const o = {}; if (!H) return o; const ent = [];
    if (typeof H.forEach === "function" && typeof H.get === "function") H.forEach((v, k) => ent.push([k, v])); else Object.entries(H).forEach(e => ent.push(e));
    ent.forEach(([k, v]) => { o[k] = v; o[k.replace(/(^|-)([a-z])/g, (m, a, c) => a + c.toUpperCase())] = v; }); return o; };
  const resp = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
    headers: { get: () => null }, clone() { return this; } });
  const withClone = r => { if (r && !r.clone) r.clone = () => r; return r; };
  const fetch = async (url, opts) => {
    opts = opts || {};
    const H = opts.headers, hv = H && typeof H.get === "function" ? H.get("x-lex-version") : (H || {})["x-lex-version"];
    const v = verOf(hv), m = String(opts.method || "GET").toUpperCase(), tbl = (new URL(url).pathname.match(/\/rest\/v1\/(\w+)/) || [])[1];
    const fwd = Object.assign({}, opts, { headers: plain(H) });
    if (tbl === "lex_config") return st.installed ? resp(200, [{ min_app_version: st.min, enforce: st.enforce, updated_at: "2026-10-03T08:00:00+00:00" }])
      : resp(404, '{"code":"42P01","message":"relation \\"public.lex_config\\" does not exist"}');
    if (tbl === "lex_lock_seen") return resp(200, st.seen.map(r => ({ tbl: r.tbl, client_version: r.cv, user_agent: r.ua, last_seen: "2026-10-02T09:14:00+00:00", n: 1 })));
    if (m === "GET" || m === "HEAD") return withClone(await inner(url, fwd));
    st.sent++;
    const block = st.installed && st.enforce && (v === null || v < st.min);
    if (st.installed) st.seen.push({ tbl, cv: v === null ? "" : String(v), ua: plain(H)["user-agent"] || "TestAgent" });
    if (tbl === "lex_log" || tbl === "lex_signins") {
      [].concat(JSON.parse(opts.body)).forEach(r => (tbl === "lex_log" ? st.log : st.signins).push(Object.assign({}, r, { client_version: v, version_blocked: st.installed ? block : null })));
      return resp(201, "");
    }
    if (block) { st.refused++; return resp(400, { code: "P0001", details: "min=" + st.min + " client=" + (v === null ? "none" : v) + " table=" + tbl,
      hint: "This copy of LEX is out of date. Reload (Ctrl+Shift+R).", message: "LEX_VERSION_BLOCKED" }); }
    return withClone(await inner(url, fwd));
  };
  return { fetch, st };
};
// A per-row table that accepts every write it is given (attendance).
var mkRows = () => { const rows = []; return { rows, fetch: async (url, o) => { rows.push({ url, body: o && o.body }); return { ok: true, status: 201, text: async () => "", json: async () => [] }; } }; };
// The staff portal's register save and the lock functions, over a page (W).
var mkLockApp = (W, role) => new Function("W", "ROLE", `
  const window=W,localStorage=W.localStorage,document=W.document,navigator=W.navigator;
  const fetch=(...a)=>W.fetch(...a);
  const supaClient={url:"https://db.test",key:"k"},PFX="lex12";
  let syncStatus="online",_saveLastError=null;
  const dates=[{label:"Sat 26 Sep",half:"A1"},{label:"Sat 3 Oct",half:"A1"}];
  function lexUserRole(){return ROLE;} function _markSupaWrite(){} function updateSyncBadge(){}
  const console={error(){},warn(){},log(){}};
  ${LOCK_SRC}
  return {att:attUpsert,gate:_checkVersionGate,lines:_lockStatusLines,sql:_lockSql,describe:_describeBlockedWrite,seen:_lockSeenLoad,
    blocked:_lexBlocked,ver:_lexVerNum,get status(){return syncStatus;},get err(){return _saveLastError;}};`)(W, role || "staff");
async function v178Tests() {
  S("v178 — database lock against old copies");
  const settle = () => new Promise(r => setTimeout(r, 15));
  const CUR = +((src.match(/CURRENT_VERSION = 'v(\d+)'/) || [])[1]);
  const MSG = "This copy of LEX is out of date and can't save. Reload (Ctrl+Shift+R).";
  const banner = W => W.document.getElementById("lex-version-banner");
  const report = W => W.document.getElementById("lex-blocked-report");
  const buttonIn = (el, text) => el && el.find(e => e.tagName === "BUTTON" && e.textContent.includes(text));
  const lsWrites = blob => blob.log.filter(l => !l.startsWith("GET")).length;
  // ── the wrapper itself ──
  {
    const i = src.indexOf(WRAP_SRC), first = src.indexOf("<script"), firstEnd = src.indexOf("</script>");
    t("the fetch wrapper is in the first <script>, before the sign-in gate and the app", i > first && i < firstEnd && src.indexOf("LEX SSO GATE") > i);
    t("its version is this file's CURRENT_VERSION", WRAP_SRC.includes("var V=" + CUR + ";"), "v" + CUR);
    const seen = [], W = installWrap(mkWin(async (u, o) => { seen.push({ u, o }); return { ok: true, status: 200, json: async () => [], text: async () => "" }; }, mkLS()));
    await W.fetch("https://db.test/rest/v1/lex_data?key=eq.lex12-acts", { headers: { apikey: "k" } });
    await W.fetch("https://db.test/rest/v1/lex_attendance", { method: "POST", headers: { apikey: "k", Prefer: "resolution=merge-duplicates" }, body: "{}" });
    await W.fetch("https://fonts.example.test/css", {});
    t("every request to the database carries the version (reads and writes)", seen[0].o.headers.get("x-lex-version") === String(CUR) && seen[1].o.headers.get("x-lex-version") === String(CUR));
    t("…keeping the request's own headers", seen[1].o.headers.get("prefer") === "resolution=merge-duplicates" && seen[1].o.headers.get("apikey") === "k");
    t("…and nothing is added to other sites' requests", !(seen[2].o && seen[2].o.headers && typeof seen[2].o.headers.get === "function"));
  }
  // ── a write with no version: what every copy older than v178 sends ──
  {
    const blob = mkServer({ acts: [{ id: "a1", n: "Fencing", di: [0] }] }), L = mkLock(blob.fetch, { min: CUR, enforce: true });
    const old = mkClient({ fetch: L.fetch }, mkLS());       // no wrapper: the request carries no version
    const ok = await old.rawSet("acts", [{ id: "a1", n: "Fencing (last week's name)", di: [0] }]);
    t("no version: the database refuses an old copy's whole-collection overwrite (the 30 Sept write)", ok === false && L.st.refused === 1 && blob.get("acts")[0].n === "Fencing");
    const reg = mkLockApp({ fetch: L.fetch, localStorage: mkLS() });          // a phone with an old copy, no wrapper
    t("no version: an old copy's register mark is refused too", (await reg.att(1, "Golf", "pupil.one@example.test", "a", "P")) === false && L.st.refused === 2);
    L.st.enforce = false;
    t("…and both go through while the lock is off", (await old.rawSet("acts", [{ id: "a1", n: "Fencing B", di: [0] }])) === true && blob.get("acts")[0].n === "Fencing B");
  }
  // ── an old version: this copy below the minimum ──
  {
    const blob = mkServer({ acts: [{ id: "a1", n: "Fencing", di: [0] }] }), L = mkLock(blob.fetch, { min: CUR + 2, enforce: true }), ls = mkLS();
    const W = installWrap(mkWin(L.fetch, ls));
    let hooked = null; W.__lexOnVersionBlocked = b => { hooked = b; };
    const wrapped = W.fetch; let writeCalls = 0;
    W.fetch = (u, o) => { if (/lex_data/.test(u) && o && o.method && o.method !== "GET") writeCalls++; return wrapped(u, o); };
    const C = mkClient({ fetch: (u, o) => W.fetch(u, o) }, ls, { window: W });
    await C.load();
    C.acts = [{ id: "a1", n: "Fencing — Year 9", di: [0] }];
    const r1 = await C.push(); await settle();
    t("old version: the database refuses the save", r1.failed.includes("acts") && L.st.refused === 1 && blob.get("acts")[0].n === "Fencing");
    t("…the blob writer stops at once instead of retrying", writeCalls === 1, String(writeCalls));
    t("…the red banner is on screen", !!banner(W) && banner(W).textContent.includes(MSG));
    t("…naming this copy's version and the minimum", banner(W).textContent.includes("This copy is v" + CUR + "; the minimum is v" + (CUR + 2)));
    t("…the app is told (NOT SAVED badge)", !!hooked && hooked.min === CUR + 2);
    t("…the edit is kept on this device", C.acts[0].n === "Fencing — Year 9");
    t("…and recorded as refused", W.__lexLock.journal().some(e => e.table === "lex_data" && e.key === "lex12-acts" && e.v === CUR));
    t("…the shared log still takes the refused copy's entry, with its version", L.st.log.length === 1 && L.st.log[0].action === "SAVE_BLOCKED"
      && L.st.log[0].client_version === CUR && L.st.log[0].version_blocked === true && L.st.log[0].app_version === "v" + CUR && L.st.log[0].user_email === "a.teacher@example.test");
    const sentBefore = L.st.sent;
    C.acts = [{ id: "a1", n: "Fencing — Year 10", di: [0] }];
    const r2 = await C.push(); await settle();
    t("…later saves from it are not sent at all", r2.failed.includes("acts") && L.st.sent === sentBefore && L.st.refused === 1);
    t("…and it still reads", (await (await W.fetch("https://db.test/rest/v1/lex_data?key=eq.lex12-acts&select=value,updated_at&limit=1", { headers: { apikey: "k" } })).json()).length === 1);
    await W.fetch("https://db.test/rest/v1/lex_signins", { method: "POST", headers: { apikey: "k" }, body: JSON.stringify({ email: "a.teacher@example.test", file: "lex12" }) });
    t("a sign-in record is never stopped, and carries the version", L.st.signins.length === 1 && L.st.signins[0].client_version === CUR);
    t("only one shared-log entry per page", L.st.log.length === 1);
    buttonIn(banner(W), "Reload now").click();
    t("the banner's Reload fetches a fresh copy and keeps the page's view", /[?&]_v=\d+/.test(W.location.replaced || "") && /view=x/.test(W.location.replaced) && /#staff$/.test(W.location.replaced));
  }
  // ── the current version ──
  {
    const blob = mkServer({ acts: [{ id: "a1", n: "Fencing", di: [0] }] }), L = mkLock(blob.fetch, { min: CUR, enforce: true }), ls = mkLS();
    const W = installWrap(mkWin(L.fetch, ls)), C = mkClient({ fetch: (u, o) => W.fetch(u, o) }, ls, { window: W });
    await C.load(); C.acts = [{ id: "a1", n: "Fencing — Year 9", di: [0] }];
    const r = await C.push();
    t("current version: the save goes through", r.wrote === 1 && !r.failed.length && blob.get("acts")[0].n === "Fencing — Year 9" && L.st.refused === 0);
    t("…the database saw this copy's version", L.st.seen.some(x => x.tbl === "lex_data" && x.cv === String(CUR)));
    t("…no banner, nothing recorded as refused", !banner(W) && !W.__lexLock.journal().length && !W.__lexLock.blocked());
  }
  // ── enforcement off ──
  {
    const blob = mkServer({ acts: [{ id: "a1", n: "Fencing", di: [0] }] }), L = mkLock(blob.fetch, { min: CUR + 50, enforce: false }), ls = mkLS();
    const W = installWrap(mkWin(L.fetch, ls)), C = mkClient({ fetch: (u, o) => W.fetch(u, o) }, ls, { window: W }), A = mkLockApp(W);
    const cfg = await A.gate(true);
    await C.load(); C.acts = [{ id: "a1", n: "Fencing — Year 9", di: [0] }];
    const r = await C.push();
    t("lock off: a minimum above this copy changes nothing", cfg.state === "ok" && cfg.enforce === false && r.wrote === 1 && blob.get("acts")[0].n === "Fencing — Year 9");
    t("…no banner on load or on saving", !banner(W) && !W.__lexLock.blocked());
    L.st.installed = false;
    const c2 = await A.gate(true);
    t("lock not installed: reported as missing, and nothing blocks", c2.state === "missing" && !banner(W) && (await A.att(0, "Golf", "pupil.two@example.test", "a", "P")) === true);
  }
  // ── the staff portal's register, through a release ──
  {
    const rows = mkRows(), L = mkLock(rows.fetch, { min: CUR, enforce: true }), ls = mkLS();
    const W = installWrap(mkWin(L.fetch, ls)), A = mkLockApp(W, "staff");
    t("staff register: a mark from the current version is saved", (await A.att(1, "Golf", "pupil.one@example.test", "a", "P")) === true && rows.rows.length === 1
      && L.st.seen.some(x => x.tbl === "lex_attendance" && x.cv === String(CUR)));
    L.st.min = CUR + 1;                                     // a later release raised the minimum
    const ok2 = await A.att(1, "Golf", "pupil.one@example.test", "a", "L"); await settle();
    t("staff register: after the minimum is raised the mark is refused", ok2 === false && rows.rows.length === 1 && L.st.refused === 1);
    t("…the phone shows the red banner and NOT SAVED", !!banner(W) && banner(W).textContent.includes(MSG) && A.status === "error" && /out of date/.test(A.err));
    const sent = L.st.sent;
    t("…the next mark is not sent", (await A.att(1, "Golf", "pupil.three@example.test", "a", "P")) === false && L.st.sent === sent);
    t("…both marks are recorded on the phone", W.__lexLock.journal().filter(e => e.table === "lex_attendance").length === 2);
    t("…the shared log shows the refused copy", L.st.log.some(r => r.action === "SAVE_BLOCKED" && r.version_blocked === true && /lex_attendance/.test(r.detail)));
    // Reload into the new release (same browser storage).
    L.st.min = CUR;
    const W2 = installWrap(Object.assign(mkWin(L.fetch, ls))), A2 = mkLockApp(W2, "staff");
    await A2.gate(true);
    const rep = report(W2), text = rep ? rep.textContent : "";
    t("after reloading: the refused marks are listed, not lost", !!rep && /2 changes were refused/.test(text)
      && text.includes("Register: Golf, Sat 3 Oct, pupil.one@example.test, session a: L") && text.includes("pupil.three@example.test"));
    t("…with no red banner (this copy can save)", !banner(W2) && !A2.blocked());
    t("…and a fresh mark saves", (await A2.att(1, "Golf", "pupil.one@example.test", "a", "L")) === true && rows.rows.length === 2);
    buttonIn(rep, "Dismiss").click();
    t("dismissing the list clears it", !report(W2) && !W2.__lexLock.journal().length);
  }
  // ── the banner on load ──
  {
    const rows = mkRows(), L = mkLock(rows.fetch, { min: CUR + 1, enforce: true }), ls = mkLS();
    ls.setItem("lex12-blockedwrites", JSON.stringify([{ id: "x", at: "2026-10-03T09:00:00.000Z", v: CUR, table: "lex_attendance", method: "POST", key: null, query: "", body: '{"di":0,"act":"Golf","email":"pupil.two@example.test","sess":"a","code":"P"}' }]));
    const W = installWrap(mkWin(L.fetch, ls)), A = mkLockApp(W, "admin");
    await A.gate(true); await settle();
    t("on load below the minimum: the red banner shows before any edit", !!banner(W) && banner(W).textContent.includes(MSG) && L.st.sent === 1 && rows.rows.length === 0);
    t("…the shared log records it", L.st.log.length === 1 && /found on loading/.test(L.st.log[0].detail));
    t("…and the refused-changes list waits until a copy that can save", !report(W) && W.__lexLock.journal().length === 1);
    W.__lexLock.report();
    t("…even when asked for directly", !report(W));
    const blob = mkServer({}), L2 = mkLock(blob.fetch, { min: CUR, enforce: true }), W2 = installWrap(mkWin(L2.fetch, mkLS())), A3 = mkLockApp(W2, "admin");
    await A3.gate(true);
    t("a copy that can save, with nothing refused, shows neither", !banner(W2) && !report(W2));
  }
  // ── Settings → Cloud Sync status, and the SQL it hands out ──
  {
    const A = mkLockApp(installWrap(mkWin(async () => ({ ok: true, json: async () => [], text: async () => "" }), mkLS())));
    const txt = ls => ls.map(l => l.t).join(" | ");
    const oldPhone = { client_version: "", user_agent: LOCK_UA_PHONE, last_seen: "2026-10-02T09:14:00+00:00" };
    const cur = { client_version: String(CUR), user_agent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36", last_seen: "2026-10-02T10:00:00+00:00" };
    const off = txt(A.lines({ state: "ok", min: 0, enforce: false }, [oldPhone, cur], CUR, false));
    t("status, lock off: says so", /^OFF — every copy can save\./.test(off));
    t("…and names the old copies still writing", off.includes("no version (a copy older than v178): 1 browser") && off.includes("Chrome on Android") && off.includes("Switching on now would block them"));
    t("…once they have reloaded, says it is safe", txt(A.lines({ state: "ok", min: 0, enforce: false }, [cur], CUR, false)).includes("✓ No copy below v" + CUR + " has written"));
    t("status, lock on: shows the minimum", txt(A.lines({ state: "ok", min: CUR, enforce: true }, [cur], CUR, false)).startsWith("ON — copies older than v" + CUR + " cannot save."));
    t("status, not installed: says so", txt(A.lines({ state: "missing" }, null, CUR, false)).startsWith("Not installed on the database"));
    t("status: this copy blocked", txt(A.lines({ state: "ok", min: CUR + 1, enforce: true }, [], CUR, true)).includes("This copy: v" + CUR + " — BLOCKED"));
    const SQLP = require("path").join(require("path").dirname(HTML), "LEX-version-lock.sql");
    if (!skipIf(!fs.existsSync(SQLP), "no LEX-version-lock.sql beside the app — SQL checks")) {
      const sql = fs.readFileSync(SQLP, "utf-8");
      t("the switch-on / raise / switch-off SQL in Cloud Sync is the SQL in the file", sql.includes(A.sql("on", 178)) && sql.includes(A.sql("raise", 179)) && sql.includes(A.sql("off")));
      t("SQL: installed switched off", /enforce\s+boolean not null default false/.test(sql) && !/insert into public\.lex_config[^;]*true/.test(sql));
      t("SQL: refuses a missing or lower version, only while on", sql.includes("return cfg.enforce and (v is null or v < cfg.min_app_version);"));
      t("SQL: reads the same header the app sends", sql.includes("->> 'x-lex-version'") && WRAP_SRC.includes("h.set('x-lex-version'"));
      t("SQL: one check per request, also when a change matches no rows", sql.includes("before insert or update or delete on public.%I for each statement execute function public.lex_version_gate()"));
      t("SQL: every lex_ table is locked except the audit tables, which record instead",
        sql.includes("left(c.relname, 4) = 'lex_'") && sql.includes("c.relname not in ('lex_config', 'lex_lock_seen')") && sql.includes("if t.relname in ('lex_log', 'lex_signins') then"));
      t("SQL: the anon key can read the settings but not change them", sql.includes('create policy "lex_config read" on public.lex_config for select to anon, authenticated using (true);')
        && sql.includes("revoke insert, update, delete, truncate on public.lex_config from anon, authenticated;") && !/policy[^;]*on public\.lex_config for (insert|update|delete|all)/.test(sql));
      t("SQL: the self-test undoes itself", /raise exception 'LEX LOCK SELF-TEST — nothing was saved\. %', r;\s*end \$\$;/.test(sql));
    }
  }
  t("no 'leave site?' prompt on the reload the banner asks for", has('if((_hasPendingSupaWrite || syncStatus==="error") && !_lexBlocked()){'));
  t("the lock setting is read on load, in every view", has("  if(supaConnected)_checkVersionGate(true); // v178"));
  t("…and during the refresh cycle", has("    _checkVersionGate(); // v178"));
  t("Cloud Sync shows the lock's state", has("  el.appendChild(_lockStatusCard()); // v178"));
}

// ════════════════════════════════════════════════════════════════════════════
// v179 — cloud snapshots (lex_snapshots). mkSnapServer stands in for the table as
// LEX-snapshots.sql sets it up: inserts and reads only (an update or delete through the key is
// refused), one daily snapshot per day, and after each insert the 14 newest daily and the 20
// newest others kept. The SQL text is checked against those rules below. The app side is the
// shipped code. All names, emails and activities are invented.
var SNAP_SRC = [
  grab("function h(tag,attrs,...ch){", "\r\n}", "h"),
  grab("const CURRENT_VERSION = '", "';", "CURRENT_VERSION"),
  grab("const _BLOB_LABEL={", "};", "_BLOB_LABEL"),
  grab("function _logUuid(){", "\r\n}", "_logUuid"),
  grab("function _deviceLabel(uaIn){", "\r\n}", "_deviceLabel"),
  grab("function _lexBlocked(){", "\r\n", "_lexBlocked"),
  grab("let _snapStatus={state:\"unknown\"};", "let _snapLastAction=0;", "v179 state"),
  grab("function _londonDay(d){", "\r\n}", "_londonDay"),
  grab("function _fullBackupPayload(withLocalSnapshots){", "\r\n}", "_fullBackupPayload"),
  grab("function _snapshotSummary(p){", "\r\n}", "_snapshotSummary"),
  grab("function _snapshotCountsText(s){", "\r\n}", "_snapshotCountsText"),
  grab("function _snapshotDrops(newer,older){", "\r\n}", "_snapshotDrops"),
  grab("async function _gzipB64(str){", "\r\n}", "_gzipB64"),
  grab("async function _gunzipB64(b64){", "\r\n}", "_gunzipB64"),
  grab("function _snapHeaders(extra){", "\r\n", "_snapHeaders"),
  grab("function _snapError(status,t){", "\r\n}", "_snapError"),
  grab("async function takeCloudSnapshot(kind,reason){", "\r\n}", "takeCloudSnapshot"),
  grab("async function snapshotBeforeAction(what){", "\r\n}", "snapshotBeforeAction"),
  grab("async function _snapshotBeforeRun(auto){", "\r\n}", "_snapshotBeforeRun"),
  grab("async function _dailyCloudSnapshot(){", "\r\n}", "_dailyCloudSnapshot"),
  grab("function _dailyCloudSnapshotTick(){", "\r\n}", "_dailyCloudSnapshotTick"),
  grab("function _updateSnapshotBanner(){", "\r\n}", "_updateSnapshotBanner"),
  grab("function _paintSnapBadge(b){", "\r\n}", "_paintSnapBadge"),
  grab("function _localBackupNudge(){", "\r\n}", "_localBackupNudge"),
  grab("async function snapshotsLoad(limit){", "\r\n}", "snapshotsLoad"),
  grab("async function snapshotData(id){", "\r\n}", "snapshotData"),
  grab("function _blobTypeOk(k,v){", "\r\n}", "_blobTypeOk"),
  grab("async function _restoreFullBackup(data,label){", "\r\n}", "_restoreFullBackup"),
  grab("async function runAllocationChecked(auto,everyone){", "\r\n}", "runAllocationChecked")
].join("\n");
var mkSnapServer = () => {
  const st = { rows: [], missing: false, down: false, hideDaily: false, clock: Date.parse("2026-10-05T07:00:00Z"), posts: 0, gets: 0, reqs: 0 };
  const resp = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
    headers: { get: () => null }, clone() { return this; } });
  const fetch = async (url, o) => {
    o = o || {};
    const m = String(o.method || "GET").toUpperCase(), q = new URL(url).searchParams;
    st.reqs++;
    if (st.down) throw new TypeError("Failed to fetch");
    if (st.missing) return resp(404, '{"code":"42P01","message":"relation \\"public.lex_snapshots\\" does not exist"}');
    if (m === "PATCH" || m === "DELETE") return resp(403, '{"code":"42501","message":"permission denied for table lex_snapshots"}');
    if (m === "POST") {
      st.posts++;
      const r = JSON.parse(o.body);
      if (r.kind === "daily" && st.rows.some(x => x.pfx === r.pfx && x.kind === "daily" && x.day === r.day))
        return resp(409, '{"code":"23505","message":"duplicate key value violates unique constraint \\"lex_snapshots_one_daily\\""}');
      st.rows.push(Object.assign({}, r, { created_at: new Date(st.clock += 1000).toISOString() }));
      for (const daily of [true, false]) {          // retention, per system: 14 daily, 20 others
        const keep = new Set(st.rows.filter(x => (x.kind === "daily") === daily).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, daily ? 14 : 20));
        st.rows = st.rows.filter(x => (x.kind === "daily") !== daily || keep.has(x));
      }
      return resp(201, "");
    }
    st.gets++;
    let out = st.rows.filter(r => ["pfx", "kind", "day", "id"].every(f => !q.get(f) || "eq." + r[f] === q.get(f)));
    if (st.hideDaily && q.get("kind") === "eq.daily") out = [];       // two admins checking at the same moment
    out = out.slice().sort((a, b) => b.created_at.localeCompare(a.created_at));
    const sel = (q.get("select") || "").split(",").filter(Boolean);
    return resp(200, out.slice(0, +q.get("limit") || 1000).map(r => sel.length ? Object.fromEntries(sel.map(k => [k, r[k]])) : r));
  };
  return { fetch, st };
};
var SNAP_FIX = () => ({
  acts: [{ id: "g", n: "Golf", di: [0, 1] }, { id: "f", n: "Fencing", di: [0] }],
  staff: [{ c: "AAA", n: "Ann Able" }, { c: "BBB", n: "Bo Bee" }],
  sa: { "0|AAA": "Golf", "1|AAA": "Golf", "0|BBB": "Fencing" },
  pupils: [{ email: "p1@example.test" }, { email: "p2@example.test" }, { email: "p3@example.test" }, { email: "p4@example.test" }],
  dates: [{ label: "Sat 3 Oct", half: "A1" }, { label: "Sat 7 Nov", half: "A2" }],
  priorYTD: {},
  allocOverrides: { a1: { "p1@example.test": "Golf", "p2@example.test": "Golf", "p3@example.test": "Fencing" }, a2: { "p1@example.test": "Fencing", "p4@example.test": "Golf" },
    _reason: { a1: { "p1@example.test": { to: "Golf", why: "clash" }, "p2@example.test": { to: "Golf", why: "parent request" } }, a2: { "p4@example.test": { to: "Golf", why: "medical" } } } },
  allocDateOverrides: { "0|p1@example.test": "Fencing", "1|p2@example.test": "__UNASSIGNED__" },
  allocHistory: [], formData: [{ email: "p1@example.test" }, { email: "p2@example.test" }], allocRes: [{ email: "p1@example.test", half: "A1", act: "Golf" }],
  venues: [{ name: "Hall" }], consentMap: { "p1@example.test": { golf: true }, "p2@example.test": { golf: true }, "p3@example.test": {} },
  savedSubGroups: [], notepadText: "invented notes",
  attendance: { "0|Golf|p1@example.test": { a: "P", b: "L" }, "0|Golf|p2@example.test": { a: "A", b: "" }, "1|Golf|p1@example.test": { a: "", b: "" } },
  blocks: { batches: { "10": "b1" }, sets: [{ yg: "10", set_code: "10A" }, { yg: "10", set_code: "10B" }], members: [] }
});
// One admin's copy of LEX: the shipped snapshot, restore and run code over its own state. W: the
// page (fetch, local storage, the clock as W.now).
var mkSnapApp = (W, O) => new Function("W", "O", `
  class Node{}
  class El extends Node{constructor(t){super();this.tagName=String(t).toUpperCase();this.kids=[];this.style={};this.attrs={};this._t="";this.parent=null;this.id="";this.on={};this.className="";}
    get textContent(){return this._t+this.kids.map(k=>k.textContent).join("");} set textContent(v){this._t=String(v);this.kids=[];}
    set innerHTML(v){this._t="";this.kids=[];} get firstChild(){return this.kids[0]||null;}
    appendChild(c){c.parent=this;this.kids.push(c);return c;}
    insertBefore(c,ref){c.parent=this;const i=this.kids.indexOf(ref);this.kids.splice(i<0?this.kids.length:i,0,c);return c;}
    remove(){if(this.parent){this.parent.kids=this.parent.kids.filter(k=>k!==this);this.parent=null;}}
    setAttribute(k,v){this.attrs[k]=String(v);if(k==="id")this.id=String(v);} addEventListener(t,f){this.on[t]=f;}
    find(f){if(f(this))return this;for(const k of this.kids){const r=k.find?k.find(f):null;if(r)return r;}return null;}}
  class Txt extends Node{constructor(s){super();this.textContent=s;}}
  const body=new El("body");
  const document={body,createElement:t=>new El(t),createTextNode:s=>new Txt(s),getElementById:id=>body.find(e=>e.id===id),querySelector:()=>null};
  const window=W,localStorage=W.localStorage,navigator={userAgent:"Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36"};
  const fetch=(u,o)=>W.fetch(u,o);
  class Date extends globalThis.Date{constructor(...a){if(a.length)super(...a);else super(W.now);} static now(){return W.now;}}
  const supaClient={url:"https://db.test",key:"k"},PFX="lex12";
  const S0=JSON.parse(JSON.stringify(O.s));
  let acts=S0.acts,staff=S0.staff,sa=S0.sa,pupils=S0.pupils,dates=S0.dates,priorYTD=S0.priorYTD,allocOverrides=S0.allocOverrides,
      allocDateOverrides=S0.allocDateOverrides,allocHistory=S0.allocHistory,formData=S0.formData,allocRes=S0.allocRes,venues=S0.venues,
      consentMap=S0.consentMap,savedSubGroups=S0.savedSubGroups,notepadText=S0.notepadText,attendance=S0.attendance,leavers=S0.leavers||{},activityLog=[],snapshots=[{ts:"x",label:"local"}];
  const blocks=S0.blocks;
  const R={log:[],toasts:[],confirms:[],engine:0,engineAt:[],forced:[],saved:0,localSnaps:[]};
  function logAction(a,d){R.log.push(a+": "+(d||""));}
  function toast(m){R.toasts.push(m);}
  function confirm(m){R.confirms.push(m);return O.confirm?O.confirm(m):true;}
  function isStaffView(){return !!O.staff;} function isPublicTimetable(){return false;}
  function blockBackupPayload(){return JSON.parse(JSON.stringify(blocks));}
  async function blocksLoad(){} function blockRestoreRows(){return null;} async function blocksCommit(){}
  function takeSnapshot(l){R.localSnaps.push(l);return true;}
  function markBlobsForOverwrite(keys){R.forced.push(...keys);}
  function saveAll(){R.saved++;} function render(){} function _goToSyncCard(){}
  async function _engineInputsStale(){return [];} async function _refreshBeforeEdit(){}
  function runAllocEngineV12(){R.engine++;R.engineAt.push(W.rows?W.rows():0);}
  const console={error(){},warn(){},log(){}};
  ${SNAP_SRC}
  return {R,document,take:takeCloudSnapshot,before:snapshotBeforeAction,daily:_dailyCloudSnapshot,tick:_dailyCloudSnapshotTick,afterLoad(){_snapAfterLoad=true;},
    run:runAllocationChecked,restore:_restoreFullBackup,list:snapshotsLoad,data:snapshotData,summary:_snapshotSummary,drops:_snapshotDrops,
    payload:_fullBackupPayload,nudge:_localBackupNudge,status:()=>_snapStatus,banner:()=>document.getElementById("lex-snapshot-banner"),
    state:()=>({acts,staff,sa,pupils,dates,allocOverrides,allocDateOverrides,consentMap,attendance,formData,allocRes,venues,leavers,notepad:notepadText})};`)(W, O);
async function v179Tests() {
  S("v179 — cloud snapshots");
  const settle = () => new Promise(r => setTimeout(r, 20));
  const CUR = +((src.match(/CURRENT_VERSION = 'v(\d+)'/) || [])[1]);
  const T0 = Date.parse("2026-10-05T07:30:00Z"), DAY = 86400000;
  const page = (srv, extra) => Object.assign({ fetch: srv.fetch, localStorage: mkLS(), now: T0, rows: () => srv.st.rows.length,
    __LEX_USER__: { email: "admin.one@example.test", name: "Admin One" } }, extra || {});
  const EMPTY = () => Object.assign(SNAP_FIX(), { acts: [], pupils: [{ email: "only@example.test" }], allocOverrides: {}, consentMap: {}, sa: {}, allocRes: [], notepadText: "" });
  // ── the counts ──
  {
    const A = mkSnapApp(page(mkSnapServer()), { s: SNAP_FIX() }), sm = A.summary(A.payload(false));
    t("summary: half-term overrides per half", JSON.stringify(sm.ovr) === '{"a1":3,"a2":2}', JSON.stringify(sm.ovr));
    t("summary: reasons, per-date entries, staff entries", sm.reasons === 3 && sm.dateOvr === 2 && sm.staffEntries === 3);
    t("summary: pupils, consent, attendance marks (blank marks not counted)", sm.pupils === 4 && sm.consent === 3 && sm.att === 3);
    t("summary: activities, responses, set lists", sm.acts === 2 && sm.responses === 2 && sm.sets === 2);
    t("the cloud copy leaves out this browser's local snapshots; the download keeps them", !("snapshots" in A.payload(false)) && A.payload(true).snapshots.length === 1);
    const d = A.drops({ ovr: { a1: 10, a2: 7 }, reasons: 0, dateOvr: 300, staffEntries: 800, pupils: 410, consent: 26, att: 1500 },
      { ovr: { a1: 39, a2: 31 }, reasons: 70, dateOvr: 310, staffEntries: 805, pupils: 410, consent: 38, att: 1480 }).join(" | ");
    t("a 30 Sept-style copy stands out against the one before", d.includes("A1 overrides 39→10") && d.includes("A2 overrides 31→7") && d.includes("reasons 70→0") && d.includes("consent 38→26"), d);
    t("…and ordinary changes do not", !/per-date|staff entries|pupils|attendance/.test(d));
  }
  // ── compress, download, restore ──
  {
    const srv = mkSnapServer();
    const A = mkSnapApp(page(srv), { s: SNAP_FIX() });
    const r = await A.take("manual", "Taken by hand");
    const row = srv.st.rows[0] || {};
    t("a snapshot is stored compressed, with who, device, version and counts", r.ok && srv.st.rows.length === 1 && /^[A-Za-z0-9+/=]+$/.test(row.data)
      && row.size_bytes > 0 && row.size_bytes < JSON.stringify(A.payload(false)).length && row.created_by === "admin.one@example.test" && row.device === "Chrome on Windows"
      && row.app_version === "v" + CUR && row.pfx === "lex12" && row.kind === "manual" && row.summary.pupils === 4);
    const back = await A.data(row.id);
    const want = A.payload(false); delete want._createdAt; const got = Object.assign({}, back); delete got._createdAt;
    t("download: the snapshot decompresses to exactly the backup", JSON.stringify(got) === JSON.stringify(want));
    const B = mkSnapApp(page(srv), { s: EMPTY() });
    const ok = await B.restore(await B.data(row.id), "cloud snapshot (Taken by hand)");
    const st = B.state(), F = SNAP_FIX();
    t("restore: puts every shared collection back", ok === true && JSON.stringify(st.acts) === JSON.stringify(F.acts) && JSON.stringify(st.allocOverrides) === JSON.stringify(F.allocOverrides)
      && st.pupils.length === 4 && JSON.stringify(st.consentMap) === JSON.stringify(F.consentMap) && JSON.stringify(st.sa) === JSON.stringify(F.sa) && st.notepad === "invented notes");
    t("…through the confirmed-restore path (the restored keys may overwrite)", ["acts", "pupils", "allocoverrides", "consentmap"].every(k => B.R.forced.includes(k)) && B.R.saved === 1);
    t("…saying per-date entries and attendance are not written back", /NOT written back yet: per-date entries and attendance marks/.test(B.R.confirms[0] || ""));
    const keep = { "left@example.test": { surname: "Sample" } }, K = mkSnapApp(page(mkSnapServer()), { s: Object.assign(EMPTY(), { leavers: keep }) });
    const old = Object.assign({}, want); delete old.leavers; await K.restore(old, "a backup from before v211");
    t("v211: restoring a backup from before v211 keeps the names already held; a newer one brings its own", JSON.stringify(K.state().leavers) === JSON.stringify(keep) && !K.R.forced.includes("leavers")
      && await K.restore(Object.assign({}, want, { leavers: { "b@example.test": { surname: "Bee" } } }), "newer") && Object.keys(K.state().leavers).join() === "b@example.test" && K.R.forced.includes("leavers"));
    const pre = srv.st.rows.find(x => x.reason === "Before a restore");
    t("…after a cloud snapshot of what it replaces", !!pre && pre.summary.pupils === 1 && pre.kind === "action");
    const C = mkSnapApp(page(srv), { s: EMPTY(), confirm: m => !/FAILED/.test(m) });
    const data = await C.data(row.id); srv.st.down = true;
    t("restore: if that snapshot fails and you cancel, nothing changes", (await C.restore(data, "cloud snapshot")) === false && C.state().pupils.length === 1 && C.R.saved === 0
      && C.R.confirms.some(m => /cloud snapshot before a restore FAILED/.test(m)));
  }
  // ── once a day ──
  {
    const srv = mkSnapServer(), dailies = () => srv.st.rows.filter(r => r.kind === "daily");
    const Sv = mkSnapApp(page(srv), { s: SNAP_FIX(), staff: true });
    await Sv.daily();
    t("the staff portal takes no snapshot", srv.st.rows.length === 0 && srv.st.gets === 0);
    const A = mkSnapApp(page(srv), { s: SNAP_FIX() }), B = mkSnapApp(page(srv), { s: SNAP_FIX() });
    await A.daily();
    t("the first admin load of the day takes the daily snapshot", dailies().length === 1 && dailies()[0].day === "2026-10-05" && A.status().state === "ok");
    await B.daily(); await A.daily();
    t("…once only: another admin, or a reload, finds it", dailies().length === 1 && B.status().state === "ok" && srv.st.posts === 1);
    srv.st.hideDaily = true;
    const C = mkSnapApp(page(srv), { s: SNAP_FIX() }); await C.daily();
    t("…and two admins at the same moment still make one (the database refuses the second)", dailies().length === 1 && C.status().state === "ok" && srv.st.posts === 2);
    srv.st.hideDaily = false;
    const W = page(srv), D = mkSnapApp(W, { s: SNAP_FIX() });
    await D.daily(); D.afterLoad();
    W.now = T0 + DAY; D.tick(); await settle();
    t("a tab left open overnight takes the next day's", dailies().length === 2 && dailies().some(r => r.day === "2026-10-06"));
  }
  // ── when it fails ──
  {
    const srv = mkSnapServer(); srv.st.missing = true;
    const W = page(srv), A = mkSnapApp(W, { s: SNAP_FIX() });
    await A.daily(); A.afterLoad();
    t("not set up: the daily snapshot is reported as failed, saying why", A.status().state === "failed" && /LEX-snapshots\.sql/.test(A.status().error));
    t("…with the red banner", !!A.banner() && A.banner().textContent.includes("Today's cloud snapshot is missing"));
    const reqs = srv.st.reqs; W.now += 5 * 60000; A.tick(); await settle();
    t("…retried every 10 minutes, not on every refresh", srv.st.reqs === reqs && reqs > 0);
    srv.st.missing = false; W.now += 6 * 60000; A.tick(); await settle();
    t("…and once it works, the banner goes", A.status().state === "ok" && !A.banner() && srv.st.rows.length === 1);
  }
  // ── before an allocation run ──
  {
    const srv = mkSnapServer(), W = page(srv), A = mkSnapApp(W, { s: SNAP_FIX() });
    t("the Run button takes a cloud snapshot first", (await A.run(false)) === true && A.R.engine === 1 && A.R.engineAt[0] === 1 && srv.st.rows[0].reason === "Before an allocation run");
    srv.st.down = true;
    const N = mkSnapApp(W, { s: SNAP_FIX(), confirm: () => false });
    t("…if it fails, it asks, and Cancel does not run", (await N.run(false)) === false && N.R.engine === 0 && /cloud snapshot before an allocation run FAILED/.test(N.R.confirms[0] || ""));
    const Y = mkSnapApp(W, { s: SNAP_FIX(), confirm: () => true });
    t("…OK runs without one", (await Y.run(false)) === true && Y.R.engine === 1);
    srv.st.down = false;
    const Au = mkSnapApp(W, { s: SNAP_FIX() });
    await Au.run(true); await Au.run(true);
    t("an automatic re-run takes one, then at most one per 10 minutes", Au.R.engine === 2 && srv.st.rows.filter(r => r.reason === "Before an automatic allocation re-run").length === 1);
    W.now += 11 * 60000; srv.st.down = true;
    t("…and if that fails it is skipped, without asking", (await Au.run(true)) === false && Au.R.engine === 2 && Au.R.confirms.length === 0);
  }
  // ── every other bulk change ──
  {
    const labels = ['"an activities import"', '"“"+title+"”"', '"a pupil import"', '"a pupil import (full sync)"', '"a venues import"', '"a parent-contacts import"',
      'isDates?"an upload of Saturdays":"a form-responses import"', '"clearing all form responses"', '"a set-list import"', '"“Archive & Start New Term”"', '"restoring the archived term “"+a.name+"”"',
      '"clearing all consent"', '"clearing all date overrides"', '"restoring an auto-snapshot"', '"restoring a local snapshot"'];
    const missing = labels.filter(l => !has("snapshotBeforeAction(" + l + ")"));
    t("a cloud snapshot before every import, clear-all, restore and Archive & Start New Term", !missing.length, missing.join(", "));
    // The call, then the change it protects, close behind it.
    const before = (call, change) => { const a = src.indexOf(call), b = src.indexOf(change, a); return a >= 0 && b > a && b - a < 3000; };
    t("…taken before anything is changed", before('snapshotBeforeAction("a set-list import")', "blocksCommit(rows)")
      && before('snapshotBeforeAction("“Archive & Start New Term”")', "acts=[];dates=[];sa={};")
      && before('snapshotBeforeAction("a restore")', "if(Array.isArray(data.acts))acts=data.acts;")
      && before("_snapshotBeforeRun(auto)", "  runAllocEngineV12(")
      && before('snapshotBeforeAction("clearing all consent")', "    consentMap={};"));
    t("the backup file restore uses the same path", has('      await _restoreFullBackup(data,"backup file"); // v179'));
    t("the download and the cloud copies are built by one function", has("const payload=_fullBackupPayload(true); // v179"));
    t("the daily snapshot follows the first cloud load, and the refresh cycle", has('_snapAfterLoad=true;if(syncStatus!=="error")_dailyCloudSnapshot(); // v179') && has("    _dailyCloudSnapshotTick(); // v179"));
  }
  // ── retention ──
  {
    const srv = mkSnapServer(), W = page(srv), A = mkSnapApp(W, { s: SNAP_FIX() });
    for (let i = 0; i < 16; i++) { W.now = T0 + i * DAY; await A.take("daily", "Daily"); }
    for (let i = 0; i < 22; i++) await A.take(i % 2 ? "manual" : "action", "Before x");
    const k = kind => srv.st.rows.filter(r => (r.kind === "daily") === kind);
    t("retention: the 14 newest daily snapshots and the 20 newest others", k(true).length === 14 && k(false).length === 20
      && k(true).map(r => r.day).sort()[0] === "2026-10-07");
    const L = await A.list(60);
    t("the list is newest first, without the data", L.rows.length === 34 && L.rows[0].created_at >= L.rows[1].created_at && !("data" in L.rows[0]));
  }
  // ── the v178 lock ──
  {
    const srv = mkSnapServer(), Lk = mkLock(srv.fetch, { min: CUR, enforce: true });
    const W = installWrap(mkWin(Lk.fetch, mkLS())); W.now = T0;
    const A = mkSnapApp(W, { s: SNAP_FIX() });
    t("a snapshot write carries this copy's version", (await A.take("manual", "x")).ok && Lk.st.seen.some(x => x.tbl === "lex_snapshots" && x.cv === String(CUR)));
    Lk.st.min = CUR + 1;
    const r = await A.take("manual", "y");
    t("…and an out-of-date copy cannot write one", !r.ok && /out of date/.test(r.error) && srv.st.rows.length === 1);
  }
  // ── reminders ──
  {
    const W = page(mkSnapServer()), A = mkSnapApp(W, { s: SNAP_FIX() });
    W.localStorage.setItem("lex12-lastbackupdate", new Date(T0 - 3 * DAY).toISOString());
    t("downloaded 3 days ago: no nudge", A.nudge() === null);
    W.localStorage.setItem("lex12-lastbackupdate", new Date(T0 - 8 * DAY).toISOString());
    t("over a week: a nudge to download one", (A.nudge() || {}).textContent === "💾 8 days");
  }
  // ── the database side ──
  const SQLP = require("path").join(require("path").dirname(HTML), "LEX-snapshots.sql");
  if (!skipIf(!fs.existsSync(SQLP), "no LEX-snapshots.sql beside the app — SQL checks")) {
    const sql = fs.readFileSync(SQLP, "utf-8");
    const inst = sql.slice(0, sql.indexOf("(f) SELF-TEST"));
    t("SQL: the key may insert and read", /create policy "lex_snapshots insert" on public\.lex_snapshots for insert to anon, authenticated with check \(true\);/.test(inst)
      && /create policy "lex_snapshots read" on public\.lex_snapshots for select to anon, authenticated using \(true\);/.test(inst)
      && inst.includes("grant select, insert on public.lex_snapshots to anon, authenticated;"));
    t("SQL: …but not update or delete", inst.includes("revoke update, delete, truncate on public.lex_snapshots from anon, authenticated;")
      && !/policy[^;]*on public\.lex_snapshots for (update|delete|all)/.test(inst) && !/grant[^;]*(update|delete)[^;]*lex_snapshots/.test(inst));
    t("SQL: pruning runs in the database as the owner, after each insert",
      /create or replace function public\.lex_snapshots_prune\(\) returns trigger\s+language plpgsql security definer/.test(inst)
      && inst.includes("after insert on public.lex_snapshots for each statement execute function public.lex_snapshots_prune()"));
    t("SQL: …keeping 14 daily and 20 others per system", inst.includes("partition by pfx, (kind = 'daily') order by created_at desc, id")
      && inst.includes("r.rn > case when r.kind = 'daily' then 14 else 20 end"));
    t("SQL: one daily per day per system", inst.includes("on public.lex_snapshots (pfx, day) where kind = 'daily'"));
    t("SQL: the install ends by putting the new table under the v178 lock",
      inst.split(/\r?\n/).filter(l => l.trim() && !l.trim().startsWith("--")).pop().trim() === "select public.lex_lock_attach_all();");
    t("SQL: the self-test checks an update and a delete as the key, and undoes itself", sql.includes("execute 'set local role anon';")
      && sql.includes("exception when insufficient_privilege then r := r || 'ok anon update refused; ';")
      && sql.includes("exception when insufficient_privilege then r := r || 'ok anon delete refused; ';")
      && /raise exception 'LEX SNAPSHOTS SELF-TEST — nothing was saved\. %', r;\s*end \$\$;/.test(sql));
    const calls = [], re = /rest\/v1\/lex_snapshots/g; let m;
    while ((m = re.exec(src))) calls.push(src.slice(m.index, m.index + 260));
    t("the app only ever reads or inserts snapshots", calls.length >= 3 && calls.every(c => !/method:"(PATCH|DELETE|PUT)"/.test(c)), String(calls.length));
  }
}

async function v181Tests() {
  S("v181 — Admin opened from a portal tab stays Admin");
  // The real hashchange handler, with the flag the start-up dispatch sets.
  const HC = grab("let _lexBootedAsPortal=false;", "\r\n});", "hashchange handler");
  const mkHC = (hash, booted, admin) => {
    const log = [], loc = { hash, reload: () => log.push("reload") };
    let handler = null;
    const win = { addEventListener: (ev, fn) => { if (ev === "hashchange") handler = fn; } };
    const api = new Function("window", "location", "isPublicTimetable", "isAdminUser", "isStaffView", "renderStaffView", "render",
      HC + "\nreturn {set:v=>{_lexBootedAsPortal=v;}};")(win, loc, () => false, () => admin !== false,
      () => loc.hash === "#staff" || loc.hash === "#pupil", () => log.push("staff"), () => log.push("admin"));
    api.set(booted);
    return { go: h => { loc.hash = h; handler(); return log.slice(); }, loc };
  };
  t("portal tab → Admin reloads the page instead of drawing Admin in place", JSON.stringify(mkHC("#staff", true).go("#admin")) === '["reload"]');
  t("…the same for the 'Admin ↗' link (#) and from the pupil preview", JSON.stringify(mkHC("#pupil", true).go("")) === '["reload"]');
  t("admin tab → Admin still just redraws", JSON.stringify(mkHC("#staff", false).go("#admin")) === '["admin"]');
  t("either tab → Staff Portal draws the portal", JSON.stringify(mkHC("", true).go("#staff")) === '["staff"]' && JSON.stringify(mkHC("", false).go("#pupil")) === '["staff"]');
  { const H = mkHC("#staff", true, false), r = H.go("#admin");
    t("non-admins are still bounced back to the portal, not reloaded", r.length === 0 && H.loc.hash === "#staff"); }
  t("the start-up dispatch marks a portal boot", /if\(isPublicTimetable\(\)\|\|isStaffView\(\)\)\{\r\n  _lexBootedAsPortal=true;/.test(src));

  // The real portal refresh: it runs from a timer and a visibilitychange listener that
  // outlive a switch to Admin, so it must do nothing off the portal.
  const SR = "const window={scrollY:0,scrollTo(){}};\n" + grab("function _staffRedraw(){", "\r\n", "_staffRedraw") + "\n" + grab("async function _staffDataRefresh(){", "\r\n}", "_staffDataRefresh");   // v198: redraws through _staffRedraw
  const runSR = async (hash) => {
    const log = [];
    const f = new Function("location", "supaConnected", "supaClient", "document", "loadFromSupabase", "setStaffDataState", "isPublicTimetable", "isStaffView",
      "renderPublicTimetable", "renderStaffView", "updateStaffFreshness", "console", "syncStatus", SR + "\nreturn _staffDataRefresh;")(
      { hash }, true, {}, { hidden: false }, async () => log.push("load"), () => {}, () => false,
      () => hash === "#staff" || hash === "#pupil", () => log.push("timetable"), () => log.push("staff"), () => {}, { error: () => {} }, "online");
    await f();
    return log.join(",");
  };
  t("on Admin the portal refresh draws nothing (the 7 Nov flip)", await runSR("#admin") === "" && await runSR("") === "");
  t("on the Staff Portal it still reloads and redraws", await runSR("#staff") === "load,staff");
  t("on the pupil view too", await runSR("#pupil") === "load,staff");
}

async function v182Tests() {
  S("v182 — the name-search timetable reloads its data");
  // 13 Nov: a Y9 pupil's ?view=timetable tab showed the Autumn 2 rotation from before the 5 Nov
  // re-import. That page loaded once and never again; only the portals reloaded every five minutes.
  const ST = grab("function startPublicTimetableRefresh(){", "\r\n}", "startPublicTimetableRefresh");
  {
    const timers = [], listeners = {}, calls = [];
    const doc = { hidden: false, addEventListener: (ev, fn) => { listeners[ev] = fn; } };
    const refresh = () => calls.push("refresh");
    const api = new Function("document", "setInterval", "clearInterval", "_staffDataRefresh", "STAFF_REFRESH_MS",
      "let _staffRefreshTimer=null;\n" + ST + "\nreturn {start:startPublicTimetableRefresh,timer:()=>_staffRefreshTimer};")(
      doc, (fn, ms) => { timers.push({ fn, ms }); return 7; }, () => {}, refresh, 300000);
    api.start();
    t("a five-minute reload timer is started", timers.length === 1 && timers[0].ms === 300000 && timers[0].fn === refresh && api.timer() === 7);
    t("bringing the tab back to the front reloads at once (the laptop-lid case)", typeof listeners.visibilitychange === "function"
      && (listeners.visibilitychange(), calls.join() === "refresh"));
    doc.hidden = true; listeners.visibilitychange();
    t("…but not when the tab is going into the background", calls.length === 1);
  }
  t("the timetable start-up starts it", has("if(isPublicTimetable()){renderPublicTimetable();startPublicTimetableRefresh();}"));
  t("the timetable does not send the staff presence heartbeat", !/if\(isPublicTimetable\(\)\)\{[^}]*startStaffPresence/.test(src));

  // The real refresh, on the timetable: loads, then redraws keeping the pupil's place.
  const SR = "const window={scrollY:0,scrollTo(){}};\n" + grab("function _staffRedraw(){", "\r\n", "_staffRedraw") + "\n" + grab("async function _staffDataRefresh(){", "\r\n}", "_staffDataRefresh");   // v198: redraws through _staffRedraw
  {
    const log = [];
    const f = new Function("location", "supaConnected", "supaClient", "document", "loadFromSupabase", "setStaffDataState", "isPublicTimetable", "isStaffView",
      "renderPublicTimetable", "_pubRedraw", "renderStaffView", "updateStaffFreshness", "console", "syncStatus", SR + "\nreturn _staffDataRefresh;")(
      { hash: "" }, true, {}, { hidden: false }, async () => log.push("load"), () => {}, () => true, () => false,
      () => log.push("timetable"), () => log.push("redraw"), () => log.push("staff"), () => {}, { error: () => {} }, "online");
    await f();
    t("on the timetable the refresh loads, then redraws keeping the pupil's place", log.join() === "load,redraw", log.join());
  }

  // The real redraw: the cursor goes back into the name box and the page back to where it was.
  const PR = grab("function _pubRedraw(){", "\r\n}", "_pubRedraw");
  const runPR = (focusedId) => {
    const log = [], box = { id: "pub-my-search", value: "Smi", focus: () => log.push("focus"), setSelectionRange: (a, b) => log.push("caret " + a + "-" + b) };
    const doc = { activeElement: focusedId ? { id: focusedId } : null, getElementById: id => id === "pub-my-search" ? box : null };
    const win = { scrollY: 640, scrollTo: (x, y) => log.push("scroll " + y) };
    new Function("document", "window", "renderPublicTimetable", "requestAnimationFrame", PR + "\nreturn _pubRedraw;")(
      doc, win, () => log.push("render"), fn => fn())();
    return log.join();
  };
  t("typing in the name box: redrawn, cursor back at the end, scroll kept", runPR("pub-my-search") === "render,focus,caret 3-3,scroll 640", runPR("pub-my-search"));
  t("not typing: redrawn and scroll kept, no cursor placed", runPR(null) === "render,scroll 640" && runPR("other") === "render,scroll 640");

  // The real My Timetable tab: a name typed before the reload is still there, and searched again.
  const MT = grab("  function buildMyTab(){", "\r\n  }", "buildMyTab");
  {
    const mk = (tag, attrs, ...ch) => ({ tag, attrs: attrs || {}, children: ch.flat(), appendChild(c) { this.children.push(c); return c; }, set innerHTML(v) { this.children = []; } });
    const text = n => n == null ? "" : typeof n === "string" ? n : (n.children || []).map(text).join(" ");
    const tabContent = mk("div");
    const win = { _pubQuery: "Zzyzx" };
    new Function("window", "h", "tabContent", "pupils", "allocRes", "formData", "normEmail", "setTimeout", "requestAnimationFrame", "_pubDataGate", MT + "\nreturn buildMyTab;")(
      win, mk, tabContent, [{ surname: "Testperson", forename: "A", email: "a@x.test" }], [{ email: "a@x.test" }], [], ne, () => {}, () => {}, () => false)();
    const find = (n, pred) => !n || typeof n !== "object" ? null : pred(n) ? n : (n.children || []).reduce((r, c) => r || find(c, pred), null);
    const box = find(tabContent, n => n.attrs && n.attrs.id === "pub-my-search");
    t("the name box keeps what was typed across a reload", !!box && box.attrs.value === "Zzyzx");
    t("…and the search is run again on the fresh data", /No one found matching "Zzyzx"/.test(text(tabContent)));
    let typed = null; box.attrs.onInput({ target: { value: "Bra" } }); typed = win._pubQuery;
    t("typing records the name for the next reload", typed === "Bra");
  }
}

// ════════════════════════════════════════════════════════════════════════════
// v183 — the Year Overview prints, or saves as a PDF, as a clean copy of the whole grid.
// Browser Print only caught the rows on screen (the grid's scroll box is sized to the window)
// and cut off the right-hand columns. Theme text below is invented.
function v183Tests() {
  S("v183 — Year Overview print / Save as PDF");
  const DOC = grab("const OV_PRINT_VARS={", "\n}", "overviewPrintDoc");
  const PO = grab("function printOverview(){", "\r\n}", "printOverview");
  const docFn = new Function(DOC + "\nreturn overviewPrintDoc;")();
  const TABLE = '<table class="ovv" style="min-width:1200px"><tbody><tr><td style="background:#f3cfe0;color:var(--text)">Invented theme</td></tr></tbody></table>';
  const d = docFn(TABLE, "LEX Year Overview <2026-27> & co", "17/11/2026, 11:30:00");
  t("the copy is A3 landscape", /@page\{size:A3 landscape;/.test(d));
  t("theme fills are kept when printed (print-color-adjust)", d.includes("-webkit-print-color-adjust:exact;print-color-adjust:exact;"));
  t("the grid is placed in the page unchanged", d.includes(TABLE));
  t("…and drops its on-screen 1200px minimum and sticky header", d.includes("min-width:0!important") && d.includes("th{position:static!important;}"));
  t("the colours the cells refer to are defined, in the light theme", d.includes(":root{--surface2:#f8f7f4;") && d.includes("--text:#1a1916;") && d.includes("--border:#e0deda;") &&d.includes("--purple:#7c3aed;") && d.includes("--accent:" + /:root\{[\s\S]*?--accent:(#[0-9a-f]{6});/.exec(src)[1] + ";"));   // v203: the same accent as the app
  t("the title is escaped, in the tab title and the heading", d.includes("<title>LEX Year Overview &lt;2026-27&gt; &amp; co</title>") && d.includes("<h2>LEX Year Overview &lt;2026-27&gt; &amp; co</h2>") && !d.includes("<2026-27>"));
  t("the print dialog opens by itself", d.includes("window.onload=()=>{window.print();}") && (d.match(/<\/script>/g) || []).length === 1 && d.endsWith("</body></html>"));

  // The real printOverview, with the browser around it stood in for.
  const run = (o) => {
    const log = { renders: [], toasts: [], opens: [], written: "", closed: false };
    const tbl = { outerHTML: TABLE };
    const document = { createElement: () => ({ querySelector: q => (q === "table" && o.table !== false ? tbl : null) }) };
    const win = { document: { write: s => { log.written += s; }, close: () => { log.closed = true; } } };
    const window = { open: (...a) => { log.opens.push(a); return o.blocked ? null : win; } };
    const ret = new Function("document", "window", "renderOverview", "toast", "overviewPrintDoc", "SYSTEM_YEAR_LABEL", PO + "\nreturn printOverview;")(
      document, window, (el, opts) => log.renders.push(opts), (m, k) => log.toasts.push(k + ":" + m), docFn, "2026-27")();
    log.ret = ret; return log;
  };
  {
    const r = run({});
    t("it draws the read-only grid, not the admin's editable one", r.renders.length === 1 && r.renders[0] && r.renders[0].editable === false);
    t("…opens one new window and writes the whole copy into it", r.ret === true && r.opens.length === 1 && r.opens[0][1] === "_blank" && r.written.includes(TABLE) && r.closed);
    t("…titled with the school year", r.written.includes("<title>LEX Year Overview — Clayesmore 2026-27</title>"));
  }
  {
    const r = run({ blocked: true });
    t("a blocked pop-up says so rather than failing silently", r.ret === false && r.toasts.length === 1 && /blocked/.test(r.toasts[0]) && r.toasts[0].startsWith("err:"));
  }
  {
    const r = run({ table: false });
    t("with no dates there is nothing to print, and no empty window", r.ret === false && r.opens.length === 0 && r.toasts.length === 1);
  }
  // The button sits in the card header, outside the admin-only toolbar, so the Staff Portal has it too.
  const RO = grab("function renderOverview(el,opts){", "\r\n}", "renderOverview");
  const btnAt = RO.indexOf("onClick:()=>printOverview()}");
  t("the Overview has the Print / Save as PDF button", btnAt > 0 && RO.includes('"🖨 Print / Save as PDF"'));
  t("…in the header, before the admin-only toolbar, so read-only views get it", btnAt > 0 && btnAt < RO.indexOf("if(editable){\r\n    const tb="));
}

// ════════════════════════════════════════════════════════════════════════════
// v184: the activities import and the staff calendar. Invented data only.
function v184Tests() {
  S("v184 — staff calendar: dates to come only; Type and P1/P4 leads in the import");
  const SYNC = [grab("function syncRosterToCalendar(onlyDis){", "\r\n}", "syncRosterToCalendar"),
    grab("function _diHasHappened(di,todayYmd){", "\r\n}", "_diHasHappened"),
    grab("function saSet(key,actName,role){", "\r\n}", "saSet"),
    grab("function isSplitAct(a){", "}", "isSplitAct"),
    grab("function parseDateDmy(", "\r\n}", "parseDateDmy")].join("\n");
  const world = (acts, sa) => new Function("acts", "sa", `const dates=[{full:"07/11/2026"},{full:"09/01/2027"},{full:"16/01/2027"},{full:"21/11/2026"}];
    function _todayYmd(){return 20261121;} function saveAll(){} function findActByName_exact(){return null;}
    ${SYNC}\nsyncRosterToCalendar();return sa;`)(acts, sa);
  const r = world([
    { n: "Clay", di: [0, 1, 3], sessA: "Clay", sessB: "Clay", lead: "TCH", staff: ["SUP"] },
    { n: "Study then Launch", di: [1], sessA: "Study", sessB: "Launch", sessALead: "AAA", sessBLead: "BBB", staff: [] },
    { n: "Hockey", di: [2], sessA: "Hockey", sessB: "Hockey", lead: "", staff: ["OTH"] }], { "2|OTH": { act: "Forensics", role: "lead" } });
  t("a date that has happened is never written (7 Nov stays empty)", !Object.keys(r).some(k => k.startsWith("0|")), JSON.stringify(r));
  t("a date to come gets the lead and support", r["1|TCH"] && r["1|TCH"].act === "Clay" && r["1|TCH"].role === "lead" && r["1|SUP"] && r["1|SUP"].role === "support");
  t("today still counts as to come (as for registers)", !!r["3|TCH"]);
  t("a split's P1 and P4 leads go on their own sessions", r["1|AAA|A"] && r["1|AAA|A"].act === "Study" && r["1|BBB|B"] && r["1|BBB|B"].act === "Launch");
  t("an existing entry is never overwritten", r["2|OTH"].act === "Forensics");
  const scoped = new Function("acts", "sa", `const dates=[{full:"28/11/2026"},{full:"09/01/2027"}];
    function _todayYmd(){return 20261121;} function saveAll(){} function findActByName_exact(){return null;}
    ${SYNC}\nsyncRosterToCalendar(new Set([1]));return sa;`)([{ n: "Wellbeing", di: [0, 1], sessA: "Wellbeing", sessB: "Wellbeing", lead: "", staff: ["HPX"] }], {});
  t("an import fills only the dates its file covers (a Spring file leaves 28 Nov alone)", !scoped["0|HPX"] && scoped["1|HPX"] && scoped["1|HPX"].act === "Wellbeing", JSON.stringify(scoped));
  t("…the import passes its dates", has("syncRosterToCalendar(hasDateCols?new Set(dateCols.map(dc=>dc.di)):undefined); // v184"));

  const X = new Function(grab("function _actImportExtras(data,get,has,badTypes){", "\r\n}", "_actImportExtras") + "\nreturn _actImportExtras;")();
  const row = (cols, data) => { const bad = []; const d = Object.assign({ n: "Invented", lead: "", sessA: "", sessB: "" }, data);
    X(d, c => cols[c] || "", c => c in cols, bad); return { d, bad }; };
  let q = row({ type: " Compulsory " }, { lead: "TCH" });
  t("Type sets the activity type (any case, spaces trimmed)", q.d.type === "compulsory");
  t("a whole-day activity's P1 and P4 leads follow a new Lead (screens show those)", q.d.sessALead === "TCH" && q.d.sessBLead === "TCH" && q.d.sessA === "Invented" && q.d.sessB === "Invented");
  q = row({ type: "mandatory" }, {});
  t("an unknown Type is reported and leaves the type alone", q.d.type === undefined && q.bad.length === 1 && /mandatory/.test(q.bad[0]));
  q = row({}, { lead: "" });
  t("no Type column: type untouched; no Lead: P1/P4 leads untouched", !("type" in q.d) && !("sessALead" in q.d) && !("sessBLead" in q.d));
  q = row({ sessalead: "AAA", sessblead: "BBB" }, { sessA: "Study", sessB: "Launch", lead: "ZZZ" });
  t("SessALead and SessBLead set a split's leads", q.d.sessALead === "AAA" && q.d.sessBLead === "BBB");
  q = row({ sessalead: "", sessblead: "" }, { sessA: "Study", sessB: "Launch", lead: "ZZZ" });
  t("a split's leads are not copied from Lead", !("sessALead" in q.d) && !("sessBLead" in q.d));
  t("the import reads the new columns and calls this", has('"sessavenue","sessbvenue","type","sessalead","sessblead"') && has("_actImportExtras(data,get,col=>colIdx(col)>=0,_badTypes); // v184"));
  t("…and reports a bad Type", has('if(_badTypes.length)alert("Type must be optional, compulsory or designation.'));
  t("the export writes Type, SessALead and SessBLead, so a round trip keeps them",
    has('"SessA","SessB","SessAVenue","SessBVenue","Type","SessALead","SessBLead",') && has('a.type||"optional",a.sessALead||"",a.sessBLead||"",'));
}

// ════════════════════════════════════════════════════════════════════════════
// v185: the Activities calendar's staff cells, and Staff needed. Invented data only.
function v185Tests() {
  S("v185 — Activities calendar: staff count, staff needed, every code; readable at any text size");
  const M = [grab("function actStaffCellModel(a,di,keys){", "\r\n}", "actStaffCellModel"), grab("function _actStaffCountText(sm){", "\r\n}", "_actStaffCountText"),
    grab("function isSplitAct(a){", "}", "isSplitAct"), grab("function saKeysForDate(di){", "\r\n}", "saKeysForDate"),
    grab("function saGet(key){", "}", "saGet"), grab("function saCode(key){", "}", "saCode")].join("\n");
  const W = sa => new Function("sa", `function saRole(k){const v=sa[k];return v&&v.role||"support";}\n${M}\nreturn {actStaffCellModel,_actStaffCountText};`)(sa);
  const sa = { "4|TCH": { act: "Hike", role: "lead" }, "4|AAA": { act: "Hike", role: "support" }, "4|BBB": { act: "Hike", role: "support" },
    "4|CCC|A": { act: "Hike", role: "support" }, "4|DDD": { act: "Other", role: "lead" },
    "4|LDA|A": { act: "Dance", role: "support" }, "4|SUP|A": { act: "Dance", role: "support" }, "4|LDB|B": { act: "Pilates", role: "lead" },
    "5|TCH": { act: "Hike", role: "lead" } };
  const X = W(sa);
  const hike = { n: "Hike", sess: "A+B", sessA: "Hike", sessB: "Hike", lead: "TCH", staffReq: 4 };
  let m = X.actStaffCellModel(hike, 4);
  t("every member of staff is counted, not just five (4 on, one P1 only)", m.total === 4 && m.sessions[0].n === 4 && m.sessions[1].n === 3, JSON.stringify(m.sessions));
  t("the lead comes first", m.staff[0].code === "TCH" && m.staff[0].lead && !m.staff[1].lead);
  t("someone on one session only is marked with it", m.staff.find(p => p.code === "CCC").sess.join() === "A");
  t("a whole-day activity is short if either session is (P4 has 3 of 4)", m.short === true);
  t("…and the count says which session", X._actStaffCountText(m) === "P1 4/4 · P4 3/4", X._actStaffCountText(m));
  t("covered when each session has enough", X.actStaffCellModel(Object.assign({}, hike, { staffReq: 3 }), 4).short === false);
  t("no number needed set: never short, plain count", X.actStaffCellModel(Object.assign({}, hike, { staffReq: 0 }), 5).short === false
    && X._actStaffCountText(X.actStaffCellModel(Object.assign({}, hike, { staffReq: 0 }), 5)) === "1 staff");
  t("staff on another activity are not counted", !m.staff.some(p => p.code === "DDD"));
  const dance = { n: "Dance then Pilates", sess: "A+B", sessA: "Dance", sessB: "Pilates", sessALead: "LDA", sessBLead: "LDB", staffReq: 2 };
  m = X.actStaffCellModel(dance, 4);
  t("a split counts P1 and P4 separately", m.sessions[0].n === 2 && m.sessions[1].n === 1 && X._actStaffCountText(m) === "P1 2/2 · P4 1/2", X._actStaffCountText(m));
  t("…its P1 and P4 leads are leads (even where the entry itself says support)", m.staff.filter(p => p.lead).map(p => p.code).sort().join() === "LDA,LDB");
  t("…and it is short (P4 has 1 of 2)", m.short === true);
  m = X.actStaffCellModel({ n: "Hike", sess: "A", sessA: "Hike", sessB: "Hike", staffReq: 1 }, 4);
  t("a P1-only activity is judged on P1 alone", m.runs.join() === "A" && m.short === false);
  const XI = new Function(grab("function _actImportExtras(data,get,has,badTypes){", "\r\n}", "_actImportExtras") + "\nreturn _actImportExtras;")();
  const imp = cols => { const d = { n: "Invented", lead: "", sessA: "", sessB: "" }; XI(d, c => cols[c] || "", c => c in cols, []); return d; };
  t("the import's Staff Needed sets it", imp({ "staff needed": " 3 " }).staffReq === 3);
  t("…a blank or non-number leaves it alone", !("staffReq" in imp({ "staff needed": "" })) && !("staffReq" in imp({ "staff needed": "two" })) && !("staffReq" in imp({})));
  t("the export writes Staff Needed", has('"Type","SessALead","SessBLead","Staff Needed",..._dis.map(di=>dates[di].label)];') && has('a.staffReq?String(a.staffReq):""'));
  t("Settings → Activities has a Staff needed column and field", has('"Cap","Staff needed","Lead & Staff"') && has('mk("staffReq","48px","number")') && has('["Staff needed (per session)","staffReq","number"]') && has("staffReq:parseInt(inputs.staffReq.value,10)||0"));
  const cell = grab("function _actStaffCell(sm){", "\r\n}", "_actStaffCell");
  t("the calendar cell uses the model, and shows every code (no five-code cut-off)", has("const sm=actStaffCellModel(a,di,_saKeys[di]||[]); // v185") && !has("staffOnDate.slice(0,5)") && /sm\.staff\.forEach/.test(cell));
  t("its text is sized in em, so Settings → Text Size reaches it", has(".actcal-staff{font-size:0.92em;") && !/fontSize:"\d+px"/.test(cell));
  t("each date header counts the activities short that day, and shows it", has("_shortByDi[di]=_shownActs.filter(a=>(a.di||[]).includes(di)&&actStaffCellModel(a,di,_saKeys[di]||[]).short).length;")   /* v192: of the activities shown */ && has('if(_shortByDi[di])thContent.push(h("div",'));
}

// ════════════════════════════════════════════════════════════════════════════
// v186 — the pupil timetable shows the cloud's data, not a weeks-old copy on the device.
// 27 Nov: a Y9 pupil's phone showed Autumn 2 as it was on 30 Sept (7, 14, 28 Nov blank,
// 5 Dec Wellbeing) after a hard refresh. The page painted from the phone's saved copy, the
// pupil typed their name while the cloud load ran, and loadFromSupabase's "user is editing"
// exit kept the old copy — while the header said "Updated" with the current time.
async function v186Tests() {
  S("v186 — the pupil timetable waits for, and takes, the cloud's data");
  // The real exits from loadFromSupabase, run with each kind of page.
  const i = src.indexOf("  const _onPortal=isStaffView()||isPublicTimetable();");
  const j = src.indexOf("user is editing (focus on input)", i);
  const k = src.indexOf("\r\n  }", j);
  t("the exits are found in loadFromSupabase", i > 0 && j > i && k > j && src.lastIndexOf("async function loadFromSupabase(){", i) > src.lastIndexOf("\r\n}\r\n", i));
  const EXITS = src.slice(i, k + 5);
  const run = (page, pending, editing) => {
    const log = [];
    const r = new Function("isStaffView", "isPublicTimetable", "_hasPendingSupaWrite", "_editInProgress", "saveSupa", "console",
      "let syncStatus='connecting',lastSyncTime=null;\n" + EXITS + "\nreturn 'applied';")(
      () => page === "staff", () => page === "pupil", pending, editing, () => log.push("saveSupa"), { warn: () => {} });
    return r === undefined ? "kept" + (log.length ? "+" + log.join() : "") : r;
  };
  t("Admin, name box focused (editing): keeps what the tab holds, as before", run("admin", false, true) === "kept");
  t("Admin, unsaved edits: keeps them and pushes, as before", run("admin", true, false) === "kept+saveSupa");
  t("Admin, nothing in progress: applies the cloud", run("admin", false, false) === "applied");
  t("pupil timetable, name box focused: applies the cloud (the 27 Nov phone)", run("pupil", false, true) === "applied");
  t("pupil timetable, pending flag set: applies the cloud (a portal can never clear it)", run("pupil", true, true) === "applied");
  t("staff portal, a register box focused: applies the cloud", run("staff", false, true) === "applied");
  t("staff portal, pending flag set: applies the cloud", run("staff", true, false) === "applied");
  t("the portal register marks are still kept by the per-row merge", has("_touchedAttKeys.forEach(k=>{if(attendance[k]!==undefined)merged[k]=attendance[k];});"));

  // The real gate and the real tabs it guards.
  const GATE = grab("  function _pubDataGate(into,retry){", "\r\n  }", "_pubDataGate");
  const MT = grab("  function buildMyTab(){", "\r\n  }", "buildMyTab");
  const BT = grab("  function buildBrowseTab(){", "\r\n    tabContent.appendChild(h(\"p\"", "buildBrowseTab start") + ",\"x\"));return 'drawn';}";
  const mk = (tag, attrs, ...ch) => ({ tag, attrs: attrs || {}, children: ch.flat().filter(c => c != null), appendChild(c) { this.children.push(c); return c; }, set innerHTML(v) { this.children = []; } });
  const text = n => n == null ? "" : typeof n === "string" ? n : (n.children || []).map(text).join(" ");
  const find = (n, pred) => !n || typeof n !== "object" ? null : pred(n) ? n : (n.children || []).reduce((r, c) => r || find(c, pred), null);
  const page = (state) => {
    const tabContent = mk("div"), timers = [], win = { _pubTab: "mine" };
    const api = new Function("window", "h", "tabContent", "pupils", "allocRes", "formData", "normEmail", "setTimeout", "requestAnimationFrame", "_staffDataState",
      GATE + "\n" + MT + "\n" + BT + "\nreturn {mine:buildMyTab,browse:buildBrowseTab};")(
      win, mk, tabContent, [{ surname: "Testperson", forename: "A", email: "a@x.test", yg: "Year 9" }], [{ email: "a@x.test" }], [], ne,
      (fn, ms) => timers.push(ms), () => {}, state);
    return { tabContent, timers, win, api };
  };
  {
    const P = page("loading"); P.api.mine();
    t("while this visit's cloud load runs, My Timetable says it is fetching", /Fetching the latest timetable/.test(text(P.tabContent)));
    t("…and shows no name box, so nothing from the device's old copy can be looked up", !find(P.tabContent, n => n.attrs && n.attrs.id === "pub-my-search"));
    t("…and checks again in 3 seconds", P.timers.join() === "3000");
    const B = page("loading"); B.win._pubTab = "browse";
    t("Browse Year / House waits too", B.api.browse() === undefined && /Fetching the latest timetable/.test(text(B.tabContent)));
  }
  {
    const P = page("fresh"); P.api.mine();
    t("once the cloud has loaded, the name box is there", !!find(P.tabContent, n => n.attrs && n.attrs.id === "pub-my-search"));
    t("…with no fetching or warning message", !/Fetching|Couldn't reach/.test(text(P.tabContent)));
    t("Browse draws once loaded", page("fresh").api.browse() === "drawn");
  }
  {
    const P = page("stale"); P.api.mine();
    t("cloud unreachable: the saved copy is shown…", !!find(P.tabContent, n => n.attrs && n.attrs.id === "pub-my-search"));
    t("…under a warning that it may be out of date", /Couldn't reach LEX\. This is the copy saved on this device and may be out of date/.test(text(P.tabContent)));
  }
  t("both tabs go through the gate", has('if(_pubDataGate(tabContent,"mine"))return; // v186') && has('if(_pubDataGate(tabContent,"browse"))return; // v186'));

  // The portal's state after a load: "fresh" only when the cloud was reached.
  const SR = "const window={scrollY:0,scrollTo(){}};\n" + grab("function _staffRedraw(){", "\r\n", "_staffRedraw") + "\n" + grab("async function _staffDataRefresh(){", "\r\n}", "_staffDataRefresh");   // v198: redraws through _staffRedraw
  const runSR = async (status) => {
    const log = [];
    await new Function("location", "supaConnected", "supaClient", "document", "loadFromSupabase", "setStaffDataState", "isPublicTimetable", "isStaffView",
      "renderPublicTimetable", "_pubRedraw", "renderStaffView", "updateStaffFreshness", "console", "syncStatus", SR + "\nreturn _staffDataRefresh;")(
      { hash: "" }, true, {}, { hidden: false }, async () => log.push("load"), s => log.push(s), () => true, () => false,
      () => {}, () => log.push("redraw"), () => {}, () => {}, { error: () => {} }, status)();
    return log.join();
  };
  t("five-minute reload that reached the cloud: fresh, then redrawn", await runSR("online") === "load,fresh,redraw");
  t("…one that could not: stale (was marked fresh), then redrawn", await runSR("error") === "load,stale,redraw");
  t("start-up sets the state before the timetable redraws from it",
    has('        setStaffDataState(syncStatus==="error"?"stale":"fresh");\r\n        if(isPublicTimetable())_pubRedraw();'));
}

// ════════════════════════════════════════════════════════════════════════════
// v187: speed. Settings → Activities and the Activities calendar froze a school laptop for ~4.5 s.
function v187Tests() {
  S("v187 — Settings → Activities and the Activities calendar: fast enough to use");
  const L = new Function(grab("function _lazySelect(sel,fill){", "\r\n}", "_lazySelect") + "\nreturn _lazySelect;")();
  const sel = { value: "X", on: {}, addEventListener(t, f) { this.on[t] = f; } };
  let fills = 0; L(sel, () => { fills++; sel.value = ""; });
  t("a long list is not filled until the dropdown is touched", fills === 0);
  ["mousedown", "focus", "keydown", "touchstart"].forEach(ev => { const s2 = { value: "", on: {}, addEventListener(t, f) { this.on[t] = f; } }; let n = 0; L(s2, () => n++);
    if (s2.on[ev]) s2.on[ev](); t("…filled when opened by " + ev, n === 1); });
  ["mousedown", "focus", "keydown", "touchstart"].forEach(ev => sel.on[ev] && sel.on[ev]());
  t("…then filled exactly once, whichever way it is opened", fills === 1);
  t("…and the current choice is kept", sel.value === "X");
  t("the lead, add-staff and venue lists are filled on opening",
    has("return _lazySelect(sel,()=>{if(ph)sel.removeChild(ph);") && has("_lazySelect(addStaffSel,()=>staff.forEach(s=>{ // v187")
    && has("_lazySelect(addSel,()=>avail.forEach(n=>addSel.appendChild(h(\"option\",{value:n},n)))); // v187"));
  const dateClick = grab('        onClick:e=>{if(a.di.includes(di))a.di=a.di.filter(x=>x!==di);', '"none";}', "date click");
  t("a date click repaints its own button, not the whole table", !/rebuildAdminPreserveScroll/.test(dateClick) && /saveAll\(\)/.test(dateClick) && /e\.currentTarget/.test(dateClick));
  t("…and keeps dates in date order (8 before 10)", /a\.di\.sort\(\(x,y\)=>x-y\)/.test(dateClick));
  t("the Activities calendar indexes per-date entries once per draw", has('const perDateCount=_pdCount[di+"\\u0001"+a.n]||0; // v187') && !has('Object.entries(allocDateOverrides).filter(([k,v])=>k.startsWith(di+"|")&&v===a.n)'));
  // The staff model gives the same answer from the indexed keys as from its own lookup.
  const M = [grab("function actStaffCellModel(a,di,keys){", "\r\n}", "actStaffCellModel"), grab("function isSplitAct(a){", "}", "isSplitAct"),
    grab("function saKeysForDate(di){", "\r\n}", "saKeysForDate"), grab("function saGet(key){", "}", "saGet"), grab("function saCode(key){", "}", "saCode")].join("\n");
  const sa = { "4|TCH": { act: "Hike", role: "lead" }, "4|AAA|A": { act: "Hike" }, "14|BBB": { act: "Hike" }, "40|CCC": { act: "Hike" } };
  const X = new Function("sa", `function saRole(k){const v=sa[k];return v&&v.role||"support";}\n${M}\nreturn actStaffCellModel;`)(sa);
  const hike = { n: "Hike", sess: "A+B", sessA: "Hike", sessB: "Hike", lead: "TCH" };
  const own = X(hike, 4), idx = {}; Object.keys(sa).forEach(k => { const d = k.slice(0, k.indexOf("|")); (idx[d] = idx[d] || []).push(k); });
  t("…and its staff from keys indexed by date (4 is not 14 or 40)", JSON.stringify(X(hike, 4, idx[4] || [])) === JSON.stringify(own) && own.total === 2, JSON.stringify(own.staff));
  const actsSrc = grab("function renderAdminActs(", "\r\nfunction ", "renderAdminActs");
  const leadLine = (actsSrc.match(/const ls=_staffCodeSelect\(a\.lead,[^\n]*/) || [""])[0];
  t("picking a lead saves and fills the calendar without rebuilding the table", /syncRosterToCalendar\(\)/.test(leadLine) && !/rebuildAdminPreserveScroll/.test(leadLine), leadLine);
  t("adding or removing a staff tag is done in place", has("rosterTags.appendChild(_mkTag(val)); // v187: in place") && has("saveAll();ev.currentTarget.parentElement.remove();")
    && !has("onClick:()=>{a.staff.splice(si,1);saveAll();rebuildAdminPreserveScroll();}"));
  t("…and someone removed goes back into an already-opened \"+ add\" list", has("if(s&&addStaffSel.options.length>1&&![...addStaffSel.options].some(o=>o.value===sc))addStaffSel.appendChild("));
  t("…and it uses the keys it is given", X(hike, 4, ["4|TCH"]).total === 1);
  t("…using the index in the header and the cells", (src.match(/actStaffCellModel\(a,di,_saKeys\[di\]\|\|\[\]\)/g) || []).length === 2);
}

// ════════════════════════════════════════════════════════════════════════════
// v188: Allocate → Results by Date, bulk per-date writes, sorted dates. Invented data only.
async function v188Tests() {
  S("v188 — Results by Date and bulk per-date overrides: fast, and in few requests");
  // sortedDateIndices remembers its order until the dates change, and hands out copies.
  const SD = new Function("D", "var dates=D;\n" + grab("function parseDateDmy(", "\r\n}", "parseDateDmy") + "\n" +
    grab("function sortedDateIndices(){", "\r\n}", "sortedDateIndices") + "\nreturn {sortedDateIndices};");
  const dts = [{ full: "10/10/2026" }, { full: "12/09/2026" }, { full: "03/10/2026" }];
  const W = SD(dts);
  t("dates come back in date order", JSON.stringify(W.sortedDateIndices()) === "[1,2,0]");
  const first = W.sortedDateIndices(); first.reverse();
  t("…as a copy: a caller reversing it does not disturb the next call", JSON.stringify(W.sortedDateIndices()) === "[1,2,0]");
  dts.push({ full: "05/09/2026" });
  t("…and the order is worked out again when a date is added", JSON.stringify(W.sortedDateIndices()) === "[3,1,2,0]");
  dts[3].full = "05/12/2026";
  t("…or when a date changes", JSON.stringify(W.sortedDateIndices()) === "[1,2,0,3]");

  // Batched per-date writes.
  const WM = (fail) => {
    const calls = [];
    const fetch = async (url, o) => { calls.push({ url, method: o.method, body: o.body ? JSON.parse(o.body) : null });
      const bad = fail && fail(calls.length, url, o); return { ok: !bad, status: bad ? 500 : 201, text: async () => "" }; };
    const env = { pend: { "2|ada@x.com": 1, "9|zed@x.com": 1 }, saved: 0 };
    const f = new Function("fetch", "env", `const supaClient={url:"https://db.test",key:"k"},PFX="lex12";
      const _pendingOvrDel=env.pend;function _savePendingOvrDel(){env.saved++;} function _markSupaWrite(){} const console={error(){}};
      function normEmail(e){return String(e||"").trim().toLowerCase();}
      ${grab("async function dateOvrWriteMany(rows){", "\r\n}", "dateOvrWriteMany")}
      return dateOvrWriteMany;`)(fetch, env);
    return { f, calls, env };
  };
  let M = WM();
  const rows = []; for (let i = 0; i < 1430; i++) rows.push({ di: i % 22, email: "p" + i + "@x.com", activity: "Out of school" });
  let ok = await M.f(rows);
  t("a year group across every date (1,430 rows) goes in 3 requests, not 1,430", M.calls.length === 3 && M.calls.every(c => c.method === "POST"), M.calls.length);
  t("…500, 500 and 430 rows, each a full override row", M.calls.map(c => c.body.length).join() === "500,500,430" && M.calls[0].body[0].pfx === "lex12" && M.calls[0].body[0].activity === "Out of school");
  t("…and every row reports success", ok.length === 1430 && ok.every(Boolean));
  M = WM();
  ok = await M.f([{ di: 2, email: "ada@x.com", activity: "Golf" }, { di: 3, email: "bo@x.com", activity: "" }, { di: 3, email: "cy@x.com", activity: "" }, { di: 4, email: "dee@x.com", activity: "" }]);
  const dels = M.calls.filter(c => c.method === "DELETE");
  t("clears go one request per date, naming each address", dels.length === 2 && /di=eq\.3/.test(dels[0].url) && decodeURIComponent(dels[0].url).includes('email=in.("bo@x.com","cy@x.com")'), dels.map(c => decodeURIComponent(c.url)).join(" | "));
  t("…only this school's rows (pfx)", dels.every(c => /pfx=eq\.lex12/.test(c.url)));
  t("a write clears that key's queued delete, saved once", !("2|ada@x.com" in M.env.pend) && ("9|zed@x.com" in M.env.pend) && M.env.saved === 1);
  t("results line up with the rows given", ok.join() === "true,true,true,true");
  M = WM((n, url, o) => o.method === "POST" && n === 2);
  ok = await M.f(rows.slice(0, 1200));
  t("a failed request marks only its own rows as failed", ok.slice(0, 500).every(Boolean) && ok.slice(500, 1000).every(x => !x) && ok.slice(1000).every(Boolean));
  t("Bulk Assign, an upload of Saturdays and Clear all use it; none fires one request per row",
    has("dateOvrWriteMany(writes.map(w=>({di:w.di,email:w.email,activity:isClear?\"\":act}))).then(results=>{ // v188: batched")
    && has("dateOvrWriteMany(list.map(w=>({di:w.di,email:w.email,activity:w.act===null?\"\":w.act}))).then(res=>{ // v188: batched")
    && has("dateOvrWriteMany(keys.map(k=>{") && !/Promise\.all\([a-z]+\.map\([^)]*dateOvrUpsert/.test(src));
  // Results by Date: lazy dropdowns, sort once, change in place.
  const bd = grab("function renderResultsByDate(el){", "\r\nfunction ", "renderResultsByDate");
  t("Results by Date fills each dropdown only when opened", /_lazySelect\(sel,\(\)=>\{\r\n      \/\/ Unassigned at top/.test(bd));
  t("…sorts the activities once per draw, not per cell", bd.includes("const _bdActsSorted=[...acts].sort(") && bd.includes("const dateActsSorted=_bdActsSorted;") && !/const dateActsSorted=\[\.\.\.acts\]\.sort/.test(bd));
  const onCh = bd.slice(bd.indexOf("onChange:async e=>{"), bd.indexOf("// Default option"));
  t("…a change redraws its own cell and the counts, not the page", /td\.replaceWith\(_bdCell\(di\)\)/.test(onCh) && /countPerActBD\[k\]=\(countPerActBD\[k\]\|\|0\)\+1/.test(onCh) && !/renderAlloc\(m\)/.test(onCh));
  t("…before waiting for the network", onCh.indexOf("td.replaceWith(_bdCell(di))") < onCh.indexOf("await dateOvrUpsert"));
  t("…and a column's filter list is worked out when it is opened", bd.includes('values:[...new Set(rows.map(r=>cachedAlloc(r.ne,di)||"—"))].sort(),counts:dateCounts, // v188'));
}

function v189Tests() {
  S("v189 — Allocating Spring: a term to allocate, other terms' results kept");
  // Synthetic world. Every address below is invented (public repository).
  const D = [{ full: "05/09/2026", half: "A1" }, { full: "07/11/2026", half: "A2" },
             { full: "09/01/2027", half: "Sp1" }, { full: "16/01/2027", half: "Sp1" },
             { full: "27/02/2027", half: "Sp2" }, { full: "24/04/2027", half: "S1" }, { full: "01/05/2027", half: "LEX Week" }];
  const TERM_SRC = [grab("function parseDateDmy(", "\r\n}", "parseDateDmy"), grab("function sortedDateIndices(){", "\r\n}", "sortedDateIndices"),
    grab("function _termOfHalf(half){", "\r\n", "_termOfHalf"), grab("function _termsPresent(){", "\r\n}", "_termsPresent"),
    grab("function allocTerm(){", "\r\n}", "allocTerm"), grab("function _formHalves(){", "\r\n}", "_formHalves"),
    grab("function _formSlot(half){", "\r\n", "_formSlot")].join("\n");
  const TH = (ao, dts) => new Function("dates", "allocOverrides", TERM_SRC + "\nreturn {allocTerm,_formHalves,_formSlot};")(dts || D, ao);
  const J = x => JSON.stringify(x);

  t("no term chosen: the year's first two half-terms, as before v189", J(TH({})._formHalves()) === '["A1","A2"]' && TH({}).allocTerm() === null);
  t("Spring chosen: Spring 1 and Spring 2", J(TH({ _term: "Spring" })._formHalves()) === '["Sp1","Sp2"]');
  t("…and Spring 1's choices fill the first form slot, Spring 2's the second", TH({ _term: "Spring" })._formSlot("Sp1") === "s1" && TH({ _term: "Spring" })._formSlot("Sp2") === "s2");
  t("Summer with only one half-term dated: just that one", J(TH({ _term: "Summer" })._formHalves()) === '["S1"]');
  t("a term with no dates, LEX Week or a non-string counts as not chosen",
    [{ _term: "Winter" }, { _term: "LEX Week" }, { _term: { x: 1 } }].every(ao => TH(ao).allocTerm() === null && J(TH(ao)._formHalves()) === '["A1","A2"]'));
  t("a term whose dates have all been removed falls back too", TH({ _term: "Spring" }, D.filter(d => !/^Sp/.test(d.half))).allocTerm() === null);

  // The engine, on a Spring run with Autumn results stored.
  const A = (n, cap, di) => ({ n, cap, di });
  const acts = [A("Golf", 1, [0, 2, 3]), A("Chess", 9, [0, 1, 2, 3, 4]), A("Drama", 9, [4])];
  const resp = (email, ts, a, b) => ({ email, timestamp: ts, s1c1: a[0] || "", s1c2: a[1] || "", s1c3: "", c1: a[0] || "", c2: a[1] || "", c3: "",
    s2c1: (b || [])[0] || "", s2c2: "", s2c3: "" });
  const autumn = () => [{ email: "rep@x.com", alloc: "Golf", lvl: 1, st: "1ST", half: "A1" }, { email: "rep@x.com", alloc: "Chess", lvl: 1, st: "1ST", half: "A2" },
    { email: "new@x.com", alloc: "Chess", lvl: 2, st: "2ND", half: "A1" }, { email: "new@x.com", alloc: "Chess", lvl: 1, st: "1ST", half: "A2" }];
  // rep@ answered first and had Golf in Autumn 1 (an engine result, not an override); new@ never has.
  const fd = () => [resp("rep@x.com", "01/12/2026 09:00:00", ["Golf", "Chess"], ["Drama"]), resp("new@x.com", "02/12/2026 09:00:00", ["Golf", "Chess"], ["Drama"])];
  const snaps = [];
  const E = ENG({ acts, dates: D, fd: fd(), ao: { _term: "Spring", a1: {}, a2: {} }, res: autumn(), onSnap: l => { snaps.push(l); } });
  const out = E.run();
  const rowOf = (e, hf) => out.res.find(r => ne(r.email) === e && r.half === hf) || {};
  t("a Spring run keeps every Autumn result exactly as it was", J(out.res.filter(r => r.half === "A1" || r.half === "A2")) === J(autumn()));
  t("…and allocates Spring 1 and Spring 2 for each pupil, nothing else", J(out.res.filter(r => /^Sp/.test(r.half)).map(r => r.half).sort()) === '["Sp1","Sp1","Sp2","Sp2"]'
    && out.res.length === 8);
  t("Spring 2 is allocated from the second form slot", rowOf("rep@x.com", "Sp2").alloc === "Drama" && rowOf("new@x.com", "Sp2").alloc === "Drama");
  t("the repeat rule sees Autumn's results: the pupil who had Golf in Autumn 1 gives the one place to a first-timer",
    rowOf("new@x.com", "Sp1").alloc === "Golf" && rowOf("rep@x.com", "Sp1").alloc === "Chess", rowOf("new@x.com", "Sp1").alloc + "/" + rowOf("rep@x.com", "Sp1").alloc);
  t("…and the log says why", out.log.some(l => /rep@x\.com: Golf REPEAT/.test(l)));
  t("the pre-run backup is still taken first", snaps.length === 1);
  t("the run log's override count ignores the term setting", E.actions.some(a => /using 0 half-term overrides/.test(a)), E.actions.join(" | "));
  {
    const E2 = ENG({ acts, dates: D, fd: fd(), ao: { _term: "Spring", _reason: { a1: { "old@x.com": { to: "Chess", why: "missed" } } }, a1: { "old@x.com": "Chess" } }, res: autumn() });
    E2.run();
    t("…counting only real half-term overrides (1, not the letters of “Spring”)", E2.actions.some(a => /using 1 half-term overrides/.test(a)), E2.actions.join(" | "));
  }
  {
    // A re-run of Spring replaces Spring's results, not Autumn's, and does not pile up rows.
    const E3 = ENG({ acts, dates: D, fd: fd(), ao: { _term: "Spring" }, res: out.res });
    const o3 = E3.run();
    t("re-running Spring replaces Spring's rows and keeps Autumn's", o3.res.length === 8 && J(o3.res.filter(r => /^A/.test(r.half))) === J(autumn()));
  }
  {
    // No term chosen: exactly the old behaviour — Autumn re-run, its old results replaced.
    const E4 = ENG({ acts, dates: D, fd: fd(), ao: {}, res: autumn() });
    const o4 = E4.run();
    t("no term chosen: the run allocates Autumn and replaces Autumn's results", o4.res.length === 4 && o4.res.every(r => /^A/.test(r.half) && "tsScore" in r));   // tsScore: written by this run, not kept
  }

  // Switching term.
  const SW = o => {
    const env = { o, snaps: [], dl: [], saved: 0, logs: [], confirms: [] };
    const f = new Function("env", `let formData=env.o.fd,allocOverrides=env.o.ao,allocLog=["old log"],waitingList={Golf:[1]};const dates=env.o.dates;
      const SYSTEM_YEAR_LABEL="2026-27";const _loadedNonEmpty={formdata:true};const _saveGuardBlocked={formdata:true};
      function _updateSaveGuardBanner(){} function confirm(m){env.confirms.push(m);return env.o.ok!==false;}
      async function snapshotBeforeAction(w){env.snaps.push(w);return env.o.snapOk!==false;}
      class Blob{constructor(p){this.p=p;}} const URL={createObjectURL(b){return b;}};
      function h(tag,attrs){return {attrs,click(){env.dl.push(attrs);},remove(){}};}
      const document={body:{appendChild(){}},querySelector(){return null;}};
      function saveAll(){env.saved++;} function logAction(a,d){env.logs.push(a+" "+d);} function toast(){} function renderAlloc(){}
      ${TERM_SRC}
      ${grab("function _allowEmptySave(k){", "\r\n}", "_allowEmptySave")}
      ${grab("async function switchAllocTerm(term){", "\r\n}", "switchAllocTerm")}
      return {switchAllocTerm,get fd(){return formData;},get ao(){return allocOverrides;},get log(){return allocLog;},get wl(){return waitingList;},
        guard:()=>({ne:_loadedNonEmpty.formdata,bl:!!_saveGuardBlocked.formdata})};`)(env);
    return { f, env };
  };
  return (async () => {
    const two = () => [resp("a@x.com", "", ["Golf"]), resp("b@x.com", "", ["Chess"])];
    let W = SW({ fd: two(), ao: { a1: { "c@x.com": "Chess" } }, dates: D });
    let r = await W.f.switchAllocTerm("Spring");
    t("switching to Spring with responses loaded: done", r === true && W.f.ao._term === "Spring");
    t("…a cloud restore point first", J(W.env.snaps) === '["switching the allocation term to Spring"]');
    const file = W.env.dl[0] || { download: "", href: { p: ["{}"] } };
    const saved = JSON.parse(file.href.p[0]);
    t("…and the Autumn responses downloaded as a file", /^LEX_2026-27_Autumn_form_responses_\d{4}-\d\d-\d\d\.json$/.test(file.download)
      && saved.term === "Autumn" && saved.formData.length === 2 && J(saved.halves) === '["A1","A2"]', file.download);
    t("…then the responses cleared, ready for Spring's", W.f.fd.length === 0);
    t("…the clear is allowed past the empty-save guard (no ‘Force save’ banner)", W.f.guard().ne === false && W.f.guard().bl === false);
    t("…saved, logged, and the old run log and waiting list cleared", W.env.saved === 1 && W.env.logs.some(l => /^ALLOC_TERM .*Spring.*2 Autumn/.test(l))
      && W.f.log.length === 0 && Object.keys(W.f.wl).length === 0);
    t("…Autumn's half-term overrides untouched", J(W.f.ao.a1) === '{"c@x.com":"Chess"}');
    t("…and the warning named both terms and the count", /2 Autumn form responses/.test(W.env.confirms[0]) && /Allocate Spring/.test(W.env.confirms[0]));

    W = SW({ fd: two(), ao: {}, dates: D, ok: false });
    r = await W.f.switchAllocTerm("Spring");
    t("cancelled at the warning: nothing changes", r === false && W.f.fd.length === 2 && !("_term" in W.f.ao) && !W.env.snaps.length && !W.env.dl.length && !W.env.saved);
    W = SW({ fd: two(), ao: {}, dates: D, snapOk: false });
    r = await W.f.switchAllocTerm("Spring");
    t("no restore point (and the person stops): nothing changes, nothing downloaded", r === false && W.f.fd.length === 2 && !("_term" in W.f.ao) && !W.env.dl.length && !W.env.saved);
    W = SW({ fd: [], ao: {}, dates: D });
    r = await W.f.switchAllocTerm("Spring");
    t("no responses loaded: switches without a restore point or a file", r === true && W.f.ao._term === "Spring" && !W.env.snaps.length && !W.env.dl.length && W.env.saved === 1);
    W = SW({ fd: two(), ao: { _term: "Spring" }, dates: D });
    t("choosing the term already set does nothing", (await W.f.switchAllocTerm("Spring")) === false && W.f.fd.length === 2 && !W.env.confirms.length);
    W = SW({ fd: two(), ao: {}, dates: D.filter(d => d.half !== "S1") });
    t("a term with no dates cannot be chosen", (await W.f.switchAllocTerm("Summer")) === false && !("_term" in W.f.ao) && W.f.fd.length === 2);
    W = SW({ fd: two(), ao: { _term: "Spring" }, dates: D });
    r = await W.f.switchAllocTerm("Autumn");
    t("switching back to Autumn saves Spring's responses the same way", r === true && W.f.ao._term === "Autumn" && /_Spring_form_responses_/.test((W.env.dl[0] || {}).download || ""));

    t("the term card is on Paste Responses and Run Allocation", src.split("el.appendChild(_allocTermCard());").length - 1 === 2);
    t("Clear All Responses now reaches the cloud (allowed past the empty-save guard, then saved)", has('formData=[];_lastUpload=null;\r\n    _allowEmptySave("formdata");saveAll();toast("Form data cleared");'));
    t("Clear Results is gone: it dropped every place at one click (v206)", !has('},"Clear Results"));'));
    t("a sync clash on the term setting is named in plain words", has('p==="_term"?"term being allocated"'));

    if (!BK) { skip++; console.log("  SKIP  no backup — real-data Spring run"); return; }
    const real = ENG({ acts: BK.acts, pupils: BK.pupils, dates: BK.dates, fd: JSON.parse(JSON.stringify(BK.formData)),
      ao: Object.assign(JSON.parse(JSON.stringify(BK.allocOverrides || {})), { _term: "Spring" }), ado: BK.allocDateOverrides || {},
      hist: BK.allocHistory || [], res: JSON.parse(JSON.stringify(BK.allocRes || [])) });
    const ro = real.run();
    const autumnRows = (BK.allocRes || []).filter(x => x.half === "A1" || x.half === "A2");
    t("real backup, Spring run: all " + autumnRows.length + " Autumn results kept byte for byte",
      J(ro.res.filter(x => x.half === "A1" || x.half === "A2")) === J(autumnRows));
    t("…and only Spring half-terms were run", ro.res.filter(x => !(x.half === "A1" || x.half === "A2")).every(x => x.half === "Sp1" || x.half === "Sp2")
      && ro.log.some(l => /^ALLOCATING: Sp1/.test(l)) && !ro.log.some(l => /^ALLOCATING: A[12]/.test(l)));
  })();
}

function v190Tests() {
  S("v190 — remembered activity-name fixes for pasted form responses");
  // Invented names and addresses only (public repository).
  const NF = (acts, ao) => new Function("acts", "allocOverrides", [
    grab("function _nameFixes(){", "\r\n", "_nameFixes"), grab("function rememberNameFix(from,to){", "\r\n}", "rememberNameFix"),
    grab("function forgetNameFix(from){", "\r\n", "forgetNameFix"), grab("function applyRememberedNameFixes(rows){", "\r\n}", "applyRememberedNameFixes")
  ].join("\n") + "\nreturn {_nameFixes,rememberNameFix,forgetNameFix,applyRememberedNameFixes,ao:allocOverrides};")(acts, ao);
  const acts = [{ n: "Pilates & Embroidery" }, { n: "Golf" }, { n: "Chess Club" }];
  const row = (a, b, c, d) => ({ email: "a@x.com", s1c1: a || "", s1c2: b || "", s1c3: "", s2c1: c || "", s2c2: "", s2c3: "", c1: a || "", c2: b || "", c3: "", ...(d || {}) });
  let W = NF(acts, {});
  t("nothing remembered: nothing changes", W.applyRememberedNameFixes([row("Pilates and Embroidery")]) === 0);
  W.rememberNameFix("  Pilates AND Embroidery ", "Pilates & Embroidery");
  t("a fix is remembered under its typed text, trimmed and in lower case", JSON.stringify(W.ao._names) === '{"pilates and embroidery":"Pilates & Embroidery"}');
  const rows = [row("pilates and embroidery", "Golf", "PILATES AND EMBROIDERY"), row("Chess", "Pilates and Embroidery more")];
  const n = W.applyRememberedNameFixes(rows);
  t("pasted wording is corrected in any choice, any case", rows[0].s1c1 === "Pilates & Embroidery" && rows[0].s2c1 === "Pilates & Embroidery");
  t("…including the old c1–c3 copy of the first slot", rows[0].c1 === "Pilates & Embroidery");
  t("…counting each choice once (not again for c1–c3)", n === 2, String(n));
  t("only a whole-cell match is corrected; other cells are left alone", rows[1].s1c2 === "Pilates and Embroidery more" && rows[0].s1c2 === "Golf" && rows[1].s1c1 === "Chess");
  W.rememberNameFix("Golf", "Chess Club");
  const r2 = [row("Golf")];
  t("a cell that is already an activity name is never changed", W.applyRememberedNameFixes(r2) === 0 && r2[0].s1c1 === "Golf");
  W = NF([{ n: "Golf" }], { _names: { "pilates and embroidery": "Pilates & Embroidery" } });
  const r3 = [row("Pilates and Embroidery")];
  t("a fix whose activity no longer exists is not applied", W.applyRememberedNameFixes(r3) === 0 && r3[0].s1c1 === "Pilates and Embroidery");
  W.forgetNameFix(" PILATES and embroidery");
  t("Forget removes it", JSON.stringify(W.ao._names) === "{}");
  t("damaged stored fixes are ignored, not thrown on", [{ _names: [] }, { _names: "x" }, { _names: null }].every(ao => { const X = NF(acts, ao); return JSON.stringify(X._nameFixes()) === "{}" && X.applyRememberedNameFixes([row("Golf")]) === 0; }));
  {
    const E = ENG({ acts: [{ n: "Golf", cap: 5, di: [0] }], dates: [{ full: "05/09/2026", half: "A1" }], fd: [row("golf trip")],
      ao: { _names: { "golf trip": "Golf" }, _term: "Autumn" } });
    E.run();
    t("the run log's override count ignores the remembered fixes", E.actions.some(a => /using 0 half-term overrides/.test(a)), E.actions.join(" | "));
  }
  t("an upload applies remembered fixes before it compares anything", /applyRememberedNameFixes\(\[nx\]\);[\s\S]*const diff=/.test(grab("function planResponses(R,opts){", "\r\n}", "planResponses")));
  t("Patch Choices remembers a fix only when it changed something", has("if(count)rememberNameFix(from,to);"));
  t("remembered fixes are listed with a Forget button", has('forgetNameFix(from);saveAll();') && has("Remembered fixes — applied automatically"));
  t("unrecognised names can be clicked into the fix box", has("onClick:()=>{fromInp.value=v;fromInp.focus();}"));
  t("a sync clash on the fixes is named in plain words", has('p==="_names"?"remembered name fixes"'));
}

function v191Tests() {
  S("v191 — sign-in kept for 12 hours without use, across tabs and reloads");
  // The real sign-in gate from the shipped page, run against fake storage and a fake clock.
  // Invented accounts only.
  const GATE = grab("(function(){\r\n  'use strict';\r\n  const CLIENT_ID", "})();\r\n</script>\r\n<!-- ====== END LEX SSO GATE", "sign-in gate").replace(/\r\n<\/script>[\s\S]*$/, "");
  const CID = (/const CLIENT_ID = '([^']+)'/.exec(GATE) || [])[1];
  const H = 3600 * 1000;
  const mkStore = (blocked) => { const m = new Map(); return { get size() { return m.size; },
    getItem: k => { if (blocked) throw new Error("blocked"); return m.has(k) ? m.get(k) : null; },
    setItem: (k, v) => { if (blocked) throw new Error("blocked"); m.set(k, String(v)); },
    removeItem: k => { if (blocked) throw new Error("blocked"); m.delete(k); } }; };
  // One "tab": its own sessionStorage, the browser's shared localStorage, the shared clock.
  const tab = (B, opts) => {
    opts = opts || {};
    const ev = {}, intervals = [];
    const T = { reloads: 0, gate: false, err: "", ev, intervals, ss: opts.ss || mkStore(opts.ssBlocked) };
    const win = { localStorage: B.ls, sessionStorage: T.ss, location: { reload() { T.reloads++; } },
      addEventListener(n, f) { (ev[n] = ev[n] || []).push(f); } };
    const doc = { visibilityState: "visible", open() { T.gate = true; }, write() {}, close() {},
      addEventListener(n, f) { (ev["doc:" + n] = ev["doc:" + n] || []).push(f); },
      getElementById() { return { set textContent(v) { T.err = v; }, style: {} }; } };
    const D = { now: () => B.now };
    new Function("window", "document", "sessionStorage", "setInterval", "Date", "fetch", GATE)(
      win, doc, T.ss, f => intervals.push(f), D, () => Promise.resolve());
    T.win = win; T.user = win.__LEX_USER__ || null;
    T.fire = n => (ev[n] || []).forEach(f => f({}));
    T.tick = () => intervals.forEach(f => f());
    T.storageEvent = () => (ev.storage || []).forEach(f => f({ key: "__lex_auth_v1__" }));
    return T;
  };
  const b64 = o => Buffer.from(JSON.stringify(o)).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const jwt = (B, o) => "x." + b64(Object.assign({ iss: "https://accounts.google.com", aud: CID, hd: "clayesmore.com", email_verified: true,
    email: "a.teacher@clayesmore.com", name: "A Teacher", iat: Math.floor(B.now / 1000), exp: Math.floor(B.now / 1000) + 3600 }, o || {})) + ".sig";
  const browser = (lsBlocked) => ({ ls: mkStore(lsBlocked), now: Date.UTC(2027, 0, 9, 8, 0) });
  const stored = B => JSON.parse(B.ls.getItem("__lex_auth_v1__") || "null");
  const signIn = (B, o) => { const T = tab(B); T.win.__LEX_HANDLE_CREDENTIAL__({ credential: jwt(B, o) }); return T; };

  let B = browser();
  let T = tab(B);
  t("not signed in: the sign-in page, nobody signed in", T.gate && !T.user);
  T = signIn(B);
  t("signing in keeps the sign-in for the browser, stamped with the time of use", stored(B) && stored(B).email === "a.teacher@clayesmore.com" && stored(B).last === B.now && T.reloads === 1);
  t("…and does not depend on Google's one-hour token expiry", !("exp" in stored(B)));
  B.now += 2 * H;
  T = tab(B);
  t("THE REPORT: reloading two hours later (past the token's hour) stays signed in", !T.gate && T.user && T.user.email === "a.teacher@clayesmore.com");
  t("a new tab (its own sessionStorage) is signed in too", (() => { const T2 = tab(B); return !T2.gate && !!T2.user; })());
  B.now += 11 * H;
  T = tab(B);
  t("11 hours unused, then a reload: still signed in, and the clock restarts", !T.gate && stored(B).last === B.now);
  B.now += 11 * H;
  t("…so 22 hours after signing in, with use in between, still signed in", !tab(B).gate);
  B.now += 12 * H + 1000;
  T = tab(B);
  t("12 hours unused: signed out, and the stored sign-in removed", T.gate && !T.user && stored(B) === null);

  // An open page.
  B = browser(); signIn(B); T = tab(B);
  B.now += 30 * 1000; T.fire("pointerdown");
  t("use within a minute is not written again (once a minute at most)", stored(B).last === B.now - 30 * 1000);
  B.now += 31 * 1000; T.fire("keydown");
  t("…and after a minute it is", stored(B).last === B.now);
  B.now += 6 * H; T.fire("doc:visibilitychange");
  t("coming back to the tab counts as use", stored(B).last === B.now);
  B.now += 12 * H + 1000; T.tick();
  t("a page left open and unused for 12 hours signs itself out (the shared-computer case)", T.reloads === 1 && stored(B) === null);
  B = browser(); signIn(B); T = tab(B);
  B.now += 13 * H; T.fire("pointerdown");
  t("…and the first click after 12 hours unused signs out rather than carrying on", T.reloads === 1 && stored(B) === null);

  // Sign out, other tabs, another person.
  B = browser(); signIn(B); T = tab(B); const other = tab(B);
  T.win.lexSignOut();
  t("Sign out removes the sign-in and reloads", stored(B) === null && T.reloads === 1);
  other.storageEvent();
  t("…and the other tabs follow", other.reloads === 1);
  B = browser(); signIn(B); T = tab(B);
  // In another tab: Sign out, then someone else signs in.
  B.ls.setItem("__lex_auth_v1__", JSON.stringify(Object.assign(stored(B), { email: "b.teacher@clayesmore.com", name: "B" })));
  T.storageEvent();
  t("another person signing in on this browser: an open tab reloads rather than acting as the first person", T.reloads === 1);

  // Rejected sessions.
  const reject = (label, sess) => { const B2 = browser(); B2.ls.setItem("__lex_auth_v1__", JSON.stringify(sess(B2))); const T2 = tab(B2); t(label, T2.gate && !T2.user && stored(B2) === null); };
  reject("another Google domain is refused", B2 => ({ email: "x@other.org", hd: "other.org", aud: CID, last: B2.now }));
  reject("another app's sign-in is refused", B2 => ({ email: "x@clayesmore.com", hd: "clayesmore.com", aud: "someone-else", last: B2.now }));
  reject("a time of use in the future (clock put back) is refused", B2 => ({ email: "x@clayesmore.com", hd: "clayesmore.com", aud: CID, last: B2.now + 5 * H }));
  reject("no time of use is refused", B2 => ({ email: "x@clayesmore.com", hd: "clayesmore.com", aud: CID, exp: B2.now / 1000 + 9 * H }));
  {
    const B3 = browser(); const T3 = tab(B3);
    T3.win.__LEX_HANDLE_CREDENTIAL__({ credential: jwt(B3, { hd: "gmail.com" }) });
    t("signing in with another domain is still refused", !!T3.err && stored(B3) === null && T3.reloads === 0);
  }

  // Tabs signed in before v191, and browsers that block storage.
  B = browser();
  let ss = mkStore(); ss.setItem("__lex_auth_v1__", JSON.stringify({ email: "a.teacher@clayesmore.com", name: "A", hd: "clayesmore.com", aud: CID, exp: B.now / 1000 + 600, iat: 1 }));
  T = tab(B, { ss });
  t("a tab signed in before v191 carries on, and its sign-in moves to the shared store", !T.gate && T.user && stored(B) && stored(B).last === B.now && ss.getItem("__lex_auth_v1__") === null);
  B = browser();
  ss = mkStore(); ss.setItem("__lex_auth_v1__", JSON.stringify({ email: "a.teacher@clayesmore.com", hd: "clayesmore.com", aud: CID, exp: B.now / 1000 - 1 }));
  t("…unless its token had already expired", tab(B, { ss }).gate);
  B = browser(true);
  T = signIn(B);
  t("browser blocks localStorage: signed in for this tab (sessionStorage), as before", T.reloads === 1 && JSON.parse(T.ss.getItem("__lex_auth_v1__")).last === B.now);
  t("…and that tab stays signed in on reload", !tab(B, { ss: T.ss }).gate);
  B = browser(true);
  T = tab(B, { ssBlocked: true }); T.win.__LEX_HANDLE_CREDENTIAL__({ credential: jwt(B) });
  t("browser blocks all storage: says so instead of looping back to the sign-in page", T.reloads === 0 && /blocking site storage/.test(T.err));

  t("every screen that shows who is signed in has a Sign out button", (src.match(/_signOutBtn\(\),? +\/\/ v191/g) || []).length === 4);
  t("nothing still says closing the tab signs you out", !has("close the tab to sign out"));
}

function v192Tests() {
  S("v192 — Activities calendar: dates stay in view, P1/P4 staff per line, term and year filters");
  // Invented staff codes and activity names only.
  const Y = new Function(grab("function _actYearSet(a){", "\r\n}", "_actYearSet") + "\n" + grab("function _actCalFilter(list,dis,year,pdCount){", "\r\n}", "_actCalFilter") +
    "\nreturn {_actYearSet,_actCalFilter};")();
  const ys = s => [...Y._actYearSet({ yg: s })].sort((a, b) => a - b).join(",");
  t("years read from every way they are typed", ys("9, 10, 11") === "9,10,11" && ys("9-13") === "9,10,11,12,13" && ys("Y10/Y11") === "10,11" &&
    ys("Y10/ Y11") === "10,11" && ys("Y10 Y12 Y13") === "10,12,13" && ys("9 10 11 12 13 ") === "9,10,11,12,13" && ys("12,13") === "12,13" && ys("10-13") === "10,11,12,13");
  t("no years typed = open to every year", ys("") === "" && ys(undefined) === "");
  const acts = [{ n: "Alpha", yg: "9-13", di: [0, 1] }, { n: "Bravo", yg: "Y10/Y11", di: [2] }, { n: "Charlie", yg: "13", di: [0] },
    { n: "Delta", yg: "", di: [3] }, { n: "Echo", yg: "10", di: [] }];
  const names = r => r.map(a => a.n).join(",");
  t("every year, every date: every activity, undated ones too (as before)", names(Y._actCalFilter(acts, null, null, {})) === "Alpha,Bravo,Charlie,Delta,Echo");
  t("Year 10: only activities open to Year 10, however typed (and those open to all)", names(Y._actCalFilter(acts, null, 10, {})) === "Alpha,Bravo,Delta,Echo");
  t("a term: only activities running on its dates", names(Y._actCalFilter(acts, new Set([2, 3]), null, {})) === "Bravo,Delta");
  t("…or with a per-date entry on one of them", names(Y._actCalFilter(acts, new Set([2, 3]), null, { "3\u0001Echo": 4 })) === "Bravo,Delta,Echo");
  t("term and year together", names(Y._actCalFilter(acts, new Set([0, 1]), 13, {})) === "Alpha,Charlie");

  // The cell: a line per session.
  const C = (countsOnly) => new Function("staff", "h", `let _actCalCountsOnly=${!!countsOnly};` +
    grab("function _actStaffBySession(sm){", "\r\n", "_actStaffBySession") + "\n" + grab("function _actStaffCountText(sm){", "\r\n}", "_actStaffCountText") + "\n" + grab("function _actStaffCell(sm){", "\r\n}", "_actStaffCell") +
    "\nreturn _actStaffCell;")([{ c: "AAA", n: "A Person" }], (tag, attrs, ...ch) => ({ tag, attrs: attrs || {}, ch: ch.flat(Infinity).filter(x => x != null && x !== false),
      appendChild(x) { this.ch.push(x); } }));
  const text = n => typeof n === "string" || typeof n === "number" ? String(n) : (n.ch || []).map(text).join(" ");
  const lines = n => n.ch.filter(x => x.attrs && x.attrs.className === "actcal-sess").map(l => text(l).replace(/\s+/g, " ").trim());
  const sm = { split: true, runs: ["A", "B"], need: 0, total: 5, short: false,
    staff: [{ code: "LDA", lead: true, sess: ["A", "B"] }, { code: "LDB", lead: true, sess: ["A"] }, { code: "BTH", lead: false, sess: ["A", "B"] }, { code: "ONE", lead: false, sess: ["A"] }, { code: "FOU", lead: false, sess: ["B"] }],
    sessions: [{ sess: "A", n: 4, comp: "Careers", staff: [{ code: "LDA", lead: true }, { code: "LDB", lead: true }, { code: "BTH", lead: false }, { code: "ONE", lead: false }] },
               { sess: "B", n: 3, comp: "Study", staff: [{ code: "LDA", lead: true }, { code: "BTH", lead: false }, { code: "FOU", lead: false }] }] };
  let L = lines(C()(sm));
  t("a split shows a P1 line and a P4 line, each with its count and its staff", L.length === 2 && L[0] === "P1 4 LDA LDB BTH ONE" && L[1] === "P4 3 LDA BTH FOU", JSON.stringify(L));
  t("…no more ·P1/·P4 suffixes to decode", !JSON.stringify(L).includes("·"));
  t("…staff on both sessions appear on both lines", L[0].includes("BTH") && L[1].includes("BTH"));
  const leadChip = C()(sm).ch[0].ch.find(x => x.attrs && /lead/.test(x.attrs.className || ""));
  t("…leads first and marked as lead", leadChip && text(leadChip) === "LDA");
  const sm2 = JSON.parse(JSON.stringify(sm)); sm2.need = 4; sm2.short = true;
  const lbl = C()(sm2).ch[1].ch[0];
  t("with staff needed set, each line shows on/needed and turns red when that session is short", text(lbl) === "P4 3/4" && /red/.test(lbl.attrs.style.color));
  const sm3 = JSON.parse(JSON.stringify(sm2)); sm3.sessions[1].staff = []; sm3.sessions[1].n = 0;
  t("a session with nobody says so", lines(C()(sm3))[1] === "P4 0/4 nobody");
  const whole = { split: false, runs: ["A", "B"], need: 0, total: 2, short: false, staff: [{ code: "AAA", lead: true, sess: ["A", "B"] }, { code: "BBB", lead: false, sess: ["A", "B"] }],
    sessions: [{ sess: "A", n: 2, staff: [] }, { sess: "B", n: 2, staff: [] }] };
  t("a whole-day activity with everyone on both sessions keeps the single list", lines(C()(whole)).length === 0);
  t("Count only still shows just the counts", lines(C(true)(sm)).length === 0 && /P1 4 · P4 3/.test(text(C(true)(sm))));

  // The model gives each session its own list.
  t("the model lists each session's staff, lead first, with the session's name", has("se.staff=[...per[se.sess].entries()]") && has("se.comp=compFor[se.sess];"));

  // Sticky header.
  const SH = new Function("document", "window", grab("function _stickCalHead(wrap){", "\r\n}", "_stickCalHead") + "\nreturn _stickCalHead;");
  const mkRow = (hgt, n) => ({ cells: Array.from({ length: n }, () => ({ style: {} })), getBoundingClientRect: () => ({ height: hgt }) });
  const head = (wrapTop, barBottom) => {
    const rows = [mkRow(20, 3), mkRow(34, 5)];
    const wrap = { isConnected: true, getBoundingClientRect: () => ({ top: wrapTop }), querySelector: () => ({ tHead: { rows } }) };
    const win = { _calHeadBound: true };
    SH({ querySelector: s => s === ".nav" ? { getBoundingClientRect: () => ({ bottom: barBottom }) } : null }, win)(wrap);
    return rows.map(r => r.cells.map(c => c.style.top));
  };
  let tops = head(245, 90);
  t("the dates row sticks below the half-term row, not on top of it", tops[0].every(v => v === "0px") && tops[1].every(v => v === "20px"), JSON.stringify(tops));
  tops = head(-10, 90);
  t("page scrolled so the table's top is under the top bar: the header sits just below the bar", tops[0][0] === "100px" && tops[1][0] === "120px", JSON.stringify(tops));
  t("reaching the end of the table no longer scrolls the page", has(".cal-scroll{max-height:calc(100vh - 230px);overscroll-behavior:contain;}"));
  t("the calendar fixes its header once drawn", has("requestAnimationFrame(()=>_stickCalHead(wrap));   // v192"));
  t("the term starts on the term being allocated", has("_acTerm=allocTerm()||_currentTermGuess();"));
}

function v193Tests() {
  S("v193 — Allocation report: an activity's Years read however they were typed");
  // Invented activity names and addresses only (public repository).
  const W = V162({ dates: [{ full: "05/09/2026", half: "A1" }], acts: [] });
  const open = (yg, y) => W._actOpenToYg({ n: "Alpha", yg }, "Year " + y);
  const only = (yg, ys) => [7, 8, 9, 10, 11, 12, 13].every(y => open(yg, y) === ys.includes(y));
  t("\"Y10 Y11\": open to 10 and 11 only", only("Y10 Y11", [10, 11]));
  t("\"Y10/Y11\": open to 10 and 11 only", only("Y10/Y11", [10, 11]));
  t("\"Y10/ Y11\": open to 10 and 11 only", only("Y10/ Y11", [10, 11]));
  t("\"Y10 Y12 Y13\": open to 10, 12 and 13, not 11", only("Y10 Y12 Y13", [10, 12, 13]));
  t("\"9 10 11 12 13\": open to 9 to 13, not just 9", only("9 10 11 12 13", [9, 10, 11, 12, 13]));
  t("ranges and comma lists read as before", only("9-13", [9, 10, 11, 12, 13]) && only("10-13", [10, 11, 12, 13]) && only("9, 10, 11", [9, 10, 11]) && only("12,13", [12, 13]));
  t("a range typed with a dash from Word (9–12) is a range", only("9\u201312", [9, 10, 11, 12]));
  t("no years typed, or none readable: open to every year", only("", [7, 8, 9, 10, 11, 12, 13]) && only("All", [7, 8, 9, 10, 11, 12, 13]));
  t("no activity, or no year group: open (as before)", W._actOpenToYg(null, "Year 10") && W._actOpenToYg({ n: "Alpha", yg: "12" }, "") && W._actOpenToYg({ n: "Alpha", yg: "12" }, undefined));
  t("a year group with no number in it: open (as before)", W._actOpenToYg({ n: "Alpha", yg: "12" }, "Unknown year"));
  t("the year group may be stored as a bare number", W._actOpenToYg({ n: "Alpha", yg: "Y10/Y11" }, "10") && !W._actOpenToYg({ n: "Alpha", yg: "Y10/Y11" }, "12"));
  // The report and the Activities calendar's year filter must agree on every format.
  const Y = new Function(grab("function _actYearSet(a){", "\r\n}", "_actYearSet") + "\n" + grab("function _actCalFilter(list,dis,year,pdCount){", "\r\n}", "_actCalFilter") +
    "\nreturn {_actCalFilter};")();
  const forms = ["Y10 Y11", "Y10/Y11", "Y10/ Y11", "Y10 Y12 Y13", "9 10 11 12 13", "9-13", "9, 10, 11", "12,13", "", "13"];
  const disagree = [];
  forms.forEach(f => [7, 8, 9, 10, 11, 12, 13].forEach(y => {
    if (open(f, y) !== (Y._actCalFilter([{ n: "Alpha", yg: f, di: [] }], null, y, {}).length === 1)) disagree.push(JSON.stringify(f) + " Y" + y); }));
  t("the report and the Activities calendar agree on who an activity is open to", disagree.length === 0, disagree.join(", "));

  // Where it shows: "Room now in" for a pupil left unmatched by the run.
  const UM = w => new Function("W", `
    let acts=W.acts,pupils=W.pupils,dates=W.dates,formData=W.fd,allocOverrides={},allocDateOverrides={},allocRes=W.res,
        _findActFuzzyCache=null,_engMapCache=null;
    const _actMap=new Map();acts.forEach(a=>_actMap.set(a.n,a));
    function findActByName_exact(n){return _actMap.get(n)||null;}
    function findPupilByEmail(e){return pupils.find(p=>normEmail(p.email)===normEmail(e))||null;}
    ${ENG_SRC}
    ${grab("function buildEngMap(){", "\r\n}", "buildEngMap")}
    ${grab("function allocCountsOnDates(diList){", "\r\n}", "allocCountsOnDates")}
    ${grab("function allocUnmatchedHelp(){", "\r\n}", "allocUnmatchedHelp")}
    return allocUnmatchedHelp;`)(w);
  const um = UM({
    dates: [{ full: "05/09/2026", half: "A1" }, { full: "12/09/2026", half: "A1" }],
    acts: [{ n: "Kayak", cap: 1, di: [0, 1], yg: "9-13" }, { n: "Kayak Club", cap: 6, di: [0, 1], yg: "Y10/Y11" },
           { n: "Kayak Plus", cap: 6, di: [0, 1], yg: "Y10 Y12 Y13" }, { n: "Kayak Lite", cap: 6, di: [0, 1], yg: "9 10 11 12 13" },
           { n: "Kayak Six", cap: 6, di: [0, 1], yg: "Y12 Y13" }],
    pupils: [{ email: "pupil.a@example.org", yg: "Year 10" }, { email: "pupil.b@example.org", yg: "Year 10" }],
    fd: [{ email: "pupil.a@example.org", s1c1: "Kayak", c1: "Kayak" }, { email: "pupil.b@example.org", s1c1: "Kayak", c1: "Kayak" }],
    res: [{ email: "pupil.a@example.org", half: "A1", alloc: "Kayak", st: "1ST" }, { email: "pupil.b@example.org", half: "A1", alloc: "", st: "UNMATCHED", whyNot: [] }]
  })();
  const sugg = ((um[0] || {}).sugg || []).map(x => x.act).sort().join(",");
  t("an unmatched Year 10 is offered every related activity open to Year 10, however its Years were typed", sugg === "Kayak Club,Kayak Lite,Kayak Plus", sugg);
  t("…and not one closed to Year 10, nor a full one", !sugg.split(",").includes("Kayak Six") && !sugg.split(",").includes("Kayak"), sugg);
}

function v194Tests() {
  S("v194 — Activity families: a leading \"The\" is not the family");
  // Invented activity names and addresses only (public repository).
  const W = V162({ dates: [{ full: "05/09/2026", half: "A1" }], acts: [] });
  const rel = W._relatedAct;
  t("two activities that both start \"The\" are not one family", !rel("The Musical", "The Art of Knitting") && !rel("The Art of Knitting", "The Musical"));
  t("\"The\" and the next word still make a family", rel("The Musical", "The Musical Crew") && rel("the-musical", "The Musical (Band)"));
  t("dropping \"The\" does not tie it to another activity on its next word", !rel("The Art of Knitting", "Art Studio") && !rel("The Musical", "Musical Theatre"));
  t("a word that only starts with \"the\" is an ordinary first word", !rel("Theatre Club", "The Musical") && rel("Theatre Club", "Theatre Trips"));
  t("a name that is only \"The\" is related to itself and to nothing else", rel("The", "The") && !rel("The", "The Musical"));
  t("other families are as before", rel("Bake-Off K", "Bake-Off") && rel("Golf", "Golf Crane") && !rel("Cookery", "Bake-Off"));

  // The engine's repeat rule: having done one "The ..." activity no longer makes a pupil a
  // repeater for a different one.
  const D = [{ full: "05/09/2026", half: "A1" }, { full: "12/09/2026", half: "A1" },
             { full: "07/11/2026", half: "A2" }, { full: "14/11/2026", half: "A2" }];
  const act = (n, cap, di) => ({ n, cap, di: di || [0, 1, 2, 3] });
  const resp = (email, ts, a2) => ({ email, timestamp: ts, s1c1: "", s1c2: "", s1c3: "", c1: "", c2: "", c3: "",
    s2c1: a2[0] || "", s2c2: a2[1] || "", s2c3: a2[2] || "" });
  const row = (out, email) => out.res.find(r => ne(r.email) === email && r.half === "A2") || {};
  const run = want => ENG({ dates: D, acts: [act("The Musical", 9, [0, 1]), act(want, 1, [2, 3]), act("Karting", 9)],
    fd: [resp("first.pupil@example.org", "01/09/2026 09:00:00", [want, "Karting"]), resp("second.pupil@example.org", "02/09/2026 09:00:00", [want, "Karting"])],
    ado: { "0|first.pupil@example.org": "The Musical", "1|first.pupil@example.org": "The Musical" } }).run();
  let out = run("The Art of Knitting");
  t("did The Musical in A1, chose The Art of Knitting first: not a repeat, so the earlier response gets the one place",
    row(out, "first.pupil@example.org").alloc === "The Art of Knitting" && row(out, "second.pupil@example.org").alloc === "Karting",
    row(out, "first.pupil@example.org").alloc + " / " + row(out, "second.pupil@example.org").alloc);
  t("…and no repeat reason is recorded", !(row(out, "first.pupil@example.org").whyNot || []).some(w => /^repeat/.test(w.reason)));
  out = run("The Musical Crew");
  t("did The Musical, chose The Musical Crew: still a repeat, and waits behind the first-timer",
    row(out, "second.pupil@example.org").alloc === "The Musical Crew" && row(out, "first.pupil@example.org").alloc === "Karting"
    && (row(out, "first.pupil@example.org").whyNot || []).some(w => w.act === "The Musical Crew" && /^repeat/.test(w.reason)));
}

function v195Tests() {
  S("v195 — removing staff: the confirmation opens whatever they are linked to");
  // The real dialog over a fake page whose appendChild refuses anything that is not an element,
  // as a browser does. Invented staff codes and activities only.
  const RM = (w) => {
    const env = { body: [], toasts: [], logs: [], saved: 0, rebuilt: 0 };
    const node = (tag, attrs) => { const n = { tag, attrs: attrs || {}, children: [], isNode: true,
      appendChild(c) { if (!c || !c.isNode) throw new TypeError("Failed to execute 'appendChild' on 'Node': parameter 1 is not of type 'Node'."); this.children.push(c); return c; },
      remove() { env.body = env.body.filter(x => x !== this); }, addEventListener() {} }; return n; };
    const h = (tag, attrs, ...ch) => { const n = node(tag, attrs); ch.flat(Infinity).forEach(c => { if (c == null || c === false) return; n.appendChild(typeof c === "string" || typeof c === "number" ? Object.assign(node("#text"), { text: String(c) }) : c); }); return n; };
    const document = { querySelectorAll: () => [], addEventListener() {}, removeEventListener() {}, body: { appendChild(n) { env.body.push(n); } } };
    const f = new Function("W", "h", "document", "env", `
      let staff=W.staff,acts=W.acts,sa=W.sa;const dates=W.dates;
      function saCode(k){return k.split("|")[1];} function saGet(k){const v=sa[k];return v&&typeof v==="object"?v.act:v;}
      function _todayYmd(){return 20261216;}
      function logAction(a,d){env.logs.push(a+" "+d);} function saveAll(){env.saved++;} function toast(m){env.toasts.push(m);} function rebuildAdminPreserveScroll(){env.rebuilt++;}
      ${grab("function parseDateDmy(", "\r\n}", "parseDateDmy")}
      ${grab("function staffRemovalPlan(", "\r\n}", "staffRemovalPlan")}
      ${grab("function applyStaffRemoval(plan,clearLinks){", "\r\n}", "applyStaffRemoval")}
      ${grab("function confirmStaffRemoval(s){", "\r\n}\r\n", "confirmStaffRemoval")}
      return {confirmStaffRemoval,get staff(){return staff;},get acts(){return acts;},get sa(){return sa;}};`);
    return { W: f(w, h, document, env), env };
  };
  const world = () => ({
    staff: [{ c: "LDO", n: "Lead Only" }, { c: "FUT", n: "Future Only" }, { c: "TAG", n: "Tag Only" }, { c: "NON", n: "No Links" }],
    acts: [{ n: "Alpha", lead: "LDO", staff: ["TAG"], di: [0, 1] }, { n: "Bravo", lead: "", staff: [], di: [1] }],
    dates: [{ full: "05/12/2026" }, { full: "09/01/2027" }],
    sa: { "1|FUT": { act: "Bravo" }, "0|FUT": { act: "Bravo" } } });
  const texts = n => (n.text ? [n.text] : []).concat(...(n.children || []).map(texts));
  const buttons = n => n.tag === "button" ? [n] : [].concat(...(n.children || []).map(buttons));
  const open = (code) => { const R = RM(world()); let err = null;
    try { R.W.confirmStaffRemoval(R.W.staff.find(s => s.c === code)); } catch (e) { err = e.message; }
    const ov = R.env.body[0]; return { R, err, ov, words: ov ? texts(ov).join(" ") : "", btn: label => ov && buttons(ov).find(b => texts(b).join("") === label) }; };
  let D = open("LDO");
  t("THE REPORT: a lead with no other links: the dialog opens (it threw before v195)", !D.err && !!D.ov, D.err);
  t("…and lists only what applies", /Lead \(1\)/.test(D.words) && /Alpha/.test(D.words) && !/Additional staff on/.test(D.words) && !/dates to come/.test(D.words));
  D.btn("Remove and clear these").attrs.onClick();
  t("…Remove and clear these takes them off the roster and clears the lead", !D.R.W.staff.some(s => s.c === "LDO") && D.R.W.acts[0].lead === "" && D.R.env.saved === 1 && D.R.env.rebuilt === 1);
  D = open("FUT");
  t("someone only on the staff calendar for dates to come: the dialog opens", !D.err && !!D.ov && /dates to come \(1\)/.test(D.words), D.err);
  D.btn("Remove and clear these").attrs.onClick();
  t("…their upcoming entry goes, the past one stays", !D.R.W.staff.some(s => s.c === "FUT") && !("1|FUT" in D.R.W.sa) && ("0|FUT" in D.R.W.sa));
  D = open("TAG");
  t("someone only tagged as additional staff: the dialog opens", !D.err && !!D.ov && /Additional staff on \(1\)/.test(D.words), D.err);
  D.btn("Remove, leave these").attrs.onClick();
  t("…Remove, leave these keeps the tag", !D.R.W.staff.some(s => s.c === "TAG") && D.R.W.acts[0].staff.includes("TAG"));
  D = open("NON");
  t("someone with no links: the dialog opens with a single Remove", !D.err && !!D.btn("Remove") && !D.btn("Remove and clear these"));
  D.btn("Cancel").attrs.onClick();
  t("…and Cancel removes nobody", D.R.W.staff.length === 4 && D.R.env.saved === 0);
}

function v196Tests() {
  S("v196 — lists keep their place, pupils edit in place, activity search, names wrap");
  // List memory, run on fake scroll boxes.
  const VM = () => {
    const env = { y: 0, raf: [] };
    const box = (top) => ({ scrollTop: top || 0, scrollLeft: 0 });
    let boxes = [box(), box()];
    const main = { childNodes: [1], querySelectorAll: () => boxes };
    const document = { querySelector: s => s === ".main" ? main : null };
    const window = { get scrollY() { return env.y; }, scrollTo(x, y) { env.y = y; } };
    const f = new Function("document", "window", "requestAnimationFrame", "env", `
      let currentTab="admin",adminSub="staff",actSub="activities";
      ${grab('const _SCROLLERS=".scroll-table,.table-wrap,.keep-scroll";', "\r\n", "_SCROLLERS")}
      ${grab("function _scrollState(root){", "\r\n}", "_scrollState")}
      ${grab("function _applyScrollNow(root,s){", "\r\n}", "_applyScrollNow")}
      ${grab("const _viewScroll={};let _viewShown=null;", "\r\n", "_viewScroll")}
      ${grab("function _viewKey(){", "\r\n}", "_viewKey")}
      ${grab("function _leaveView(){", "\r\n}", "_leaveView")}
      ${grab("function _enterView(){", "\r\n}", "_enterView")}
      return {_leaveView,_enterView,_viewKey,go(t,sub){currentTab=t;if(sub!==undefined){if(t==="admin")adminSub=sub;if(t==="act")actSub=sub;}}};`);
    const api = f(document, window, fn => fn(), env);
    return { api, env, boxes: () => boxes, redraw: () => { boxes = [box(), box()]; } };
  };
  const M = VM();
  M.api._enterView();                                  // Settings → Staff
  M.boxes()[0].scrollTop = 1200; M.env.y = 40;
  M.api._leaveView(); M.api.go("admin", "dates"); M.redraw(); M.api._enterView();
  t("a screen not visited before opens as it always has", M.boxes()[0].scrollTop === 0);
  M.api._leaveView(); M.api.go("admin", "staff"); M.redraw(); M.api._enterView();
  t("THE REPORT: back on Settings → Staff, the list is where you left it", M.boxes()[0].scrollTop === 1200 && M.env.y === 40);
  M.boxes()[1].scrollTop = 333;
  M.api._leaveView(); M.api.go("overview"); M.redraw(); M.api._enterView();
  M.api._leaveView(); M.api.go("admin", "staff"); M.redraw(); M.api._enterView();
  t("…after visiting another main tab too, and every list on the screen is kept", M.boxes()[0].scrollTop === 1200 && M.boxes()[1].scrollTop === 333);
  t("each screen is kept separately (Settings sub-tabs, Allocate and Activities sub-tabs)", M.api._viewKey() === "admin:staff" && (M.api.go("act", "capacity"), M.api._viewKey() === "act:capacity"));
  const rend = grab("function render(){", "\r\n}", "render");
  t("render remembers the screen it leaves before clearing it, and returns you to your place last", /^function render\(\)\{\r\n  _leaveView\(\);/.test(rend) && /_enterView\(\);[^\n]*\r\n\}$/.test(rend));
  t("switching Settings sub-tab does the same", has("  function rebuildAdmin(){\r\n    _leaveView();") && has("    _renderAdminSubTo(content);\r\n    _enterView();"));
  t("an edit's redraw keeps every list's place, the pupil list included", has("const _ss=_scrollState(adminEl);") && has("_applyScrollNow(adminEl,_ss);") && has('className:"keep-scroll",style:{maxHeight:"60vh",overflow:"auto"}'));

  // Pupils.
  t("status, medical and dietary are click-to-edit", has('editCell("status","130px"') && has('editCell("med","160px")') && has('editCell("diet","160px")'));
  t("…status suggests the statuses already in use", has('h("datalist",{id:"pupil-status-list"})') && has('"pupil-status-list")),'));
  t("…the email is not, and says why", !has('editCell("email"') && has("The email links this pupil to their allocations"));

  // Search box.
  const SB = () => { const timers = []; let applied = [];
    const h = (tag, attrs) => ({ tag, attrs: attrs || {}, children: [], appendChild(c) { this.children.push(c); } });
    const f = new Function("h", "setTimeout", "clearTimeout", grab("function _actSearchBox(cur,onApply){", "\r\n}", "_actSearchBox") + "\nreturn _actSearchBox;");
    const box = f(h, (fn) => { timers.push(fn); return timers.length; }, (id) => { if (id) timers[id - 1] = null; })("", v => applied.push(v));
    return { inp: box.children[0], timers, applied: () => applied };
  };
  const B = SB();
  B.inp.attrs.onInput({ target: { value: "t" } }); B.inp.attrs.onInput({ target: { value: "th" } }); B.inp.attrs.onInput({ target: { value: "think" } });
  B.timers.forEach(fn => fn && fn());
  t("search applies once, after typing stops, with the whole word", JSON.stringify(B.applied()) === '["think"]');
  const tgt = { value: "think" }; B.inp.attrs.onKeyDown({ key: "Escape", target: tgt });
  t("…Escape clears it", tgt.value === "" && B.applied()[1] === "");
  t("the Activities calendar filters by the search", has("filter(a=>!_acQ||String(a.n||\"\").toLowerCase().includes(_acQ))") && has("_refocusActSearch(m)"));
  t("Settings → Activities filters by it and says how many are shown", has("[...acts].filter(a=>!_asQ||String(a.n||\"\").toLowerCase().includes(_asQ))") && has('" of "+acts.length+" shown"'));

  // Names wrap.
  t("Settings → Activities names are a box that wraps and grows", has('h("textarea",{className:"act-name-box",rows:1') && has(".act-name-box{width:100%;resize:none;overflow:hidden;") && has("_fitNameBox(e.target)"));
  t("…Enter finishes the edit rather than putting a line break in the name", has('onKeyDown:e=>{if(e.key==="Enter"){e.preventDefault();e.target.blur();}}') && has('a.n=e.target.value.replace(/[\\r\\n]+/g," ")'));
  t("the Activities calendar's name column wraps", has('padding:"3px 6px",whiteSpace:"normal",minWidth:"130px",maxWidth:"180px",overflowWrap:"anywhere"'));
}

function v197Tests() {
  S("v197 — the term follows the calendar; Weighting opens; name boxes measured in one pass");
  // Invented dates, deliberately out of order.
  const D = [{ full: "13/03/2027", half: "Sp2" }, { full: "12/09/2026", half: "A1" }, { full: "05/12/2026", half: "A2" }, { full: "09/01/2027", half: "Sp1" }, { full: "", half: "Sp1" }, { full: "26/06/2027", half: "S2" }];
  const T = (dates, ao) => new Function("dates", "allocOverrides", `const SYSTEM_YEAR_LABEL="2026-27";function _todayYmd(){return 20261223;}
    ${["function parseDateDmy(", "function sortedDateIndices(){", "function _termsPresent(){", "function allocTerm(){", "function _formHalves(){", "function nextLexDi(todayYmd){", "function termLabel(todayYmd){"].map(a => grab(a, "\r\n}", a)).join("\n")}
    ${grab("function _termOfHalf(half){", "\r\n", "_termOfHalf")}
    ${grab("function formTermName(){", "\r\n", "formTermName")}
    return {nextLexDi,termLabel,formTermName};`)(dates, ao || {});
  const W = T(D);
  t("the next LEX date: today counts, whatever order dates are stored in", W.nextLexDi(20261204) === 2 && W.nextLexDi(20261205) === 2 && W.nextLexDi(20261206) === 3);
  t("…after the last date of the year, the last one; no readable dates, none", W.nextLexDi(20270801) === 5 && T([{ full: "" }]).nextLexDi(20261223) === null && T([]).nextLexDi() === null);
  t("before the year starts, the first date", W.nextLexDi(20260801) === 1);
  t("the label is the next date's term and year: Autumn on 5 Dec, Spring from the 6th", W.termLabel(20261205) === "Autumn 2026" && W.termLabel(20261206) === "Spring 2027" && W.termLabel(20270401) === "Summer 2027", W.termLabel(20261206));
  t("…today by default, and the year if there are no dates", W.termLabel() === "Spring 2027" && T([]).termLabel() === "2026-27");
  t("reminders name the term being allocated", T(D, { _term: "Spring" }).formTermName() === "Spring" && T(D).formTermName() === "Autumn");
  t("no reminder to pupils says Summer whatever the term", !/for (the )?Summer Term/.test(src) && src.split('"+formTermName()+" Term').length - 1 === 3);
  t("the staff total over every date is headed This year, not Summer", has('staffSortTh("summer","This year","70px")') && !has('minWidth:"70px"}},"Summer"'));

  // The real Weighting screen, run to the end over a fake page.
  const mk = () => ({ children: [], appendChild(c) { this.children.push(c); return c; } });
  const h = (tag, a, ...ch) => { const n = mk(); n.tag = tag; n.attrs = a || {}; ch.flat(Infinity).forEach(c => { if (c != null && c !== false) n.children.push(c); }); return n; };
  const words = n => typeof n === "string" ? n : (n.children || []).map(words).join(" ");
  const weight = prior => { const el = mk(); let err = null;
    try { new Function("h", "staff", "priorYTD", "el", grab("function renderAdminWeighting(el){", "\r\n}\r\n\r\nfunction renderAdminLog", "renderAdminWeighting").replace(/\r\nfunction renderAdminLog$/, "") + "\nrenderAdminWeighting(el);")(h, [{ c: "AAA", n: "Example" }], prior, el); } catch (e) { err = e.message; }
    return { err, text: words(el) }; };
  const w1 = weight({}), w2 = weight({ AAA: 0.4 });
  t("THE REPORT: the Weighting screen draws to the end without an error", w1.err === null && w2.err === null, w1.err || w2.err);
  t("…with the explanation, the import and the prior totals", /How weighting works/.test(w1.text) && /Import Prior Term YTD/.test(w1.text) && /No prior YTD data loaded/.test(w1.text) && /Example/.test(w2.text));
  t("nothing reads last year's missing staff data", !/PRIOR_DATA\b[.[]/.test(src));

  // Name boxes: every reset, then every measurement, then every height.
  const log = [];
  const box = i => ({ style: { set height(v) { log.push("w" + (v === "auto" ? "auto" : "px") + i); } }, get scrollHeight() { log.push("r" + i); return 20 + i; } });
  new Function("list", grab("function _fitNameBoxes(list){", "\r\n}", "_fitNameBoxes") + "\n_fitNameBoxes(list);")([box(0), box(1), box(2)]);
  t("THE SLOWDOWN: name boxes are all measured before any is resized", log.join() === "wauto0,wauto1,wauto2,r0,r1,r2,wpx0,wpx1,wpx2", log.join());
  t("…and the table uses that", has("_fitNameBoxes(at.querySelectorAll(\"textarea.act-name-box\"))"));
}

function v198Tests() {
  S("v198 — Registers, Notices and My Schedule open on the right Saturday");
  // Which registers are mine? The real function over invented staff, activities and one block activity.
  const acts = [{ n: "Alpha", di: [0, 1], sessA: "Alpha", sessB: "Alpha" }, { n: "Bravo then Charlie", di: [1], sessA: "Bravo", sessB: "Charlie" },
    { n: "Delta then Bravo", di: [1], sessA: "Delta", sessB: "Bravo" }, { n: "Think", di: [1], sessA: "Think", sessB: "Think", blocks: { yg: "13" } }];
  const RO = sa => new Function("acts", "sa", `const parts=k=>k.split("|");function saGet(k){const v=sa[k];return v?v.act:null;} function saRole(){return "support";}
    function _blockLive(a){return !!a.blocks;} function _blockSessionsOf(a){return [{sess:"",comp:a.n}];}
    function blockSessionSets(){return [{block:"A",set_code:"S1",subject:"Maths",venue:"M1",lead:"BLK",support:["HLP"]}];}
    ${grab("function isSplitAct(a){", "\r\n", "isSplitAct")}
    ${grab("function _blockSetOption(", "\r\n", "_blockSetOption")}
    ${grab("function saGetDate(di,code){", "\r\n}", "saGetDate")}
    ${grab("function staffRegisterOptions(di,code){", "\r\n}", "staffRegisterOptions")}
    return (di,c)=>staffRegisterOptions(di,c).map(o=>o.v+" = "+o.l);`)(acts, sa);
  const e = a => ({ act: a });
  const f = RO({ "1|AAA": e("Alpha"), "1|BBB": e("Bravo then Charlie"), "1|CCC|A": e("Bravo"), "1|DDD|A": e("Delta"), "1|DDD|B": e("Bravo"), "1|EEE": e("PREP"), "0|FFF": e("Bravo then Charlie"), "1|BLK": e("Think"), "1|GGG|B": e("Bravo then Charlie") });
  t("a whole-morning activity is one register", f(1, "AAA").join() === "Alpha = Alpha");
  t("on both halves of a split: its P1 and P4 registers", f(1, "BBB").join() === "comp:Bravo:A = P1 Bravo,comp:Charlie:B = P4 Charlie", f(1, "BBB").join());
  t("on one session: that session's register only", f(1, "CCC").join() === "comp:Bravo:A = P1 Bravo" && f(1, "GGG").join() === "comp:Charlie:B = P4 Charlie");
  t("different activities at P1 and P4: one each, for the right session", f(1, "DDD").join() === "comp:Delta:A = P1 Delta,comp:Bravo:B = P4 Bravo", f(1, "DDD").join());
  t("a duty that isn't an activity gives no register, nor does an activity not running that day", f(1, "EEE").length === 0 && f(0, "FFF").length === 0);
  t("block sets: the lead's and supporters' own sets, not the whole year's register", f(1, "BLK").join() === "set:13|A|S1|AB|Think = Block A · Maths · M1" && /supporting/.test(f(1, "HLP").join()));
  t("nobody signed in, or not on the calendar: none", f(1, null).length === 0 && f(1, "ZZZ").length === 0);
  t("the staff register list starts on today's or the next LEX date, or the one My Schedule asked for", has("const _startDi=_tgt?_tgt.di:nextLexDi();\r\n    if(_startDi!=null)dateSel2.value=String(_startDi);\r\n    updateActOptions();"));
  t("…with your own registers first, and opened if there is only one", has("const mine=staffRegisterOptions(di,_lexUserAcro());") && has("if(mine.length===1)actSel.value=mine[0].v;") && has("if(actSel.value)updateRosterView();   // v198"));
  t("the Friday notice starts on the next LEX date", has("{const _nd=nextLexDi();if(_nd!=null)noticeDateSel.value=String(_nd);}"));
  t("both admin register views do too, and the first date can still be chosen", src.split("if(window._regDate==null)window._regDate=nextLexDi()||0;").length - 1 === 2 && !has("if(!window._regDate)"));
  t("a background refresh keeps the open register, for that day only, and the place on the page", has("window._staffRegOpen={di,v:rawVal,on:_todayYmd()};") && has("(_open&&_open.on===_todayYmd()?_open:null)") &&
    has("function _staffRedraw(){const y=window.scrollY;renderStaffView();window.scrollTo(0,y);}") && src.split("else _staffRedraw();").length - 1 === 2);
  t("My Schedule opens as the person signed in", has('if(me)buildSchedule("");') && has("const found=own?staff.filter(s=>s.c===me):staff.filter("));
}

function v199Tests() {
  S("v199 — readable text colours; portal headers fit a phone; no stray shadow");
  // Contrast worked out from the shipped colours, not from a list of approved ones.
  const vars = css => { const o = {}; css.replace(/--([\w-]+):\s*(#[0-9a-f]{6})/gi, (m, k, v) => { o[k] = v; }); return o; };
  const light = vars(grab(":root{\r\n  --bg:", "\r\n}", "light colours")), dark = Object.assign({}, light, vars(grab("body.theme-dark{", "\r\n}", "dark colours")));
  const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(x => x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const cr = (a, b) => { const p = [lum(a), lum(b)].sort((x, y) => y - x); return (p[0] + 0.05) / (p[1] + 0.05); };
  const low = T => { const out = []; const chk = (fg, bgs) => bgs.forEach(bg => { const r = T[fg] && T[bg] ? cr(T[fg], T[bg]) : 0; if (r < 4.5) out.push(fg + " on " + bg + " " + r.toFixed(2)); });
    const base = ["surface", "surface2", "surface3", "bg"];
    chk("accent", base.concat("accent-soft", "purple-soft")); chk("red", base.concat("red-soft")); chk("purple", base.concat("purple-soft"));   // v203
    ["accent", "red", "purple"].forEach(bg => chk("on-accent", [bg]));
    chk("text2", base); chk("text3", base); chk("green", base.concat("green-soft")); chk("amber", base.concat("amber-soft", "amber-soft2")); chk("teal", base.concat("teal-soft")); chk("teal2", ["surface", "surface2", "teal-soft2"]); return out; };
  t("light theme: notes, green, amber and teal are at least 4.5:1 on every background they use", low(light).length === 0, low(light).join("; "));
  t("dark theme too", low(dark).length === 0, low(dark).join("; "));
  const btn = /\.btn-success\{background:(#[0-9a-f]{6});color:#fff;\}/.exec(src);
  t("white on the green buttons is readable, in both themes", btn && cr("#ffffff", btn[1]) >= 4.5);
  t("every colour name used is defined (teal never was)", [...new Set([...src.matchAll(/var\(--(teal2?|amber|green|text3|amber-soft2|teal-soft2?)\)/g)].map(m => m[1]))].every(k => light[k]));
  t("the closed settings panel casts no shadow and can't be tabbed into", /\.pref-panel\{[^}]*visibility:hidden/.test(src) && !/\.pref-panel\{[^}]*box-shadow/.test(src) && /\.pref-panel\.open\{[^}]*visibility:visible;box-shadow/.test(src));
  t("all three portal headers, and both tab bars, use the phone layout", src.split('className:"portal-hdr"').length - 1 === 3 && src.split('className:"portal-tabs"').length - 1 === 2 && src.split('className:"portal-title"').length - 1 === 3);
  const m = grab("@media(max-width:600px){\r\n  .portal-hdr{", "\r\n}", "phone header styles");
  t("on a phone: one-line title, no email crowding out Sign out, every tab showing", /\.portal-title\{[^}]*white-space:nowrap/.test(m) && /\.portal-wide\{display:none;\}/.test(m) && /\.portal-tabs\{flex-wrap:wrap/.test(m));
}

function v200Tests() {
  S("v200 — Pre-Flight: Saturdays to come only, and only what needs doing");
  // Invented activities, staff codes and pupils.
  const D = [{ full: "05/12/2026", half: "A2" }, { full: "09/01/2027", half: "Sp1" }, { full: "16/01/2027", half: "Sp1" }];
  const base = () => ({ dates: D, pupils: [{ email: "a@x.com", forename: "Ann", surname: "One" }, { email: "b@x.com", pref: "Bee", surname: "Two" }],
    designations: [{ n: "OFF LEX" }], ado: {}, sa: {}, acts: [
      { n: "Alpha", di: [0, 1, 2], lead: "AAA", cap: 9, ra: "done", sess: "A+B", sessA: "Alpha", sessB: "Alpha", staffReq: 2 },
      { n: "Bravo then Charlie", di: [1], cap: 9, ra: "done", sess: "A+B", sessA: "Bravo", sessB: "Charlie", sessALead: "BBB", sessBLead: "CCC" },
      { n: "Gone", di: [0], sess: "A+B", sessA: "Gone", sessB: "Gone" }, { n: "PREP", type: "designation", di: [1], sessA: "PREP", sessB: "PREP" }] });
  const PF = w => new Function("W", `const {dates,pupils,designations,sa,acts}=W;const allocDateOverrides=W.ado,allocRes=[],consentMap={};let _clashesCache=null;
    function _todayYmd(){return 20261223;} function normEmail(e){return String(e||"").trim().toLowerCase();} function findActByName_exact(n){return acts.find(a=>a.n===n)||null;}
    function findPupilByEmail(e){return pupils.find(p=>p.email===e)||null;} function saGet(k){return sa[k]||null;} function saRole(){return "support";} function saCode(k){return k.split("|")[1];}
    ${["function parseDateDmy(", "function sortedDateIndices(){", "function saKeysForDate(di){", "function getAllDesignations(){", "function getClashes(){", "function actStaffCellModel(a,di,keys){", "function upcomingDis(todayYmd){", "function _isStandardEntry(v){", "function satIssues(di){", "function activityIssues(todayYmd){"].map(a => grab(a, "\r\n}", a)).join("\n")}
    ${["function _pupilYmd(", "function _isOutOfSchool(v){", "function isSplitAct(a){"].map(a => grab(a, "\r\n", a)).join("\n")}
    return {upcomingDis,satIssues,activityIssues,_isStandardEntry};`)(w);
  let W = base(), P = PF(W);
  t("only today's and later Saturdays are checked", P.upcomingDis().join() === "1,2" && P.upcomingDis(20270109).join() === "1,2" && P.upcomingDis(20270110).join() === "2");
  t("nobody on it: named once; a designation never is", P.satIssues(1).noStaff.join() === "Alpha,Bravo then Charlie");
  W.sa = { "1|AAA": "Alpha", "1|DDD": "Alpha", "1|BBB|A": "Bravo" }; P = PF(W);
  t("a split with one half covered names the empty half", P.satIssues(1).noStaff.join() === "Bravo then Charlie (P4)", P.satIssues(1).noStaff.join());
  W.sa = { "1|AAA|A": "Alpha", "1|DDD": "Alpha", "1|BBB|A": "Bravo", "1|CCC|B": "Charlie" }; P = PF(W);
  t("fewer than Staff needed is reported as short, with the numbers", P.satIssues(1).noStaff.length === 0 && P.satIssues(1).short.join() === "Alpha (P4) 1 of 2", JSON.stringify(P.satIssues(1)));
  W.sa = { "1|AAA": "Alpha", "1|AAA|A": "Bravo", "1|AAA|B": "Charlie", "0|DDD": "Alpha", "0|DDD|A": "Gone" }; P = PF(W);
  t("a double-booking is one clash, on its own Saturday", P.satIssues(1).clashes.join() === "AAA" && P.satIssues(2).clashes.length === 0);
  W = base(); W.ado = { "1|a@x.com": "Out Of School", "1|b@x.com": "OFF LEX", "2|a@x.com": "supported study", "2|b@x.com": "PREP" }; P = PF(W);
  t("THE NOISE: Out of school, Supported Study and designations are not errors, however typed", P.satIssues(1).stale.length === 0 && P.satIssues(2).stale.length === 0);
  W.ado = { "1|a@x.com": "Gone", "1|b@x.com": "Gone", "2|a@x.com": "Typo Club", "1|left@x.com": "Gone", "2|b@x.com": "Alpha", "1|c@x.com": "__UNASSIGNED__" }; P = PF(W);
  const s1 = P.satIssues(1).stale, s2 = P.satIssues(2).stale;
  t("a real one is: pupils on something not running that day, grouped, by name", s1.length === 1 && s1[0].act === "Gone" && s1[0].known === true && s1[0].names.join() === "Ann One,Bee Two", JSON.stringify(s1));
  t("…and one set to something that isn't an activity at all", s2.length === 1 && s2[0].act === "Typo Club" && s2[0].known === false);
  t("each Saturday's total counts pupils, not lines", P.satIssues(1).n === P.satIssues(1).noStaff.length + 2);
  const g = P.activityIssues(), of = m => (g.find(x => x.m === m) || { list: [] }).list.map(x => x.n).join();
  t("missing details: only for activities still to run, and not for designations", !JSON.stringify(g).includes("Gone") && !JSON.stringify(g).includes("PREP"));
  t("a split with a P1 and a P4 lead has its leads", of("No staff lead") === "", of("No staff lead"));
  W.acts[1].sessBLead = ""; t("…and hasn't with one missing", (PF(W).activityIssues().find(x => x.m === "No staff lead") || { list: [] }).list.length === 1);
  const RI = new Function("pupils", "acts", "consentMap", `const allocRes=[1],dates=[{full:"09/01/2027",half:"Sp1",label:"9 Jan"}];function sortedDateIndices(){return [0];} function upcomingDis(){return [0];}
    function normEmail(e){return e;} function buildEngMap(){return {};} function getAllAllocEmails(){return ["a@x.com","b@x.com","left@x.com"];} function getEffectiveAllocOnDate(){return "Alpha";}
    function findPupilByEmail(e){return pupils.find(p=>p.email===e)||null;}
    ${grab("function recordIssues(todayYmd){", "\r\n}", "recordIssues")}
    return recordIssues().map(r=>r.m);`)([{ email: "a@x.com", forename: "Ann", surname: "One" }, { email: "b@x.com", forename: "Bee", surname: "Two" }], [{ n: "Alpha", di: [0], consentReq: true }], { "b@x.com": { Alpha: 1 } });
  t("missing consent counts current pupils only, not leavers", RI.length === 1 && /not recorded for 1 pupil \(Ann One\)/.test(RI[0]), RI.join("; "));
  t("the top-bar count is Pre-Flight's own count, and opens it", has("const _up=upcomingDis().map(di=>satIssues(di));") && has('onClick:()=>{currentTab="checks";render();}},issues+" issue"'));
}

function v201Tests() {
  S("v201, v202 — one-tap register marking; All Present keeps marks already made");
  // The real controls over a fake page. Invented names.
  const h = (tag, a, ...ch) => { const n = { tag, attrs: a || {}, className: (a || {}).className || "", children: ch.flat(Infinity).filter(x => x != null && x !== false), value: "", appendChild(c) { this.children.push(c); }, setAttribute(k, v) { this.attrs[k] = v; } }; return n; };
  const M = new Function("h", grab("const ATT_CODES=[", "\r\n];", "ATT_CODES") + "\n" + grab("function mkOneTap(who,onMark){", "\r\n}", "mkOneTap") + "\n" + grab("function attLabel(v){", "\r\n", "attLabel") + "\nreturn {mkOneTap,ATT_CODES};")(h);
  const got = []; const c = M.mkOneTap("Ann One, P1", v => { got.push(v); c.paint(v); });
  const [yes, no, more] = c.el.children; c.paint("");
  const state = () => [yes.className, no.className, more.value, more.className].join("|");
  t("unmarked: nothing pressed", state() === "||…|" && yes.attrs["aria-pressed"] === "false");
  yes.attrs.onClick(); t("one tap marks present", got.join() === "present" && state() === "on-p||…|" && yes.attrs["aria-pressed"] === "true");
  yes.attrs.onClick(); t("a second tap on the same mark does nothing: it can't be cleared by accident", got.length === 1 && state() === "on-p||…|");
  no.attrs.onClick(); t("one tap changes it to absent", got[1] === "absent" && state() === "|on-a|…|");
  const pick = v => { more.value = v; more.attrs.onChange({ target: more }); };
  pick("authorised"); t("the other marks are in the list, and show there", got[2] === "authorised" && state() === "||authorised|on-o");
  const txt = v => more.children.find(o => o.attrs.value === v).textContent;
  t("…the chosen one by its short name, which fits the box; the rest in full", txt("authorised") === "Auth" && txt("ill") === "I · Ill", txt("authorised"));
  pick("…"); t("choosing “…” changes nothing", got.length === 3 && more.value === "authorised");
  pick(""); t("Clear mark clears it", got[3] === "" && state() === "||…|");
  t("every mark LEX has can be given", M.ATT_CODES.every(x => ["present", "absent"].includes(x.v) || more.children.some(o => o.attrs.value === x.v)));
  t("each control says which pupil, session and mark it is for", yes.attrs["aria-label"] === "Present, Ann One, P1" && no.attrs["aria-label"] === "Absent, Ann One, P1" && /Ann One, P1/.test(more.attrs["aria-label"]));

  // All Present, as shipped.
  const all = (marks, sess) => { const set = [], toasts = []; const pupilsForList = Object.keys(marks).map(k => ({ attKey: k }));
    new Function("pupilsForList", "getAtt", "setAtt", "toast", "updateRosterView", "actName", grab("function markAllSession(sess){", "\r\n      }\r\n", "markAllSession") + `\nmarkAllSession("${sess}");`)(pupilsForList, k => marks[k], (k, s, v) => set.push(k + ":" + s + ":" + v), m => toasts.push(m), () => {}, "Alpha"); return { set, toast: toasts.join() }; };
  let r = all({ p1: { a: "", b: "" }, p2: { a: "ill", b: "" }, p3: { a: "", b: "absent" }, p4: { a: "authorised", b: "" } }, "a");
  t("THE RISK: All Present leaves marks already made and fills the rest", r.set.join() === "p1:a:present,p3:a:present", r.set.join());
  t("…and says so", /2 marked present · 2 already marked, left as they were/.test(r.toast), r.toast);
  r = all({ p1: { a: "", b: "" }, p3: { a: "", b: "absent" } }, "b");
  t("…judging each session by its own marks", r.set.join() === "p1:b:present");
  r = all({ p1: { a: "present", b: "" } }, "a"); t("…with nobody left, it marks nobody", r.set.length === 0 && /already has a mark/.test(r.toast));
  t("a one-tap mark saves through the same per-row path, and is logged", /const c=mkOneTap\(p\.name\+", "\+lbl,v=>\{\r\n\s+setAtt\(p\.attKey,sess,v,actName\);\r\n\s+logAction\("ATTENDANCE"/.test(src));
  t("v202: it is the only layout: no switch, and nothing left of the dropdown register", !/regOneTap|setRegOneTap|mkStaffAttSel|Try one-tap|Use the dropdowns/.test(src));
  t("…for P1, for P4, and P4 shown as the same as P1 when offsite", has('if(showA2)tr3.appendChild(tapCell(p,"a",tr3));') && has('}else if(showB2)tr3.appendChild(tapCell(p,"b",tr3));') && has('if(showB2&&_offsite2&&showA2){'));
  t("House is hidden wherever the two-session phone layout applies", /@media\(max-width:600px\)\{\r\n  \.reg-table\.tap [^{]*\.reg-table\.tap \.reg-house\{display:none;\}/.test(src));
  t("the admin registers keep their dropdowns", src.split("ATT_CODES.forEach(({v,short})=>{const o=h(\"option\",{value:v},short);").length - 1 === 2);
}

function v203Tests() {
  S("v203 — activity colours readable as text, in both themes");
  const G = theme => new Function("prefs", grab("const COLORS=[", "\r\n", "COLORS") + "\n" + grab("const COLORS_DARK=[", "\r\n", "COLORS_DARK") + "\n" + grab("function _gcIndex(n){", "\r\n", "_gcIndex") + "\n" +
    grab("function gc(n){", "\r\n", "gc") + "\n" + grab("function gcSolid(n){", "\r\n", "gcSolid") + "\nreturn {gc,gcSolid,COLORS,COLORS_DARK};")({ theme });
  const L = G("light"), D = G("dark");
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const lum = c => { const v = c.map(x => x / 255).map(x => x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const cr = (a, b) => { const p = [lum(a), lum(b)].sort((x, y) => y - x); return (p[0] + 0.05) / (p[1] + 0.05); };
  const bgs = head => { const css = grab(head, "\r\n}", "colours"); return ["surface", "surface2", "surface3", "bg"].map(k => rgb(new RegExp("--" + k + ":(#[0-9a-f]{6})").exec(css)[1])); };
  // the fills the code really makes: a colour plus two hex digits
  const fills = [...new Set([...src.matchAll(/(?:col|gc\([^()]*\))\+"([0-9a-f]{2})"/g)].map(m => parseInt(m[1], 16) / 255))].filter(a => a < 0.15);
  t("the test knows the fills in use", fills.length >= 5, fills.length);
  const low = (cols, B) => { const out = []; cols.forEach(c => B.forEach(b => [0, ...fills].forEach(a => { const f = rgb(c), r = cr(f, f.map((x, i) => x * a + b[i] * (1 - a))); if (r < 4.5) out.push(c + " " + r.toFixed(2)); }))); return out; };
  const l1 = low(L.COLORS, bgs(":root{\r\n  --bg:")), d1 = low(L.COLORS_DARK, bgs("body.theme-dark{"));
  t("light theme: all ten are at least 4.5:1 on every background and on their own fills", l1.length === 0, l1.slice(0, 4).join("; "));
  t("dark theme too, with its own ten", d1.length === 0, d1.slice(0, 4).join("; "));
  t("white initials on a colour are readable whichever theme is on", L.COLORS.every(c => cr([255, 255, 255], rgb(c)) >= 4.5) && D.gcSolid("Alpha") === L.gc("Alpha"));
  t("ten different colours in each", new Set(L.COLORS).size === 10 && new Set(L.COLORS_DARK).size === 10 && L.COLORS_DARK.length === 10);
  // An activity keeps its place in the list, so its colour family: compare with the old rule, spelt out.
  const old = n => [...n].reduce((a, c) => a + c.charCodeAt(0), 0) % 10;
  t("an activity keeps its place, and is the same family in both themes", ["Alpha", "Bravo then Charlie", "Délta 9"].every(n => L.gc(n) === L.COLORS[old(n)] && D.gc(n) === L.COLORS_DARK[old(n)]));
  const hue = h => { const [r, g, b] = rgb(h), mx = Math.max(r, g, b), d = mx - Math.min(r, g, b); return ((mx === r ? (g - b) / d + 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60) % 360; };
  const was = ["#2563eb", "#d97706", "#16a34a", "#dc2626", "#7c3aed", "#0891b2", "#db2777", "#65a30d", "#ca8a04", "#ea580c"], gap = (a, b) => { const d = Math.abs(hue(a) - hue(b)); return Math.min(d, 360 - d); };
  t("…close to the hue it had before", was.every((w, i) => gap(w, L.COLORS[i]) <= 20 && gap(w, L.COLORS_DARK[i]) <= 25), was.map((w, i) => Math.round(gap(w, L.COLORS[i])) + "/" + Math.round(gap(w, L.COLORS_DARK[i]))).join());
  t("changing the theme redraws the screen, so the colours change with it", has('if(key==="theme"){if(isPublicTimetable())_pubRedraw();else if(isStaffView())_staffRedraw();else render();}'));
  t("a pupil's past dates are plain grey, not faded", has('const col=r.name&&!r.past?gc(r.name):"var(--text3)";') && !/opacity:r\.past/.test(src));
  t("text on a solid theme colour follows the theme", !/background:"var\(--(accent|purple|red)\)",color:"(#fff|white)"/.test(src) && !/\?"var\(--accent\)":"var\(--surface2\)",color:\w+\?"#fff"/.test(src));
}

function v204Tests() {
  S("v204 — LEX's own bar and calendars on a phone");
  const css = src.slice(src.indexOf("/* v204: LEX's own bar"), src.indexOf("/* v201: one-tap register marking */"));
  const at = q => { const i = css.indexOf(q); let d = 0, j = css.indexOf("{", i); for (let k = j; k < css.length; k++) { if (css[k] === "{") d++; if (css[k] === "}" && --d === 0) return css.slice(j, k); } return ""; };
  const mid = at("@media(max-width:1180px)"), sm = at("@media(max-width:600px)");
  t("the bar wraps and scrolls away; only the tabs stay put", /\.topbar\{position:static;height:auto;[^}]*flex-wrap:wrap/.test(mid) && /\.nav\{top:0;\}/.test(mid));
  t("these rules come after the older small-screen ones, which fixed the height", src.indexOf("/* v204: LEX's own bar") > src.indexOf("  .topbar{height:42px;}"));
  const bar = grab("function renderTopbar(){", "\r\n}", "renderTopbar");
  const more = bar.slice(bar.indexOf('h("div",{className:"tb-more"}'));
  t("behind More: both views, sign out, snapshot, backup", ["Pupil view", "Staff view", "_signOutBtn()", "_snapBadge()", "_localBackupNudge()"].every(x => more.includes(x)));
  t("never behind More: Save now and the sync badge", !more.includes("save-now-btn") && !more.includes("sync-badge"));
  t("More opens them, and says so to a screen reader", /\.topbar\.open \.tb-more\{display:flex/.test(mid) && bar.includes('bar.classList.toggle("open")') && bar.includes('setAttribute("aria-expanded",String(on))'));
  t("on a wide screen they show as before, with no More button", /\n\.tb-more\{display:flex/.test(css) && /\n\.topbar-right \.tb-menu\{display:none;\}/.test(css));
  t("the open tab is scrolled into view", has('const on=nav.querySelector(".on");if(on)nav.scrollLeft='));
  // The six columns hidden on a phone are the six between the name and the first date.
  const cal = grab("function renderActCal(el){", "\r\n}\r\n", "renderActCal");
  const heads = [...cal.matchAll(/hr1\.appendChild\(h\("th",\{[^\n]*?\},"([^"]+)"\)\);/g)].map(m => m[1]);
  t("a phone hides Type to transport, and nothing else", heads.slice(0, 7).join() === "Activity,Type,Cap,Venue,Sess,Cost,🚌" && /\.actcal \.ac-row>\*:nth-child\(n\+2\):nth-child\(-n\+7\)\{display:none;\}/.test(sm), heads.join());
  t("the dates row isn't one of the rows that rule touches", cal.includes('const hr2=h("tr");') && cal.includes('const hr1=h("tr",{className:"ac-row"});'));
  t("filters fold only on a small screen, and the summary says what is on", cal.includes('matchMedia("(max-width:600px),(max-height:500px)").matches') && cal.includes("}:{})):el;") && cal.includes('"Filter and search · "'));
  t("no filter is left outside the fold", ["_viewBar", "_termBar", "yb"].every(x => cal.includes("_fHost.appendChild(" + x + ")") && !cal.includes("el.appendChild(" + x + ")")) && cal.includes("_fHost.appendChild(_actSearchBox("));
}

function v205Tests() {
  S("v205 — screens open on the current term: the term of the next LEX date");
  const D = [["12/09/2026", "A1"], ["05/12/2026", "A2"], ["09/01/2027", "Sp1"], ["13/03/2027", "Sp2"], ["17/04/2027", "S1"], ["26/06/2027", "S2"]].map(([full, half]) => ({ full, half, label: full }));
  const store = {}, LS = { getItem: k => k in store ? store[k] : null, setItem: (k, v) => { store[k] = String(v); } };
  let now = 20261223;
  const M = new Function("dates", "localStorage", "_todayYmd", [
    grab("function parseDateDmy(", "\r\n}", "parseDateDmy"), grab("function _termOfHalf(", "\r\n", "_termOfHalf"), grab("function sortedDateIndices(){", "\r\n}", "sortedDateIndices"), grab("function nextLexDi(todayYmd){", "\r\n}", "nextLexDi"),
    grab("function _termsPresent(){", "\r\n}", "_termsPresent"), grab("function _currentTermGuess(todayYmd){", "\r\n}", "_currentTermGuess"), grab("function _termQuickGet(){", "\r\n}", "_termQuickGet"), grab("function _termQuickSet(v){", "\r\n", "_termQuickSet")
  ].join("\n") + "\nreturn {_currentTermGuess,_termQuickGet,_termQuickSet};")(D, LS, () => now);
  const g = M._currentTermGuess;
  t("THE ASK: over Christmas it is already Spring", g(20261223) === "Spring" && g(20261206) === "Spring");
  t("on the last Autumn date it is still Autumn", g(20261205) === "Autumn");
  t("after Spring's last date it is Summer, though still March", g(20270320) === "Summer" && g(20270313) === "Spring");
  t("after the last date of the year it stays on Summer", g(20270801) === "Summer");
  store["lex-term-quick"] = "Autumn";
  t("an “Autumn” remembered from before no longer sticks", M._termQuickGet() === "");
  M._termQuickSet("Autumn"); t("a term picked on purpose is remembered for now", M._termQuickGet() === "Autumn");
  now = 20270401; t("…and let go when the term changes", M._termQuickGet() === "");
  t("the Staff Calendar opens on it", has("const _ct=_currentTermGuess();staffCalTerm=_termsPresent.includes(_ct)?_ct:"));
  t("Activities remembers a term the same way", has('_actCalPref("term-in")===_currentTermGuess()?_actCalPref("term"):""') && has('_actCalPref("term",v);_actCalPref("term-in",_currentTermGuess());'));
  t("the Allocation Report opens on the next date's half-term", has('window._arHalf=halves.includes(_nh)?_nh:halves[0];'));
  const sc = grab("function buildStaffCalTab(){", "\r\n  }\r\n", "buildStaffCalTab");
  t("the staff portal's calendar shows one term, in its heading and its rows alike", (sc.match(/_scDis\.forEach\(/g) || []).length === 2 && !sc.includes("sortedDateIndices()") && sc.includes("window._staffCalPortalTerm=_currentTermGuess()"));
  t("…and its totals still cover the whole year", sc.includes("const sumTotal=dates.length;"));
}

function v206Tests() {
  S("v206 — Places are protected: a run moves nobody who has one, and never a past Saturday");
  // Invented pupils. Sp1 = dates 0–2, Sp2 = date 3.
  const D = [["09/01/2027", "Sp1"], ["16/01/2027", "Sp1"], ["23/01/2027", "Sp1"], ["27/02/2027", "Sp2"]].map(([full, half]) => ({ full, label: full, half }));
  const A = () => [{ n: "Golf", cap: 1, di: [0, 1, 2, 3] }, { n: "Chess", cap: 5, di: [0, 1, 2, 3] }, { n: "Art", cap: 5, di: [0, 1, 2, 3] }];
  const ppl = ["ann", "bea", "cat", "dan"].map(x => ({ email: x + "@example.test", yg: "Year 10", forename: x }));
  const e = x => x + "@example.test";
  const fd = (x, min, s1, s2) => ({ email: e(x), timestamp: "01/01/2027 10:0" + min + ":00", s1c1: s1[0] || "", s1c2: s1[1] || "", s1c3: "", s2c1: (s2 || [])[0] || "", s2c2: (s2 || [])[1] || "", s2c3: "" });
  const W = (o) => ENG(Object.assign({ acts: A(), dates: D, pupils: ppl, ao: {}, ado: {}, fd: [fd("ann", 1, ["Golf", "Chess"]), fd("bea", 2, ["Golf", "Art"])] }, o));
  const at = (E, x, half) => (E.res.find(r => r.email === e(x) && r.half === (half || "Sp1")) || {}).alloc || null;

  let E = W(); E.go("all");
  t("a first run places everyone as before", at(E, "ann") === "Golf" && at(E, "bea") === "Art");
  let r = E.go("all");
  t("a second run keeps every place and gives no new ones", r.run.kept === 2 && r.run.placed.length === 0 && at(E, "ann") === "Golf" && at(E, "bea") === "Art");
  t("…and still records who missed Golf, once per pupil", r.wl.Golf && r.wl.Golf.length === 1 && r.wl.Golf[0].email === e("bea") && r.wl.Golf[0].choiceIndex === 0, JSON.stringify(r.wl));
  t("…and why", E.res.find(x => x.email === e("bea") && x.half === "Sp1").whyNot[0].act === "Golf");

  // The fault: an override onto a full activity used to bump whoever was last in the order.
  E = W(); E.go("all"); E.ao.sp1 = { [e("cat")]: "Golf" }; r = E.go("all");
  t("an override onto a full activity moves nobody else: it is one over", at(E, "cat") === "Golf" && at(E, "ann") === "Golf" && r.run.moved.length === 0);
  const old = W({ ao: { sp1: { [e("cat")]: "Golf" } } }); old.go();
  t("…where a run from nothing would have moved Ann (the old behaviour)", at(old, "ann") === "Chess");
  t("the message says nobody was moved", E.summary() === "Nobody was moved.");

  // Late responses fill what is left, even with an earlier time on the form.
  const F = [fd("ann", 1, ["Golf", "Chess"]), fd("bea", 2, ["Golf", "Art"])];
  E = W({ fd: F }); E.go("all"); F.push(fd("dan", 0, ["Golf", "Chess"])); r = E.go("all");
  t("a late response is placed in what is left", at(E, "dan") === "Chess" && at(E, "ann") === "Golf" && r.run.placed.length === 1);
  t("…and the message counts it", E.summary() === "Nobody was moved. 1 pupil given a place.");
  F.splice(0, 2); r = E.go("all");
  t("clearing the responses and pasting only the late ones loses no one's place", at(E, "ann") === "Golf" && at(E, "bea") === "Art" && r.run.kept === 3);

  const P2 = ppl.slice(), F2 = [fd("ann", 1, ["Golf"]), fd("bea", 2, ["Art"])]; E = W({ fd: F2, pupils: P2 }); E.go("all"); F2.shift(); P2.shift(); F2.push(fd("dan", 3, ["Golf"])); E.go("all");
  t("a pupil deleted from the roster gives their place back", at(E, "ann") === null && at(E, "dan") === "Golf");

  // Changed choices.
  const G = [fd("ann", 1, ["Golf"]), fd("bea", 2, ["Art"])];
  E = W({ fd: G }); E.go("all"); G[1].s1c1 = "Chess"; r = E.go("all");
  let row = E.res.find(x => x.email === e("bea") && x.half === "Sp1");
  t("changed choices do not move a pupil; the run names them", at(E, "bea") === "Art" && r.run.changed.length === 1 && r.run.changed[0].email === e("bea"));
  t("…and the place is not counted as one of their choices", row.lvl === 0 && row.st === "KEPT", JSON.stringify([row.lvl, row.st]));
  G[1].s1c1 = ""; G[1].s2c1 = "Art"; E.go("all");
  t("choices moved to the other half-term: the old place goes back", at(E, "bea") === null && at(E, "bea", "Sp2") === "Art");

  // An activity that stops running.
  const acts2 = A(); E = W({ acts: acts2 }); E.go("all"); acts2[2].di = [3]; r = E.go("all");
  t("if their activity no longer runs they are placed again, and the message says so", at(E, "bea") !== "Art" && r.run.moved.length === 1 && /^1 pupil was moved/.test(E.summary()), E.summary());

  // Past Saturdays. Today: 17 January, so two dates have gone.
  E = W({ today: 20270117 }); E.go("all");
  let before = E.plan(["Sp1"], [e("ann")]); E.ao.sp1 = { [e("ann")]: "Chess" }; let n = E.pin(before);
  t("a half-term change after it has started leaves the past dates as they were", n === 2 && E.on(e("ann"), 0) === "Golf" && E.on(e("ann"), 1) === "Golf");
  t("…and changes the rest", E.on(e("ann"), 2) === "Chess");
  t("…sending those entries to the cloud", E.sent.length === 2 && E.sent.every(x => x.email === e("ann") && x.activity === "Golf"));
  E.go("all"); t("…and the re-run that follows adds nothing", E.sent.length === 2 && E.on(e("ann"), 0) === "Golf");
  delete E.ao.sp1[e("ann")]; E.go("all");
  t("clearing it again leaves the past alone too", E.on(e("ann"), 0) === "Golf" && E.on(e("ann"), 1) === "Golf");
  E = W({ today: 20270117, ado: { ["0|" + e("ann")]: "Walk" } }); E.go("all"); before = E.plan(["Sp1"], [e("ann")]); E.ao.sp1 = { [e("ann")]: "Chess" }; E.pin(before);
  t("a date with its own entry keeps that entry", E.ado["0|" + e("ann")] === "Walk" && E.sent.length === 1);
  E = W({ today: 20270117 }); E.go("all"); before = E.plan(["Sp1"], [e("dan")]); E.ao.sp1 = { [e("dan")]: "Art" }; E.pin(before);
  t("a pupil who had nothing on a past date is not written onto its register afterwards", E.on(e("dan"), 0) === null && E.on(e("dan"), 2) === "Art");
  E = W({ today: 20270109 }); E.go("all"); before = E.plan(["Sp1"], [e("ann")]);
  t("the day itself is not past yet", Object.keys(before).length === 0);
  const H = [fd("ann", 1, ["Golf"]), fd("bea", 2, ["Art"])]; E = W({ today: 20270117, fd: H }); E.go("all"); H[0].s1c1 = ""; E.go("all");
  t("once a half-term has started, a place stays even if the choices are taken away", at(E, "ann") === "Golf");

  // Re-allocate everyone.
  const K = [fd("bea", 2, ["Golf", "Art"], ["Golf", "Art"])];
  E = W({ fd: K }); E.go("all"); K.push(fd("ann", 1, ["Golf", "Chess"], ["Golf", "Chess"])); E.go("all");
  t("Ann's form is earlier but came in late: Bea keeps Golf", at(E, "bea") === "Golf" && at(E, "ann") === "Chess");
  const snap = JSON.stringify([E.res, E.ado, E.ao]); let m = E.moves();
  t("the list shows who would move, and changes nothing", JSON.stringify([E.res, E.ado, E.ao]) === snap && m.length === 2 /* not Sp2: having missed Golf in Sp1, Bea is first in line there */ && m.some(x => x.ne === e("ann") && x.half === "Sp1" && x.from === "Chess" && x.to === "Golf" && x.toLvl === 1), JSON.stringify(m));
  E.go("started"); t("going ahead does exactly what the list said", m.every(x => at(E, x.ne.split("@")[0], x.half) === (x.to || null)) && E.moves().length === 0);
  const K2 = [K[0]]; E = W({ fd: K2, today: 20270110 }); E.go("all"); K2.push(K[1]); E.go("all"); m = E.moves();
  t("a half-term that has started is left out of the list", m.length === 2 && m.every(x => x.half === "Sp2"));
  E.go("started"); t("…and out of the run", at(E, "bea") === "Golf" && at(E, "bea", "Sp2") === "Art");
  E = W({ ao: { sp1: { [e("bea")]: "Art" } } }); E.go("all");
  t("overrides are not in the list", !E.moves().some(x => x.ne === e("bea") && x.half === "Sp1"));
  t("no responses: no list", W({ fd: [] }).moves() === null);

  // Wiring.
  t("a run also checks that no other device has changed the places", /"dates","allocres"\]/.test(src));
  t("every way of setting an override keeps the past dates", (src.match(/_keepPast\(_past\)/g) || []).length === 5, String((src.match(/_keepPast\(_past\)/g) || []).length));
  t("only the button with the list re-allocates everyone", (src.match(/runAllocationChecked\(false,true\)/g) || []).length === 1 && grab("function _renderReallocPreview(el){", "\r\n}", "_renderReallocPreview").includes("runAllocationChecked(false,true)"));
  t("the list is checked again before going ahead", has("if(JSON.stringify(now)!==JSON.stringify(pv.moves))"));
  t("the capacity question says nobody else is moved", has("This adds one more; nobody else is moved."));

  t("the per-date warning works for Spring too (it compared SP1 with Sp1)", has('.filter(i=>(dates[i]?.half||"S1")===half);\r\n            const maskingPdos=') && !has("halfKey=half.toUpperCase()"));
  if (!BK) { skip++; console.log("  SKIP  no backup — real-data protection run"); return; }
  const c = x => JSON.parse(JSON.stringify(x));
  const world = today => ENG({ acts: BK.acts, pupils: BK.pupils, dates: BK.dates, fd: c(BK.formData), ao: c(BK.allocOverrides), ado: c(BK.allocDateOverrides), res: c(BK.allocRes || []), today });
  const places = E2 => { const o = {}; E2.res.forEach(x => { if (x.alloc && !x.isOverride && x.st !== "CENTRAL") o[normE(x.email) + "|" + x.half] = x.alloc; }); return o; };
  const normE = x => String(x || "").trim().toLowerCase();
  const B0 = world(20261224), p0 = (B0.go("all"), places(B0)), halves = [...new Set(Object.keys(p0).map(k => k.split("|")[1]))].filter(h => ["Sp1", "Sp2", "A1", "A2", "S1", "S2"].includes(h));
  B0.go("all"); t("real data: running again moves nobody", JSON.stringify(places(B0)) === JSON.stringify(p0), Object.keys(p0).length + " places");
  // Move 40 pupils in turn onto the fullest activity of their half; nobody else may change, past or future.
  const term = B0.go("all").res.filter(x => x.alloc && !x.isOverride && x.st !== "CENTRAL").slice(-40);
  const mid = (() => { const h = term[0].half, ds = BK.dates.filter(d => d.half === h).map(d => { const q = d.full.split("/"); return +(q[2] + q[1] + q[0]); }).sort(); return ds[1] + 1; })();
  let others = 0, pastMoved = 0, tried = 0;
  const all = [...new Set(B0.res.map(x => normE(x.email)))], past = BK.dates.map((_, i) => i).filter(i => { const q = BK.dates[i].full.split("/"); return +(q[2] + q[1] + q[0]) < mid; });
  term.filter((_, i) => i % 4 === 0).forEach(x => {
    const w = world(mid); w.go("all"); const a0 = places(w), was = all.map(z => past.map(di => w.on(z, di)).join("~"));
    const cnt = {}; Object.keys(a0).forEach(k => { if (k.endsWith("|" + x.half)) cnt[a0[k]] = (cnt[a0[k]] || 0) + 1; });
    const to = Object.keys(cnt).filter(k => k !== x.alloc).sort((p1, p2) => cnt[p2] - cnt[p1])[0]; if (!to) return; tried++;
    const pl = w.plan([x.half], [normE(x.email)]), hk = x.half.toLowerCase(); (w.ao[hk] = w.ao[hk] || {})[normE(x.email)] = to; w.pin(pl); w.go("all");
    const a1 = places(w); Object.keys(a0).forEach(k => { if (!k.startsWith(normE(x.email) + "|") && a1[k] !== a0[k]) others++; });
    all.forEach((z, i) => { if (past.map(di => w.on(z, di)).join("~") !== was[i]) pastMoved++; });
  });
  t("real data: overrides onto the fullest activity move nobody else", tried >= 5 && others === 0, tried + " tried, " + others + " others moved");
  t("real data: and no past Saturday changes for anyone", past.length > 0 && pastMoved === 0, past.length + " past dates, " + pastMoved + " pupils changed");
}

function v207Tests() {
  S("v207 — Move a pupil: every Saturday ends up as the box said, and nobody else's changes");
  // Invented. Sp1 = dates 0–3 (3 is a year-group day), Sp2 = 4–5.
  const D = [["09/01/2027", "Sp1"], ["16/01/2027", "Sp1"], ["23/01/2027", "Sp1"], ["06/02/2027", "Sp1"], ["27/02/2027", "Sp2"], ["06/03/2027", "Sp2"]].map(([full, half]) => ({ full, label: full, half }));
  const A = () => [{ n: "Golf", cap: 1, di: [0, 1, 2, 4, 5], yg: "10,11" }, { n: "Chess", cap: 5, di: [0, 1, 2, 3, 4, 5], consentReq: true }, { n: "Art", cap: 5, di: [0, 1] }, { n: "Service", cap: 0, di: [3] }, { n: "Y9 Bikes", cap: 9, di: [0, 1, 2, 3], yg: "9" }];
  const e = x => x + "@example.test", ppl = [["ann", "Year 10"], ["bea", "Year 10"], ["cal", "Year 9"]].map(([x, yg]) => ({ email: e(x), yg, forename: x }));
  const fd = (x, min, c) => ({ email: e(x), timestamp: "01/01/2027 10:0" + min + ":00", s1c1: c, s1c2: "", s1c3: "", s2c1: "", s2c2: "", s2c3: "" });
  const svc = () => ({ ["3|" + e("ann")]: "Service", ["3|" + e("bea")]: "Service", ["0|" + e("cal")]: "Y9 Bikes", ["1|" + e("cal")]: "Y9 Bikes", ["2|" + e("cal")]: "Y9 Bikes", ["3|" + e("cal")]: "Out of school" });
  const W = o => { const w = ENG(Object.assign({ acts: A(), dates: D, pupils: ppl, ao: {}, ado: svc(), fd: [fd("ann", 1, "Golf"), fd("bea", 2, "Chess")] }, o)); w.go("all"); return w; };
  const week = (w, x) => [0, 1, 2, 3, 4, 5].map(i => w.on(e(x), i) || "-").join(" ");
  const go = (w, x, sc, to, tk) => { const p = w.plan2(e(x), sc, to, tk); return [p, w.apply(p)]; };

  let w = W(), [pl, ok] = go(w, "ann", { half: "Sp1" }, "Chess");
  t("a whole half-term move is a half-term override", ok === true && pl.method === "half" && w.ao.sp1[e("ann")] === "Chess" && w.reruns.length === 1);
  t("…and the one-off day keeps its own entry", week(w, "ann") === "Chess Chess Chess Service - -", week(w, "ann"));
  w = W(); [pl, ok] = go(w, "ann", { half: "Sp1" }, "Chess", { 3: true });
  t("ticking that day changes it too, clearing its entry here and in the cloud", week(w, "ann") === "Chess Chess Chess Chess - -" && w.gone.join() === "3|" + e("ann"));
  w = W(); [pl, ok] = go(w, "ann", { half: "Sp1" }, "Art");
  t("an activity that misses a Saturday is saved per date: no blank Saturday", pl.method === "date" && week(w, "ann") === "Art Art Golf Service - -" && !(w.ao.sp1 || {})[e("ann")] && w.reruns.length === 0, week(w, "ann"));
  t("…and the box says what happens on the others", w.notes(w.plan2(e("bea"), { half: "Sp1" }, "Art"), {}).some(n => /^It doesn't run on 23\/01\/2027, 06\/02\/2027: Chess, Service stays/.test(n)));
  w = W(); [pl, ok] = go(w, "ann", { half: "Sp1" }, "Chess", { 1: false });
  t("unticking a Saturday leaves it as it was", pl.method === "date" && week(w, "ann") === "Chess Golf Chess Service - -");
  w = W(); [pl, ok] = go(w, "ann", { di: 1 }, "Chess");
  t("one Saturday is a per-date entry", pl.method === "date" && week(w, "ann") === "Golf Chess Golf Service - -" && Object.keys(w.ado).length === 7);
  w = W(); [pl, ok] = go(w, "ann", { di: 3 }, "Chess");
  t("one Saturday with an entry already: the entry is replaced, no tick needed", pl.move.length === 1 && w.on(e("ann"), 3) === "Chess");
  w = W(); [pl, ok] = go(w, "cal", { half: "Sp1" }, "Chess");
  t("a pupil placed per date throughout stays that way, and out of school is left alone", pl.method === "date" && week(w, "cal") === "Chess Chess Chess Out of school - -", week(w, "cal"));
  w = W(); go(w, "ann", { half: "Sp1" }, "__UNASSIGNED__");
  t("no activity: off every Saturday but the one with its own entry", week(w, "ann") === "- - - Service - -");
  w = W(); go(w, "ann", { half: "Sp1" }, "Out of school", { 3: true });
  t("out of school can be set for the half-term", week(w, "ann") === "Out of school Out of school Out of school Out of school - -");
  w = W(); go(w, "ann", { half: "Sp2" }, "Chess");
  t("a half-term with no place yet", w.ao.sp2[e("ann")] === "Chess" && week(w, "ann") === "Golf Golf Golf Service Chess Chess");

  // Part way through: today is 17 January.
  w = W({ today: 20270117 }); [pl, ok] = go(w, "ann", { half: "Sp1" }, "Chess");
  t("once it has started, past Saturdays are neither offered nor changed", pl.rows.map(r => r.di).join() === "2,3" && week(w, "ann") === "Golf Golf Chess Service - -", week(w, "ann"));
  t("a past Saturday cannot be picked", w.plan2(e("ann"), { di: 0 }, "Chess") === null);
  t("on the day itself it can", W({ today: 20270116 }).plan2(e("ann"), { di: 1 }, "Chess").move.length === 1);

  // Full activities, other pupils, and a second go.
  w = W(); const before = week(w, "ann") + week(w, "cal"); [pl, ok] = go(w, "bea", { half: "Sp1" }, "Golf"); w.go("all");
  t("moving onto a full activity moves nobody off it, re-run included", ok && week(w, "bea") === "Golf Golf Golf Service - -" && week(w, "ann") + week(w, "cal") === before);
  w = W(); pl = w.plan2(e("bea"), { half: "Sp1" }, "Golf"); const N = w.notes(pl, { "Golf|0": 1, "Golf|1": 1, "Golf|2": 0 });
  t("the box says which Saturdays are full", N[0].startsWith("Golf is full on 09/01/2027 (1 of 1), 16/01/2027 (1 of 1).") && !N[0].includes("23/01"), N[0]);
  t("…when it is for another year, and when consent is missing", w.notes(w.plan2(e("cal"), { half: "Sp1" }, "Golf"), {}).includes("Golf is set up for Year 10,11, not Year 9.") && w.notes(w.plan2(e("cal"), { di: 0 }, "Chess"), {}).some(n => /consent/.test(n)));
  t("…and not when it is given", !W({ consent: { [e("cal")]: { Chess: true } } }).notes(W().plan2(e("cal"), { di: 0 }, "Chess"), {}).some(n => /consent/.test(n)));
  w = W({ att: { ["0|Golf|" + e("ann")]: { a: "P", b: "" } } });
  t("…and when that register is already marked", w.notes(w.plan2(e("ann"), { di: 0 }, "Chess"), {}).some(n => /register is already marked for 09\/01\/2027, under Golf/.test(n)));
  w = W(); go(w, "ann", { half: "Sp1" }, "Chess"); pl = w.plan2(e("ann"), { half: "Sp1" }, "Chess");
  t("asking for what they already have changes nothing", pl.move.length === 0 && pl.method === "" && w.apply(pl) === false);
  [pl, ok] = go(w, "ann", { half: "Sp1" }, "Golf");
  t("moving back works, and holds after another run", (w.go("all"), week(w, "ann")) === "Golf Golf Golf Service - -");
  w = W({ ao: { sp1: { ["Ann@Example.test"]: "Art" } } }); go(w, "ann", { half: "Sp1" }, "Chess");
  t("an older override stored with capitals is replaced, not doubled", Object.keys(w.ao.sp1).join() === e("ann"));
  w = W(); pl = w.plan2(e("ann"), { half: "Sp1" }, "Chess"); w.ado["1|" + e("ann")] = "Art";
  t("if something changed since the box was drawn, nothing is saved", w.apply(pl) === false && !(w.ao.sp1 || {})[e("ann")]);
  w = W({ online: true, pendingDel: { ["1|" + e("ann")]: true } }); go(w, "ann", { di: 1 }, "Chess");
  t("a per-date move goes to the cloud, and a delete still waiting for that day is dropped", w.sent.length === 1 && w.sent[0].activity === "Chess" && !w.pendingDel["1|" + e("ann")]);

  t("the button is on every Allocate screen", grab("function renderAlloc(el){", "// v212: the five jobs", "renderAlloc head").includes('onClick:()=>openMovePupil()},"Move a pupil")'));
  t("after changing one pupil the message says nobody else was moved", has("_allocRunSummary(true)") && w.summary(true).startsWith("Nobody else was moved."));

  if (!BK) { skip++; console.log("  SKIP  no backup — real-data moves"); return; }
  const c = x => JSON.parse(JSON.stringify(x)), norm = x => String(x || "").trim().toLowerCase();
  const world = () => ENG({ acts: BK.acts, pupils: BK.pupils, dates: BK.dates, fd: c(BK.formData), ao: c(BK.allocOverrides), ado: c(BK.allocDateOverrides), res: c(BK.allocRes || []), today: 20261224 });
  const hv = BK.dates.some(d => d.half === "Sp1") ? "Sp1" : BK.dates[0].half, dis = BK.dates.map((_, i) => i).filter(i => BK.dates[i].half === hv);
  const R = world(); R.go("all"); const who = BK.pupils.filter((p, i) => p.email && i % 6 === 0).map(p => norm(p.email)), run = BK.acts.filter(a => a.di.some(i => dis.includes(i))).map(a => a.n).concat("Out of school", "__UNASSIGNED__");
  const everyone = BK.pupils.map(p => norm(p.email)).filter(Boolean), grid = () => { const o = {}; everyone.forEach(x => BK.dates.forEach((_, i) => { o[x + "|" + i] = R.on(x, i) || ""; })); return o; };
  let g = grid(), tried = 0, wrong = 0, others = 0; const how = { half: 0, date: 0 };
  who.forEach((x, i) => { const p = R.plan2(x, { half: hv }, run[(i * 7) % run.length]); if (!p || !p.move.length) return; tried++; how[p.method]++;
    R.apply(p); if (p.method === "half") R.go("all"); const n = grid();
    p.rows.forEach(r => { if (norm(n[x + "|" + r.di]) !== norm(r.after)) wrong++; });
    Object.keys(n).forEach(k => { if (n[k] !== g[k] && !k.startsWith(x + "|") && g[k]) others++; if (n[k] !== g[k] && k.startsWith(x + "|") && !p.rows.some(r => k === x + "|" + r.di)) wrong++; }); g = n; });
  t("real data: every Saturday ends up as the box said", tried > 15 && how.half > 0 && how.date > 0 && wrong === 0, tried + " moves (" + how.half + " half-term, " + how.date + " per date), " + wrong + " wrong");
  t("real data: and nobody else loses or changes a place", others === 0, String(others));
}

function v208Tests() {
  S("v208 — How full is it? Every screen counts pupils on the busiest Saturday");
  const D = [["09/01/2027", "Sp1"], ["16/01/2027", "Sp1"], ["23/01/2027", "Sp1"], ["27/02/2027", "Sp2"]].map(([full, half]) => ({ full, label: full, half }));
  const e = x => x + "@example.test", ppl = ["ann", "bea", "cal", "dee"].map(x => ({ email: e(x), yg: "Year 10", forename: x }));
  const acts = () => [{ n: "Golf", cap: 2, di: [0, 1, 2, 3] }, { n: "Service", cap: 2, di: [2] }, { n: "Bikes", cap: 1, di: [0, 1, 2] }];
  const res = (x, a, half) => ({ email: e(x), half: half || "Sp1", alloc: a, st: "1ST", lvl: 1 });
  const W = o => { const w = ENG(Object.assign({ acts: acts(), dates: D, pupils: ppl, ao: {}, ado: {}, fd: [], res: [] }, o)); w.fresh(); return w; };

  let w = W({ ado: { ["2|" + e("ann")]: "Service", ["2|" + e("bea")]: "Service" } });
  t("pupils placed per date count (they counted as nobody)", w.busy("Sp1").Service === 2);
  t("…so a full service day asks before adding one more", w.ifFull("Service", "Sp1", e("cal")) === false && /^Service is full: 2 of 2 on its busiest Saturday\./.test(w.asked[0]), w.asked[0]);
  t("…and going ahead is allowed", W({ confirmOk: true, ado: { ["2|" + e("ann")]: "Service", ["2|" + e("bea")]: "Service" } }).ifFull("Service", "Sp1", e("cal")) === true);
  t("a pupil already there is not counted against themselves", w.ifFull("Service", "Sp1", e("ann")) === true && w.asked.length === 1);
  w = W({ ado: { ["0|" + e("ann")]: "Bikes", ["1|" + e("bea")]: "Bikes", ["2|" + e("cal")]: "Bikes" } });
  t("a carousel of three, one a week, is 1 on the busiest day, not 3", w.busy("Sp1").Bikes === 1);
  w = W({ res: [res("ann", "Golf"), res("bea", "Golf")], ado: { ["0|" + e("ann")]: "Bikes", ["1|" + e("ann")]: "Bikes", ["2|" + e("ann")]: "Bikes" } });
  t("a place nobody uses is not counted as a pupil there", w.busy("Sp1").Golf === 1 && w.ifFull("Golf", "Sp1", e("cal")) === true && w.asked.length === 0);
  t("a duplicate row for one pupil counts once", W({ res: [res("ann", "Golf"), res("ann", "Golf")] }).busy("Sp1").Golf === 1);
  t("half-terms are separate", (() => { const b = W({ res: [res("ann", "Golf"), res("bea", "Golf", "Sp2"), res("cal", "Golf", "Sp2")] }); return b.busy("Sp1").Golf === 1 && b.busy("Sp2").Golf === 2; })());
  const past = { ["0|" + e("ann")]: "Golf", ["0|" + e("bea")]: "Golf", ["1|" + e("ann")]: "Golf" };
  t("before it starts, the busiest of all its Saturdays", W({ ado: past, today: 20270101 }).busy("Sp1").Golf === 2);
  t("part way through, a busy Saturday already gone does not count", W({ ado: past, today: 20270110 }).busy("Sp1").Golf === 1);
  t("once it is over, the busiest it was", W({ ado: past, today: 20270201 }).busy("Sp1").Golf === 2);
  t("an activity with no capacity, or an entry that is no activity, never asks", w.ifFull("Out of school", "Sp1", e("cal")) === true && (() => { const a = acts(); a[0].cap = 0; const b = W({ acts: a, res: [res("ann", "Golf")] }); return b.ifFull("Golf", "Sp1", e("bea")) === true && !b.asked.length; })());

  const left = { ["0|zed@example.test"]: "Golf", ["1|zed@example.test"]: "Golf", ["1|" + e("ann")]: "Golf" }, lv = W({ ado: left, today: 20270110 }).perDay();
  t("a pupil who has left counts on a Saturday they were here for, not on one to come", lv["Golf|0"] === 1 && lv["Golf|1"] === 1);

  t("…and the Allocation Report counts them the same way", (() => { const q = W({ res: [res("zed", "Golf")], today: 20270110 }).onDates([0, 1]); return q["0|Golf"] === 1 && !q["1|Golf"]; })());
  t("cancelling the per-date warning puts the dropdown back", has('Continue?")){e.target.value="";return;}   // v208: it went on'));

  const ro = grab("function renderAllocResults(", "\r\n}\r\n", "renderAllocResults"), wl = grab("function renderWaitingLists(el){", "\r\n}\r\n", "renderWaitingLists");
  t("Results & Overrides and Waiting Lists both use it, and both ask", [ro, wl].every(x => x.includes("busiestDayCounts(") && x.includes("confirmIfFull(") && !x.includes("_seenCap")));
  t("Activities' capacity table and Move a pupil use the same count", has("const abah=busiestDayCounts(half);") && has('["alloc","Busiest day"]') && has("counts=getCountPerActDate();   // v208"));
  t("Venues shows that Saturday's pupils", has("const countByActDate=getCountPerActDate();   // v208: that Saturday's pupils") && src.split('const allocHere=countByActDate[a.n+"|"+di]||0;').length === 3);
  t("nothing counts 'anyone there once in the half-term' any more, or only Summer", !has("getAllocByActHalf") && !has('allocByActHalf[a.n+"|S1"]'));

  if (!BK) { skip++; console.log("  SKIP  no backup — real-data counts"); return; }
  const c = x => JSON.parse(JSON.stringify(x)), R = ENG({ acts: BK.acts, pupils: BK.pupils, dates: BK.dates, fd: c(BK.formData), ao: c(BK.allocOverrides), ado: c(BK.allocDateOverrides), res: c(BK.allocRes || []), today: 20261224 });
  R.fresh(); const all = BK.dates.map((_, i) => i), P = R.perDay(), Q = R.onDates(all), nm = x => String(x || "").trim().toLowerCase(), hand = {};
  BK.pupils.forEach(p => { const x = nm(p.email); if (x) all.forEach(i => { const v = R.on(x, i); if (v) hand[v + "|" + i] = (hand[v + "|" + i] || 0) + 1; }); });
  const flip = k => { const i = k.lastIndexOf("|"); return k.slice(i + 1) + "|" + k.slice(0, i); }, ahead = k => { const q = BK.dates[+k.slice(k.lastIndexOf("|") + 1)].full.split("/"); return +(q[2] + q[1] + q[0]) >= 20261224; };
  const keys = Object.keys(Object.assign({}, P, hand)), off = keys.filter(ahead).filter(k => P[k] !== hand[k] || P[k] !== Q[flip(k)]);
  t("real data: on every Saturday to come the shared count, the Allocation Report's and a count by hand agree", keys.length > 50 && off.length === 0, keys.filter(ahead).length + " activity-days, " + off.length + " differ");
  t("real data: past Saturdays never show fewer than the roster's own", keys.every(k => ahead(k) || (P[k] || 0) >= (hand[k] || 0)));
}

function v209Tests() {
  S("v209 — Undo: that pupil exactly as they were, and nobody else touched");
  const D = [["09/01/2027", "Sp1"], ["16/01/2027", "Sp1"], ["23/01/2027", "Sp1"], ["06/02/2027", "Sp1"], ["27/02/2027", "Sp2"]].map(([full, half]) => ({ full, label: full, half }));
  const e = x => x + "@example.test", ppl = ["ann", "bea", "cal"].map(x => ({ email: e(x), yg: "Year 10", forename: x }));
  const A = () => [{ n: "Golf", cap: 1, di: [0, 1, 2, 4] }, { n: "Chess", cap: 5, di: [0, 1, 2, 3, 4] }, { n: "Art", cap: 5, di: [0, 1, 2] }, { n: "Service", cap: 9, di: [3] }];
  const fd = (x, m, c) => ({ email: e(x), timestamp: "01/01/2027 10:0" + m + ":00", s1c1: c[0] || "", s1c2: c[1] || "", s1c3: "", s2c1: "", s2c2: "", s2c3: "" });
  const W = o => { const w = ENG(Object.assign({ acts: A(), dates: D, pupils: ppl.slice(), ao: {}, ado: { ["3|" + e("ann")]: "Service" }, fd: [fd("ann", 1, ["Golf"]), fd("bea", 2, ["Golf", "Art"])] }, o)); w.go("all"); w.fresh(); return w; };
  const week = (w, x) => [0, 1, 2, 3, 4].map(i => w.on(e(x), i) || "-").join(" "), core = (w, x) => { const s = w.state(e(x)); return JSON.stringify([s.ent, s.ovr, s.why, s.rows.map(r => [r.half, r.alloc, r.lvl, r.st, !!r.isOverride]).sort()]); };   // row order means nothing
  const move = (w, x, sc, to, tk) => w.apply(w.plan2(e(x), sc, to, tk));

  let w = W(), was = core(w, "ann"); move(w, "ann", { half: "Sp1" }, "Chess", { 3: true }); w.go("all");
  t("a half-term move, the re-run after it, then undo: back exactly, one-off entry and engine place included", w.undos.length === 1 && /back as they were/.test(w.undo(w.undos[0])) && core(w, "ann") === was && w.undos.length === 0, core(w, "ann"));
  w.go("all"); t("…and still after another run", core(w, "ann") === was && week(w, "ann") === "Golf Golf Golf Service -");
  w = W(); was = core(w, "ann"); move(w, "ann", { half: "Sp1" }, "Chess"); w.undo(w.undos[0]); w.go("all");
  t("undone before the re-run has happened: the same", core(w, "ann") === was);
  w = W(); was = core(w, "ann"); move(w, "ann", { di: 1 }, "Chess"); w.undo(w.undos[0]);
  t("one Saturday: its entry comes off, here and in the cloud", core(w, "ann") === was && w.gone.includes("1|" + e("ann")));
  w = W({ online: true }); move(w, "ann", { di: 3 }, "Chess"); w.undo(w.undos[0]);
  t("an entry that was replaced is written back to the cloud", w.on(e("ann"), 3) === "Service" && w.sent.length === 2 && w.sent[1].activity === "Service");

  // Someone took the place in between.
  w = W({ fd: [fd("ann", 1, ["Golf"])] }); move(w, "ann", { half: "Sp1" }, "Chess"); w.go("all");
  w.ao.sp1[e("bea")] = "Golf"; w.go("all"); let msg = w.undo(w.undos[0]); w.go("all");
  t("a place since given to someone else stays theirs, and the message says it is one over", week(w, "ann").startsWith("Golf Golf Golf") && week(w, "bea").startsWith("Golf Golf Golf") && /Golf now has 2 for 1 on 09\/01\/2027/.test(msg), msg);

  // Changed again since.
  w = W(); was = core(w, "ann"); move(w, "ann", { half: "Sp1" }, "Chess"); w.go("all"); move(w, "ann", { di: 1 }, "Art"); const first = w.undos[1], mid = core(w, "ann");
  t("an earlier change cannot be undone over a later one", w.canUndo(first) === false && w.undo(first) === null && core(w, "ann") === mid);
  w.undo(w.undos[0]); t("…but undoing the later one first makes it possible", w.canUndo(first) && !!w.undo(first) && core(w, "ann") === was);
  w = W(); move(w, "ann", { half: "Sp1" }, "Chess"); w.ado["0|" + e("ann")] = "Art";
  t("nor over a change that arrived from another device", w.undo(w.undos[0]) === null && w.on(e("ann"), 0) === "Art");
  w = W(); move(w, "ann", { half: "Sp1" }, "Chess"); move(w, "bea", { di: 0 }, "Chess");
  t("a change to a different pupil makes no difference", w.canUndo(w.undos[1]) === true);

  // Reasons, clearing, capitals.
  w = W({ ao: { sp1: { ["Ann@Example.test"]: "Art" } } }); w.setAllocOverrideReason("Sp1", e("ann"), "missed"); move(w, "ann", { half: "Sp1" }, "Chess"); w.undo(w.undos[0]);
  t("an override that was replaced comes back with its reason", w.ao.sp1[e("ann")] === "Art" && Object.keys(w.ao.sp1).length === 1 && w.allocOverrideReason("Sp1", e("ann")) === "missed");
  w = W({ ao: { sp1: { [e("ann")]: "Art" } } }); w.clearHalfOverride("Sp1", e("ann")); w.go("all"); const cl = w.undos.length;
  w.undo(w.undos[0]); w.go("all"); t("clearing an override can be undone", cl === 1 && w.ao.sp1[e("ann")] === "Art" && week(w, "ann") === "Art Art Art Service -");

  // Past Saturdays. Changed on 10 January, undone on the 17th.
  t("a Saturday that has gone by since keeps what they did on it", later() === "Golf Chess Golf Service -", later());
  function later() { const box = { acts: A(), dates: D, pupils: ppl.slice(), ao: {}, ado: { ["3|" + e("ann")]: "Service" }, fd: [fd("ann", 1, ["Golf"])], today: 20270110 }; const x = ENG(box); x.go("all"); x.fresh(); move(x, "ann", { half: "Sp1" }, "Chess"); x.go("all"); box.today = 20270117; x.undo(x.undos[0]); x.go("all"); return week(x, "ann"); }

  const bx = { acts: A(), dates: D, pupils: ppl.slice(), ao: {}, ado: {}, fd: [fd("ann", 1, ["Golf"])], today: 20270110 }, pw = ENG(bx); pw.go("all"); pw.fresh();
  move(pw, "ann", { di: 1 }, "Chess"); bx.today = 20270117; const pm = pw.undo(pw.undos[0]);
  t("undoing a change to a Saturday now gone leaves the record of it, and says so", pw.on(e("ann"), 1) === "Chess" && /gone by stay as they are/.test(pm), pm);

  w = W(); for (let i = 0; i < 12; i++) move(w, "ann", { di: 0 }, i % 2 ? "Golf" : "Chess");
  t("the last ten are kept", w.undos.length === 10);
  w = W(); w.note(e("ann"), "nothing", w.state(e("ann"))); t("a change that changed nothing is not listed", w.undos.length === 0);
  w = W(); move(w, "ann", { half: "Sp1" }, "Chess"); t("the list says what changed", w.undos[0].what === "Golf → Chess, Sp1, 3 Saturdays", w.undos[0].what);
  t("the log now says what each Saturday was before", w.actions.some(a => /was Golf/.test(a)));
  t("every way of changing one pupil can be undone", (src.match(/_noteUndo\(/g) || []).length === 7, String((src.match(/_noteUndo\(/g) || []).length));

  if (!BK) { skip++; console.log("  SKIP  no backup — real-data undo"); return; }
  const c = x => JSON.parse(JSON.stringify(x)), nm = x => String(x || "").trim().toLowerCase();
  const R = ENG({ acts: BK.acts, pupils: BK.pupils, dates: BK.dates, fd: c(BK.formData), ao: c(BK.allocOverrides), ado: c(BK.allocDateOverrides), res: c(BK.allocRes || []), today: 20261224 });
  R.go("all"); R.fresh(); const all = BK.pupils.map(p => nm(p.email)).filter(Boolean), grid = () => all.map(x => BK.dates.map((_, i) => R.on(x, i) || "").join("~"));
  const hv = BK.dates.some(d => d.half === "Sp1") ? "Sp1" : BK.dates[0].half, run = BK.acts.filter(a => a.di.some(i => BK.dates[i].half === hv)).map(a => a.n).concat("Out of school", "__UNASSIGNED__");
  let tried = 0, bad = 0, others = 0; const g0 = grid();
  all.filter((_, i) => i % 7 === 0).forEach((x, i) => { const st = R.state(x), sg = JSON.stringify([st.ent, st.ovr, st.why, st.rows.map(r => [r.half, r.alloc])]), p = R.plan2(x, { half: hv }, run[(i * 5) % run.length]); if (!p || !R.apply(p)) return; tried++;
    if (p.method === "half") R.go("all"); if (!R.undo(R.undos[0])) bad++; if (p.method === "half") R.go("all");
    const s2 = R.state(x); if (JSON.stringify([s2.ent, s2.ovr, s2.why, s2.rows.map(r => [r.half, r.alloc])]) !== sg) bad++; });
  // A pupil with no place may have been given the one freed before the undo: they keep it, by design.
  let gained = 0; grid().forEach((v, i) => { const a = g0[i].split("~"), b = v.split("~"); if (a.some((x, j) => x && x !== b[j])) others++; else if (v !== g0[i]) gained++; });
  t("real data: change, re-run, undo, re-run leaves the pupil exactly as before", tried > 15 && bad === 0, tried + " tried, " + bad + " different");
  t("real data: and nobody who had a place lost or changed it", others === 0 && gained <= 2, others + " changed, " + gained + " without a place given a freed one");
}

function v210Tests() {
  S("v210 — A pupil who has left: Saturdays to come are cleared, the ones gone by are kept");
  const D = [["12/12/2026", "A2"], ["09/01/2027", "Sp1"], ["16/01/2027", "Sp1"], ["23/01/2027", "Sp1"], ["27/02/2027", "Sp2"]].map(([full, half]) => ({ full, label: full, half }));
  const e = x => x + "@example.test", P = x => ({ email: e(x), yg: "Year 10", forename: x });
  const A = () => [{ n: "Golf", cap: 5, di: [0, 1, 2, 3, 4] }, { n: "Chess", cap: 5, di: [0, 1, 2, 3, 4] }, { n: "Art", cap: 5, di: [0, 1, 2, 3, 4] }];
  const fd = x => ({ email: e(x), timestamp: "01/01/2027 10:00:00", s1c1: "Golf", s1c2: "", s1c3: "", s2c1: "Golf", s2c2: "", s2c3: "" }), row = (x, half, a) => ({ email: e(x), half, alloc: a, st: "1ST", lvl: 1 });
  // zed has left: engine places in all three half-terms, an override in one, entries on two dates.
  const W = o => ENG(Object.assign({ acts: A(), dates: D, pupils: [P("ann")], fd: [fd("ann"), fd("zed")], res: [row("zed", "A2", "Golf"), row("zed", "Sp1", "Golf"), row("zed", "Sp2", "Golf"), row("ann", "Sp1", "Golf")],
    ao: { _term: "Spring", sp1: { [e("zed")]: "Chess" } }, ado: { ["1|" + e("zed")]: "Art", ["4|" + e("zed")]: "Art", ["4|" + e("ann")]: "Art" }, today: 20270117, online: true }, o));
  const week = (w, x) => { w.fresh(); return [0, 1, 2, 3, 4].map(i => w.on(e(x), i) || "-").join(" "); };

  let w = W(); const ann = week(w, "ann");
  t("set-up: zed on 17 January", week(w, "zed") === "Golf Art Chess Chess Art");
  const L = w.left();
  t("the list names only those who have left, and only Saturdays to come", L.length === 1 && L[0].ne === e("zed") && L[0].on.map(x => x.di + x.act).join() === "3Chess,4Art" && L[0].forms === true);
  w.setAllocOverrideReason("Sp1", e("zed"), "missed"); const reasonWas = !!w.ao._reason.sp1[e("zed")];
  t("clearing says how many places went", w.clearLeft([e("zed")]) === 2);
  t("gone from every Saturday to come; each one gone by is as it was", week(w, "zed") === "Golf Art Chess - -", week(w, "zed"));
  t("nobody else changes", week(w, "ann") === ann && w.forms.length === 1);
  t("no half-term place, override, reason or form choice is left to bring them back", !w.res.some(r => r.email === e("zed") && r.half !== "A2") && !(e("zed") in w.ao.sp1) && reasonWas && !w.ao._reason.sp1[e("zed")] && !w.forms.some(f => f.email === e("zed")));
  t("the finished half-term is not rewritten", w.res.some(r => r.email === e("zed") && r.half === "A2") && !(("0|" + e("zed")) in w.ado));
  t("the cloud is told: one entry off, and the kept Saturday written down", w.gone.join() === "4|" + e("zed") && w.sent.length === 1 && w.sent[0].di === 2 && w.sent[0].activity === "Chess", JSON.stringify([w.gone, w.sent]));
  w.go("all"); t("the same after the allocation is run again", week(w, "zed") === "Golf Art Chess - -" && w.left().length === 0);
  t("they are off the list, and a second clear does nothing", w.clearLeft([e("zed")]) === 0 && week(w, "zed") === "Golf Art Chess - -");

  w = W(); t("a pupil still on the roster is never cleared, even if asked (two records, one deleted)", w.clearLeft([e("ann"), "Ann@Example.test"]) === 0 && week(w, "ann") === ann && w.forms.length === 2);
  w = W({ pupils: [P("ann"), Object.assign(P("zoe"), { altEmails: [e("zed")] })] });
  t("nor is an address that is somebody's other email", w.left().length === 0 && w.clearLeft([e("zed")]) === 0);
  w = W({ pupils: [] }); t("blank addresses are ignored", w.clearLeft(["", null, undefined]) === 0);
  w = W({ today: 20270123, att: { ["3|Chess|" + e("zed")]: { a: "present", b: "" } } });
  t("today is kept once a register has been marked for them", w.clearLeft([e("zed")]) === 1 && week(w, "zed") === "Golf Art Chess Chess -", week(w, "zed"));
  w = W({ today: 20270123 }); w.clearLeft([e("zed")]); t("…and cleared if it has not", week(w, "zed") === "Golf Art Chess - -");
  w = W({ ao: { _term: "Spring", sp1: { "Zed@Example.test": "Chess" } } }); w.clearLeft(["ZED@example.test"]); t("capitals make no difference", !Object.keys(w.ao.sp1).length && w.left().length === 0);
  w = W({ ado: { ["3|" + e("zed")]: "__UNASSIGNED__" }, res: [], ao: {} }); t("marked unassigned is not a place, so not listed", w.left().length === 0);

  t("removing a pupil clears what is to come", has("pupils.splice(pidx,1);clearFutureEntries([p.email]);rememberLeavers([p]);saveAll();"));
  const im = src.slice(src.indexOf("function doPupilImport("), src.indexOf("function doPupilImport(") + 9000);
  t("a full import offers to, only for the pupils it removed", /leaversWithEntries\(\)\.filter\(l=>leftNow\.some\(/.test(im) && im.indexOf("clearFutureEntries(leftOn") > im.indexOf("pupils=[...existingPupilMap.values()];rememberLeavers(leftNow);"));
  t("deleting everything is left to the health check alone, and it says so", (src.match(/cleanupPupilAllocations\(/g) || []).length === 2 && has('"Remove every trace"));') && !has("Remove all orphan references"));

  if (!BK) { skip++; console.log("  SKIP  no backup — real leavers"); return; }
  const c = x => JSON.parse(JSON.stringify(x)), nm = x => String(x || "").trim().toLowerCase();
  const R = ENG({ acts: BK.acts, pupils: BK.pupils, dates: BK.dates, fd: c(BK.formData), ao: c(BK.allocOverrides), ado: c(BK.allocDateOverrides), res: c(BK.allocRes || []), att: c(BK.attendance || {}), today: 20261224, online: true });
  R.fresh(); const on = new Set(BK.pupils.map(p => nm(p.email))), every = [...new Set(Object.keys(BK.allocDateOverrides).map(k => nm(k.slice(k.indexOf("|") + 1))).concat((BK.allocRes || []).map(r => nm(r.email)), [...on]))].filter(Boolean);
  const past = i => { const q = BK.dates[i].full.split("/"); return +(q[2] + q[1] + q[0]) < 20261224; }, snap = f => JSON.stringify(every.map(x => BK.dates.map((_, i) => f(x, i) ? R.on(x, i) || "" : 0)));
  const b1 = snap((x, i) => past(i)), b2 = snap((x, i) => !past(i) && on.has(x)), at = JSON.stringify(R.att), real = R.left(), n = real.reduce((q, l) => q + l.on.length, 0);
  const did = R.clearLeft(real.map(l => l.ne)); R.fresh();
  t("real data: every leaver's Saturdays to come are cleared", did === n && R.left().length === 0, real.length + " pupils, " + n + " places");
  t("real data: every autumn Saturday, for everyone, is unchanged, and so are the registers", snap((x, i) => past(i)) === b1 && JSON.stringify(R.att) === at);
  t("real data: nobody on the roster changes", snap((x, i) => !past(i) && on.has(x)) === b2);
}

async function v211Tests() {
  S("v211 — Pupils who have left keep their name on past registers, and nothing more");
  const D = [["12/12/2026", "A2"], ["09/01/2027", "Sp1"], ["16/01/2027", "Sp1"]].map(([full, half]) => ({ full, label: full, half }));
  const e = x => x + "@example.test", P = (x, o) => Object.assign({ email: e(x), yg: "Year 10", forename: x, pref: "", surname: "Sample" + x, house: "K", tutor: "ZZZ", status: "Boarder", med: "private", diet: "private", contacts: [{ email: "x@y.test" }] }, o);
  const W = o => { const w = ENG(Object.assign({ acts: [{ n: "Golf", cap: 5, di: [0, 1, 2] }], dates: D, pupils: [P("ann")], fd: [], res: [], ao: {}, today: 20270110,
    ado: { ["0|" + e("ann")]: "Golf", ["0|" + e("zed")]: "Golf", ["2|" + e("zed")]: "Golf" }, att: { ["0|Golf|" + e("zed")]: { a: "present", b: "" }, ["0|Golf|" + e("yan")]: { a: "", b: "" }, ["0|Go|lf|" + e("xia")]: "present" } }, o)); w.fresh(); return w; };

  let w = W(); w.remember([P("Zed", { email: "Zed@Example.test" })]);
  t("name, year, house and tutor are kept, and nothing medical or about parents", JSON.stringify(Object.keys(w.leavers[e("zed")]).sort()) === '["forename","house","pref","surname","tutor","yg"]' && w.leavers[e("zed")].surname === "SampleZed");
  t("they can be found by name, marked Left", w.find("ZED@example.test").status === "Left" && w.find(e("zed")).hasLeft === true && w.find(e("ann")).status === "Boarder");
  t("…but are still not on the roster, so are never given a place", w.roster(e("zed")) === null);
  t("a past register names them", w.onDate("Golf", 0).map(p => p.name).sort().join() === "Zed SampleZed,ann Sampleann", w.onDate("Golf", 0).map(p => p.name).join());
  t("the whole-school list has them on a Saturday gone by, not one to come", w.leftOn([0]).length === 1 && w.leftOn([2]).length === 0 && w.leftOn([0])[0].email === e("zed"));
  t("the counts do not change", JSON.stringify(w.perDay()) === JSON.stringify(W().perDay()));
  t("they are still on the list to be cleared, by name", w.left().length === 1 && w.label(e("zed")) === "Zed SampleZed (" + e("zed") + ")" && w.label("q@example.test") === "q@example.test");
  t("an address like a built-in word finds nobody", w.find("constructor") === null && w.find("") === null);

  w = W(); w.remember([P("ann"), P("wes", { email: "" }), P("vic", { email: "*" }), { email: e("una") }]);
  t("not kept: someone still on the roster (a duplicate deleted), no email, or no name", Object.keys(w.leavers).length === 0);
  w = W({ leavers: { [e("ann")]: { surname: "Old" }, [e("zed")]: { surname: "Zee" } } }); w.remember([]);
  t("someone who comes back is dropped from the list", Object.keys(w.leavers).join() === e("zed") && w.emptied.length === 0);
  w = W({ leavers: { [e("ann")]: { surname: "Old" } } }); w.remember([]); t("…and when that empties it, the save is allowed through", w.emptied.join() === "leavers");

  w = W(); t("without a name: anyone allocated or marked, but not a blank mark", w.unnamed().sort().join() === [e("xia"), e("zed")].join(), w.unnamed().join());
  t("an old backup names only those people", w.nameFrom([P("zed"), P("ann"), P("nobody"), null]) === 1 && Object.keys(w.leavers).join() === e("zed") && w.unnamed().join() === e("xia"));
  t("…one without them, or without pupils, changes nothing", w.nameFrom([P("ann")]) === 0 && w.nameFrom(undefined) === 0 && Object.keys(w.leavers).length === 1);
  w = W({ pupils: [P("ann", { altEmails: [e("zed"), e("xia")] })] }); t("somebody's other email is not a person who has left", w.unnamed().length === 0);

  // Every way off the roster, and every place it must be saved.
  t("the cross, incomplete records, a full import and Clear All all keep the name", (src.match(/rememberLeavers\(/g) || []).length === 7);
  const engine = grab("function runAllocEngineV12(keep,dry){", "\r\n}\r\n", "engine");
  t("the allocation engine, counts and clean-up never look at leavers", !/findPupilOrLeaver|leavers/.test(engine) && !/OrLeaver/.test(grab("function _countsOnDate(", "\r\n", "_countsOnDate")) && !/OrLeaver/.test(grab("function clearFutureEntries(", "\r\n}", "clearFutureEntries")));
  t("saved, loaded, backed up and restored with everything else", has('_loadKey("leavers"') && has('_lsSet("lex12-leavers"') && has("acts,staff,sa,pupils,leavers,dates,priorYTD,") && has("leavers=data.leavers;") && has('["leavers",!!(data.leavers'));
  t("the staff register, its attendance grid and the staff lists use the name", (src.match(/findPupilOrLeaver\(/g) || []).length === 11, String((src.match(/findPupilOrLeaver\(/g) || []).length));

  // Through the real sync code. The cloud has never heard of this list.
  const Z = { surname: "Zee" }, Y = { surname: "Wye" }, srv = mkServer({ acts: ACTS0 });
  const open1 = async () => { const x = mkClient(srv, mkLS()); x.loadLocalOnly({}); await x.load(); return x; };   // as LEX starts: baseline first, then the cloud
  const a = await open1(), b = await open1();
  const n0 = srv.log.length; await b.push(); t("until someone leaves, nothing is written", srv.log.slice(n0).every(l => l.startsWith("GET")));
  a.leavers = { [e("zed")]: Z }; await a.push();
  t("the first name kept reaches the cloud", JSON.stringify(srv.get("leavers")) === JSON.stringify({ [e("zed")]: Z }));
  b.leavers = { [e("yan")]: Y }; await b.push(); await a.load();
  t("two devices each removing someone: both names are kept", Object.keys(srv.get("leavers")).sort().join() === [e("yan"), e("zed")].join() && Object.keys(a.leavers).length === 2);
  const c = await open1(); t("a device opened later has them", Object.keys(c.leavers).length === 2);
  c.leavers = {}; await c.push(); t("an empty list never overwrites a full one by accident", Object.keys(srv.get("leavers")).length === 2);

  if (!BK) { skip++; console.log("  SKIP  no backup — real leavers' names"); return; }
  const cl = x => JSON.parse(JSON.stringify(x)), R = ENG({ acts: BK.acts, pupils: BK.pupils.slice(3), dates: BK.dates, fd: cl(BK.formData), ao: cl(BK.allocOverrides), ado: cl(BK.allocDateOverrides), res: cl(BK.allocRes || []), att: cl(BK.attendance || {}), today: 20261224 });
  R.fresh(); const u0 = R.unnamed().length, c0 = JSON.stringify(R.perDay()), got = R.nameFrom(BK.pupils); R.fresh();
  t("real data: three pupils taken off are named again from the backup, and no count moves", got >= 1 && got <= 3 && R.unnamed().length === u0 - got && JSON.stringify(R.perDay()) === c0, got + " named of " + u0);
}

function v212Tests() {
  S("v212 — Allocation in five steps; every download in one place");
  const D = [["12/12/2026", "A2"], ["09/01/2027", "Sp1"], ["16/01/2027", "Sp1"], ["27/02/2027", "Sp2"]].map(([full, half]) => ({ full, label: "Sat " + full.slice(0, 5), half }));
  const e = x => x + "@example.test", P = (x, o) => Object.assign({ email: e(x), yg: "Year 10", forename: x, surname: "Zz" + x, house: "G", tutor: "TU" }, o);
  const A = [{ n: "Golf", cap: 5, di: [0, 1, 2, 3] }, { n: "Chess", cap: 5, di: [1, 2, 3] }, { n: "Art", cap: 5, di: [3] }, { n: "Prep", cap: 5, di: [1] }];
  const F = (x, c, d) => ({ email: e(x), timestamp: "01/01/2027 10:00:00", house: "G", s1c1: c[0] || "", s1c2: c[1] || "", s1c3: c[2] || "", s2c1: (d || [])[0] || "", s2c2: (d || [])[1] || "", s2c3: "" });
  const R = (x, half, a) => ({ email: e(x), half, alloc: a, st: "1ST", lvl: 1 });
  const W = o => ENG(Object.assign({ acts: A, dates: D, ao: { _term: "Spring" }, today: 20270101,
    pupils: [P("ann"), P("bob"), P("cat"), P("dan", { yg: "Year 9" }), P("eve")],
    fd: [F("ann", ["Golf", "Chess"], ["Art"]), F("bob", ["Chess", "Golf"], ["Art"]), F("cat", ["Golf"], [])],
    res: [R("ann", "Sp1", "Golf"), R("ann", "Sp2", "Art"), R("bob", "Sp1", "Golf"), R("bob", "Sp2", "Chess"), R("cat", "Sp1", null)] }, o));

  // ── the steps ──
  let w = W();
  t("each step says how it stands", JSON.stringify(w.S.notes()) === JSON.stringify({ paste: "3 responses", check: "All clear", run: "1 without a place" }), JSON.stringify(w.S.notes()));
  t("…with nothing uploaded, and before a run", W({ fd: [] }).S.notes().paste === "Nothing yet" && W({ res: [] }).S.notes().run === "Not run yet");
  t("…last term's results are not this term's run", W({ res: [R("ann", "A2", "Golf")] }).S.notes().run === "Not run yet");
  t("without a place: a half they didn't choose for doesn't count, one they did does", w.S.noPlace().join() === e("cat"));
  t("…and a place given by hand, or Saturday by Saturday, counts as one", !W({ ao: { _term: "Spring", sp1: { [e("cat")]: "Chess" } } }).S.noPlace().length && !W({ ado: { ["1|" + e("cat")]: "Chess" } }).S.noPlace().length);
  w = W({ fd: [F("ann", ["Golf ", "Gollf"], ["Chess (additional charge)"]), F("nobody", ["Golf"], [])] });
  t("Check counts wrong names and responses with no pupil, but not a name with its charge note", w.S.names().join() === "Gollf" && w.S.notes().check === "2 to fix", w.S.names().join("|"));

  // ── who still has to choose ──
  w = W({ ado: { ["1|" + e("dan")]: "Golf", ["2|" + e("dan")]: "Golf", ["3|" + e("dan")]: "Golf", ["1|" + e("eve")]: "Golf", ["2|" + e("eve")]: "Golf" } });
  let m = w.S.missing();
  t("a pupil placed on every Saturday isn't chased; one placed in one half still is, and it says which", m.length === 1 && m[0].email === e("eve") && m[0]._partialCover === "Sp1");
  t("a half-term override excuses them", !W({ pupils: [P("eve")], fd: [], ao: { _term: "Spring", sp2: { ["Eve@Example.test"]: "Golf" } } }).S.missing().length);

  // ── the files ──
  w = W({ ado: { ["2|" + e("ann")]: "Out of school" } });
  const L = [P("ann"), P("cat")], sat = w.S.sat(L, [1, 2, 3]);
  t("by Saturday: what they are really doing, blank where there is nothing", sat[1].slice(5).join("|") === e("ann") + "|Golf|Out of school|Art" && sat[2].slice(5).join("|") === e("cat") + "|||", sat[1].join("|"));
  t("…headed so that Upload can read it back", /e-?mail/i.test(sat[0][5]) && sat[0].findIndex(x => /e-?mail/i.test(x)) === 5 && sat[0][6] === "Sat 09/01");
  const ch = w.S.choice([P("ann"), P("bob"), P("cat"), P("dan")]), got = i => [ch[i][10], ch[i][15]];
  t("choices: which one they got", got(1)[0] === "1st choice" && got(2)[0] === "2nd choice" && got(2)[1] === "Not one of their choices" && got(3)[0] === "No place", JSON.stringify([got(1), got(2), got(3)]));
  t("…someone who didn't choose is blank, or says so if they are placed", got(4).join("") === "" && W({ ao: { _term: "Spring", sp1: { [e("dan")]: "Golf" } } }).S.choice([P("dan")])[1][10] === "Didn't choose");
  const at = W({ att: { ["1|Golf|" + e("ann")]: { a: "present", b: "absent" }, ["1|Chess|" + e("ann")]: { a: "late" } } }).S.att([P("ann")], [1, 2]);
  t("attendance: the marks for the activity they are on, both sessions", at[1].slice(5).join("|") === "present|absent||" && at[0].length === 9, at[1].join("|"));
  const lt = w.S.letter([{ ne: e("ann"), surname: "S", forename: "F", yearGroup: "Year 10", house: "G", tutor: "T" }], [1], () => "");
  t("letter: a pupil with no parent contact is counted", lt.noContact === 1 && lt.rows.length === 2 && lt.rows[1].length === lt.rows[0].length);
  const rs = W({ fd: [Object.assign(F("ann", ["Golf"], ["Art"]), { submittedEmail: "parent@example.test" })] }).S.resp();
  t("responses: six choice columns, under the address it was sent from", rs[0].length === 9 && rs[1].join("|") === "01/01/2027 10:00:00|parent@example.test|G|Golf|||Art||");
  t("registers: what runs that day, plus Out of school, never Prep or an activity that isn't on", w.S.regs(2).join() === "Chess,Golf,Out of school" && w.S.regs(1).join() === "Chess,Golf");
  t("a comma, a quote or a new line in a name can't break a file", w.S.cell('a,"b"') === '"a,""b"""' && w.S.cell("a\nb") === '"a\nb"' && w.S.cell(null) === "" && w.S.cell(0) === "0");

  // ── nothing lost in the move ──
  const page = a => grab("function " + a + "(el){", "\r\n}", a);
  const all = page("renderAllocCheck") + page("renderAllocResults") + page("renderAllocPaste");
  t("every tool from the old page still has a home", ["renderUnmatchedResponses", "renderNameFixes", "renderMoveChoices", "renderResponsesTable", "renderBulkAssign", "renderSubGroupSplitter"].every(f => all.includes(f + "(el)") && src.split("function " + f + "(el){").length === 2));
  t("whole-year-group changes start with only the Saturdays to come ticked", page("renderBulkAssign").includes("checked:!_diHasHappened(di)"));
  t("a register that redraws itself keeps the steps on show", !/renderRegisters\(m\)/.test(src.replace("else renderRegisters(m);}", "")) && has('if(currentTab==="alloc")renderAlloc(m)'));
  t("every place a button jumps to on Notices exists", [...src.matchAll(/_goNotices\("([^"]+)"\)/g)].length === 6 && [...src.matchAll(/_goNotices\("([^"]+)"\)/g)].every(x => src.split('id:"' + x[1] + '"').length === 2));

  if (!BK) { skip++; console.log("  SKIP  no backup — real-data steps and files"); return; }
  const B = BK, x = ENG({ acts: B.acts, dates: B.dates, pupils: B.pupils, fd: B.formData, ao: Object.assign({}, B.allocOverrides, { _term: "Spring" }), ado: B.allocDateOverrides, res: B.allocRes, att: B.attendance, today: 20261224 });
  const ros = B.pupils.filter(q => q.email), dis = B.dates.map((_, i) => i), f = x.S.sat(ros, dis);
  let bad = 0; ros.forEach((q, i) => dis.forEach(di => { if ((x.on(ne(q.email), di) || "") !== f[i + 1][6 + di]) bad++; }));
  t("real data: the Saturday file agrees with the timetable for every pupil and Saturday", bad === 0 && f.length === ros.length + 1, bad);
  const c = x.S.choice(ros), cnt = {}; c.slice(1).forEach(q => { cnt[q[10]] = (cnt[q[10]] || 0) + 1; });
  t("real data: everyone who chose has a result in the choices file", ros.filter((q, i) => c[i + 1][6] && !c[i + 1][10]).length === 0);
  console.log("        real data: steps " + JSON.stringify(x.S.notes()) + " · Spring 1 " + JSON.stringify(cnt) + " · still to choose " + x.S.missing().length);
}
async function v213Tests() {
  S("v213 — One upload for both kinds of sheet, and nothing saved before it is shown");
  const D = [["12/12/2026", "A2"], ["09/01/2027", "Sp1"], ["16/01/2027", "Sp1"], ["27/02/2027", "Sp2"]].map(([full, half]) => ({ full, label: full.slice(0, 5), half }));
  const e = x => x + "@example.test", P = (x, o) => Object.assign({ email: e(x), yg: "Year 10", forename: x, surname: "Zz" + x }, o), T = n => "0" + n + "/12/2026 10:00:00";
  const A = [{ n: "Golf", cap: 2, di: [0, 1, 2, 3] }, { n: "Chess", cap: 9, di: [0, 1, 2, 3] }, { n: "Art, Craft & Tea", cap: 9, di: [3] }];
  const F = (x, t, a, b) => ({ email: e(x), timestamp: t, house: "G", s1c1: a[0] || "", s1c2: a[1] || "", s1c3: a[2] || "", s2c1: (b || [])[0] || "", s2c2: "", s2c3: "", c1: a[0] || "", c2: a[1] || "", c3: "" });
  const N = { Sp1: "Spring 1", Sp2: "Spring 2", A2: "Autumn 2" };
  const W = o => ENG(Object.assign({ acts: A, dates: D, labels: N, ao: { _term: "Spring" }, today: 20270101, fd: [], pupils: ["ann", "bob", "cat", "dan"].map(x => P(x)).concat([P("eve", { altEmails: ["mum@home.test"] })]) }, o));
  const H6 = ["Timestamp", "Email Address", "House", ...["Spring 1", "Spring 2"].flatMap(h => ["First", "Second", "Third"].map(c => h + " " + c + " choice"))], row = (x, t, ...c) => [t, /@/.test(x) ? x : e(x), "Gate", ...c, "", "", "", "", "", ""].slice(0, 9);
  let w = W(), R, pl;

  // ── reading ──
  t("a comma, a quote or a line break inside a quoted cell stays in the cell", JSON.stringify(w.U.text('\uFEFFa,"Art, Craft",c\r\n"x ""y""","1\n2",\r\n,,\r\n')) === '[["a","Art, Craft","c"],["x \\"y\\"","1\\n2",""]]', JSON.stringify(w.U.text('\uFEFFa,"Art, Craft",c\r\n"x ""y""","1\n2",\r\n,,\r\n')));
  t("tabs and semicolons too, and a stray quote mark in a cell is only a quote mark", w.U.text("a\tb,c\n1\t2")[0].join("|") === "a|b,c" && w.U.text("a;b\n1;2")[1].join("|") === "1|2" && w.U.text('a,b\n5" pot,x')[1].join("|") === '5" pot|x');
  t("Excel's day counts turn back into dates and times", w.U.xl("46396") === "09/01/2027" && w.U.xl("46396.5") === "09/01/2027 12:00:00" && w.U.xl("12345") === "12345" && w.U.xl("Golf") === "Golf", w.U.xl("46396"));
  R = w.U.read([H6, row("ann", T(1), "Golf")]);
  t("the form's own headings are understood", R.kind === "choices" && !R.guessed && !R.oneHalf && R.map.s1c1[0] === 3 && R.map.s2c3[0] === 8 && R.map.timestamp === 0 && R.map.house === 2, JSON.stringify(R));
  R = w.U.read([["House", "Third choice", "First choice", "Second choice", "Email", "Timestamp"], ["Gate", "", "Golf", "Chess", e("ann"), T(1)]]);
  t("columns in any order; three choices with no half-term named are asked about", R.kind === "choices" && R.oneHalf && R.map.s1c1[0] === 2 && R.map.s1c2[0] === 3 && R.map.s1c3[0] === 1 && !R.guessed);
  R = w.U.read([["Timestamp", "Email", "House", "Spring 1 (9 Jan to 6 Feb): First choice", "Second choice", "Third choice", "Spring 2 First choice", "Second choice", "Third choice"], row("ann", T(1), "Golf")]);
  t("a date inside a choice heading doesn't make it a Saturday; 'Second choice' belongs to the half-term before it", R.kind === "choices" && R.map.s1c2[0] === 4 && R.map.s2c1[0] === 6 && R.map.s2c3[0] === 8, JSON.stringify(R.map));
  R = w.U.read([["Timestamp", "Email", "House", "Y9 Spring 1 First choice", "Y10 Spring 1 First choice"], [T(1), e("ann"), "G", "", "Golf"], [T(1), e("bob"), "G", "Chess", ""]]);
  t("a form with a section for each year group: whichever column was filled in is used", w.U.plan(R).adds.map(a => a.nx.s1c1).join() === "Golf,Chess");
  R = w.U.read([row("ann", T(1), "Golf", "Chess")]);
  t("no heading row: the form's own order, and it says it guessed", R.kind === "choices" && R.guessed && R.map.s1c1[0] === 3 && w.U.plan(R).adds[0].nx.s1c2 === "Chess");
  t("last term's file is refused, and it says why", /Autumn 2.*Spring 1 and Spring 2/.test(w.U.read([["Email", "Autumn 2 First choice"], [e("ann"), "Golf"]]).why));
  t("a sheet with no emails, no rows, or nothing it knows is refused", !w.U.read([["Name", "First choice"], ["x", "Golf"]]).kind && !w.U.read([H6]).kind && !w.U.read([]).kind);
  t("a list that only happens to have emails in it is refused", !w.U.read([["Code", "Name", "Email", "Room"], ["AB", "A Bee", e("ann"), "7"]]).kind && !w.U.read([["AB", e("ann"), "x", "y"]]).kind);
  t("a sheet with nothing but emails is refused", !w.U.read([["Email"], [e("ann")]]).kind);

  // ── responses ──
  w = W({ fd: [F("ann", T(2), ["Golf"], ["Chess"]), F("bob", T(5), ["Golf"]), Object.assign(F("eve", T(2), ["Golf"]), { submittedEmail: "mum@home.test" }), { email: "", s1c1: "Golf" }, { email: "", s1c1: "Chess" }] });
  const rows = [H6, row("ann", T(3), "Chess"), row("bob", T(4), "Chess"), row("cat", T(3), "Golf"), row("cat", T(4), "Chess", "Gollf"), row("mum@home.test", T(2), "Golf"), row("who@home.test", T(3), "Golf"), row("dan", T(3)), ["", "", "", "Golf", "", "", "", "", ""]];
  const before = JSON.stringify(w.forms); pl = w.U.plan(w.U.read(rows));
  t("looking changes nothing", JSON.stringify(w.forms) === before);
  t("new, changed, the same, older and empty are told apart", pl.adds.length === 2 && pl.changes.length === 1 && pl.same === 1 && pl.older === 1 && pl.blank === 1 && pl.noEmail === 1 && pl.twice === 1, JSON.stringify([pl.adds.length, pl.changes.length, pl.same, pl.older, pl.blank, pl.noEmail, pl.twice]));
  t("…with the wrong name and the unknown address listed", [...pl.names].join() === "Gollf" && pl.strangers.join() === "who@home.test");
  t("saved", await w.U.save(rows) === true && w.forms.length === 7);
  const f = x => w.forms.filter(q => q.email === e(x));
  t("a half-term left empty in the sheet doesn't empty the choices LEX has", f("ann")[0].s1c1 === "Chess" && f("ann")[0].s2c1 === "Chess" && f("ann")[0].c1 === "Chess");
  t("…and choices for one half don't move a pupil down the queue for the other", f("ann")[0].timestamp === T(2));
  t("a later response is never replaced by an earlier one", f("bob")[0].s1c1 === "Golf" && f("bob")[0].timestamp === T(5));
  t("the last of two from one pupil is used, once", f("cat").length === 1 && f("cat")[0].s1c1 === "Chess");
  t("sent again from a parent's address: still one row", f("eve").length === 1);
  t("responses with no address are kept (every one but the last used to vanish)", w.forms.filter(q => !q.email).length === 2);
  t("undo puts every response back", w.U.undo() === true && JSON.stringify(w.forms) === before);
  await w.U.save(rows); w.forms[0].s1c1 = "Golf";
  t("…but not over a change made since", w.U.undo() === false && w.forms.length === 7);
  w = W({ fd: [F("ann", T(2), ["Golf"])] }); const h3 = [["Timestamp", "Email", "House", "1st choice", "2nd choice", "3rd choice"], [T(3), e("ann"), "G", "Chess", "", ""]];
  pl = w.U.plan(w.U.read(h3), { half: "Sp2" });
  t("three columns go to the half-term chosen, and only that one", pl.changes[0].nx.s2c1 === "Chess" && pl.changes[0].nx.s1c1 === undefined && pl.halves.join() === "Sp2" && w.U.plan(w.U.read(h3), { half: "Sp1" }).changes[0].nx.s1c1 === "Chess");
  t("a column can be corrected by hand", w.U.plan(w.U.read([H6, row("cat", T(1), "Golf", "Chess")]), { map: { s1c1: 4, s1c2: 3 } }).adds[0].nx.s1c1 === "Chess");
  w = W({ ao: { _term: "Spring", _names: { gollf: "Golf" } }, fd: [F("ann", T(2), ["Golf"])] });
  t("a remembered name fix is made before comparing, so it isn't a change", w.U.plan(w.U.read([H6, row("ann", T(3), "gollf")])).same === 1);
  w = W(); t("no backup, no save", await (async () => { const v = W({ noBackup: true }); return await v.U.save([H6, row("ann", T(1), "Golf")]) === false && !v.forms.length; })());
  t("something changed while it was saving: nothing is saved", await w.U.save([H6, row("ann", T(1), "Golf")], {}, s => { s.formData.push(F("ann", T(1), ["Chess"])); }) === false && w.forms.length === 1 && w.forms[0].s1c1 === "Chess");

  // ── a sheet of Saturdays ──
  const O = o => W(Object.assign({ online: true, res: [{ email: e("ann"), half: "Sp1", alloc: "Golf" }, { email: e("bob"), half: "Sp1", alloc: "Golf" }], ado: { ["2|" + e("cat")]: "Chess", ["1|" + e("dan")]: "Chess" }, pendingDel: { ["1|" + e("ann")]: true } }, o));
  const S1 = [["Name", "Email", "12/12/2026", "Sat 9 Jan", "16/01/2027", "20/01/2027"], ["x", e("ann"), "Chess", "oos", "golf", "Chess"], ["x", e("bob"), "", "Golf", "", ""], ["x", e("cat"), "", "Golf", "clear", ""], ["x", e("dan"), "", "Golf", "CLEAR", ""], ["x", "no@x.test", "", "Golf", "", ""]];
  w = O(); R = w.U.read(S1); pl = w.U.dates(R);
  t("Saturdays are recognised; a date that isn't one is named and left out", R.kind === "dates" && R.dateCols.map(d => d.di).join() === "0,1,2" && /20\/01\/2027/.test(R.ignored.join()));
  t("only real changes are listed", pl.writes.map(x => x.email.slice(0, 3) + x.di + ":" + x.act).join(" ") === "ann1:Out of school cat1:Golf cat2:null dan1:Golf" && pl.same === 3, pl.writes.map(x => x.email.slice(0, 3) + x.di + ":" + x.act).join(" ") + " same " + pl.same);
  t("Saturdays gone by are left alone unless asked for", pl.past === 1 && w.U.dates(R, { past: true }).writes.some(x => x.di === 0 && x.act === "Chess"));
  t("it warns when an activity would be over capacity", pl.over.length === 1 && /^Golf on 09\/01: 3 of 2$/.test(pl.over[0]), pl.over.join("|"));
  t("an address nobody has is listed", pl.noPupil.join() === "no@x.test");
  t("one unknown name stops the lot being saved", [...w.U.dates(w.U.read([["Email", "9 Jan 2027"], [e("ann"), "Gollf Clubb"]])).bad].join() === "Gollf Clubb" && /if\(P\.bad\.size\)\{[\s\S]{0,700}?buttons\(0\);return card;\}/.test(src));
  t("an entry under a name that is no longer an activity is left as it is, not refused", (() => { const v = O({ ado: { ["1|" + e("ann")]: "Old name" } }), q = v.U.dates(v.U.read([["Email", "9 Jan 2027"], [e("ann"), "Old name"]])); return !q.bad.size && q.same === 1 && !q.writes.length; })());
  t("the same pupil twice: the last is used, and sent once", (() => { const q = w.U.dates(w.U.read([["Email", "9 Jan 2027"], [e("cat"), "Golf"], [e("cat"), "Chess"]])); return q.writes.length === 1 && q.writes[0].act === "Chess" && q.twice === 1; })());
  const was = JSON.stringify(w.ado);
  t("saved, here and to the cloud; a delete still waiting for that day is dropped", await w.U.save(S1) === true && w.ado["1|" + e("ann")] === "Out of school" && w.ado["2|" + e("cat")] === undefined && w.sent.length === 4 && w.sent.filter(x => x.activity === "").length === 1 && !w.pendingDel["1|" + e("ann")] && w.gone.join() === "2|" + e("cat"));
  w.ado["1|" + e("dan")] = "Art, Craft & Tea"; w.U.undo();
  t("undo puts back what it changed, and leaves anything changed since", w.ado["1|" + e("ann")] === undefined && w.ado["2|" + e("cat")] === "Chess" && w.ado["1|" + e("cat")] === undefined && w.ado["1|" + e("dan")] === "Art, Craft & Tea", JSON.stringify(w.ado));
  w = O(); t("changed on another screen while it was saving: nothing is saved", await w.U.save(S1, {}, s => { s.allocDateOverrides["1|" + e("cat")] = "Chess"; }) === false && !w.sent.length);

  // ── there and back ──
  const csv = rs => rs.map(q => q.map(w.S.cell).join(",")).join("\r\n");
  w = O({ fd: [F("ann", T(2), ["Golf", "Chess"], ["Art, Craft & Tea"]), Object.assign(F("eve", T(2), ["Golf"]), { submittedEmail: "mum@home.test" })] });
  pl = w.U.plan(w.U.read(w.U.text(csv(w.S.resp())))); t("the responses download goes straight back in with nothing to change", pl.same === 2 && !pl.adds.length && !pl.changes.length);
  pl = w.U.dates(w.U.read(w.U.text(csv(w.S.sat(["ann", "bob", "cat"].map(x => P(x)), [0, 1, 2, 3])))), { past: true }); t("…and so does the Saturday one", pl.writes.length === 0 && pl.same > 0 && !pl.bad.size);

  if (!BK) { skip++; console.log("  SKIP  no backup — real-data uploads"); return; }
  const B = BK, cl = q => JSON.parse(JSON.stringify(q)), x = ENG({ labels: N, acts: B.acts, dates: B.dates, pupils: cl(B.pupils), fd: cl(B.formData), ao: Object.assign(cl(B.allocOverrides), { _term: "Spring" }), ado: cl(B.allocDateOverrides), res: B.allocRes, att: B.attendance, today: 20261224 });
  pl = x.U.plan(x.U.read(x.U.text(csv(x.S.resp()))));
  t("real data: every response goes out and comes back the same", pl.same === B.formData.length && !pl.adds.length && !pl.changes.length && !pl.names.size, JSON.stringify([pl.same, pl.adds.length, pl.changes.length, [...pl.names]]));
  R = x.U.read(x.U.text(csv(x.S.sat(B.pupils.filter(q => q.email), B.dates.map((_, i) => i))))); pl = x.U.dates(R, { past: true });
  t("real data: the whole year's Saturdays go out and come back with nothing to change", R.dateCols.length === B.dates.length && !pl.writes.length && !pl.bad.size && !pl.noPupil.length, JSON.stringify([R.dateCols.length, pl.writes.slice(0, 2).map(q => [q.di, q.from, q.act]), [...pl.bad].slice(0, 4)]));
}
function v214Tests() {
  S("v214 — disbursement half-term buttons, and sorting staff timetables by activity");
  const D = [{ full: "13/03/2027", half: "Sp2" }, { full: "12/09/2026", half: "A1" }, { full: "05/12/2026", half: "A2" }, { full: "09/01/2027", half: "Sp1" }, { full: "21/11/2026", half: "A2" }];
  const T = ds => new Function("dates", `function _todayYmd(){return 20261224;}
    ${["function parseDateDmy(", "function sortedDateIndices(){", "function _diHasHappened(di,todayYmd){", "function lastHalfDone(todayYmd){"].map(a => grab(a, "\r\n}", a)).join("\n")}
    ${grab("function halvesInOrder(){", "\r\n", "halvesInOrder")}
    return {halvesInOrder,lastHalfDone};`)(ds);
  const W = T(D);
  t("half-terms are listed in date order, once each, and only those with dates", W.halvesInOrder().join() === "A1,A2,Sp1,Sp2", W.halvesInOrder().join());
  t("billing opens on the last half-term that has finished", W.lastHalfDone() === "A2" && W.lastHalfDone(20261205) === "A1" && W.lastHalfDone(20261206) === "A2", W.lastHalfDone());
  t("…and on none before one has", W.lastHalfDone(20260901) === "" && T([]).lastHalfDone() === "");
  // The buttons and what they clear must be in the same block.
  const a = src.indexOf("const disbDiv=h("), b = src.indexOf('onClick:e=>{window._disbHalf=v;disbDiv.innerHTML=""'), c = src.indexOf('Set up dates, import pupils with account codes');
  t("the results box is made before the buttons that clear it, and once", a > 0 && a < b && b < c && src.split("const disbDiv=").length === 2);
  // The real sort, run on its own: anything it can't reach throws.
  const list = [{ email: "c@x.test", surname: "Cole" }, { email: "a@x.test", surname: "Ash" }, { email: "b@x.test", surname: "Birch" }, { email: "d@x.test", surname: "Dale" }];
  const got = { "a@x.test": "Golf", "b@x.test": "Chess", "c@x.test": "Golf", "d@x.test": "__UNASSIGNED__" };
  const sort = new Function("window", "getEffectiveAllocOnDate", "buildEngMap", "normEmail", "cmpPupilYgSurname",
    grab("    function sortPupils(list){", "\r\n    }", "sortPupils") + "\nreturn sortPupils;")(
    { _staffTTSort: "alpha-act", _staffTTSortDate: 1 }, ne => got[ne] || null, () => ({}), e => e.toLowerCase(), (x, y) => x.surname.localeCompare(y.surname));
  let o = ""; try { o = sort(list).map(p => p.surname).join(); } catch (e) { o = e.message; }
  t("staff can sort timetables by what pupils do on a date; those with nothing come last", o === "Birch,Ash,Cole,Dale", o);
}

function v217Tests() {
  S("v217 — missing out in an earlier term counts");
  // Synthetic world. Every address below is invented (public repository).
  const D = [["05/09/2026", "A1"], ["12/09/2026", "A1"], ["07/11/2026", "A2"], ["14/11/2026", "A2"], ["09/01/2027", "Sp1"], ["27/02/2027", "Sp2"], ["24/04/2027", "S1"]].map(x => ({ full: x[0], half: x[1] }));
  const every = [0, 1, 2, 3, 4, 5, 6], A = (n, cap, di) => ({ n, cap, di: di || every });
  const acts = [A("Golf", 1), A("Chess", 9), A("Radio", 9), A("Drama then Art", 9), A("Art then Drama", 9), A("Karting", 9, [1, 2])];
  const first = "miss@x.test", quick = "quick@x.test";
  const form = (e, ts, s1, s2) => ({ email: e, timestamp: ts, s1c1: s1 || "", s1c2: s1 ? "Chess" : "", s1c3: "", c1: s1 || "", s2c1: s2 || "", s2c2: s2 ? "Chess" : "", s2c3: "" });
  // quick@ answered first; miss@ goes ahead only if an earlier miss is counted.
  const fd = () => [form(quick, "01/12/2026 09:00:00", "Golf"), form(first, "02/12/2026 09:00:00", "Golf")];
  const was = (half, s1, s2, alloc, st, more) => Object.assign(form(first, "", s1, s2), { half, alloc, st, lvl: 1 }, more);
  const W = (res, o) => Object.assign({ acts, dates: D, fd: fd(), res, ao: { _term: "Spring" }, pupils: [{ email: first }, { email: quick }] }, o);
  const got = (res, o) => { const out = ENG(W(res, o)).run(); return ((out.res.find(r => ne(r.email) === first && r.half === "Sp1") || {}).alloc) + " " + out.log.some(l => l.includes("fairness boost")); };
  const J = JSON.stringify;
  const wentFirst = (n, res, o) => t(n, got(res, o) === "Golf true", got(res, o));
  const waited = (n, res, o) => t(n, got(res, o) === "Chess false", got(res, o));
  waited("nothing to go on: the earlier response goes first", []);
  wentFirst("missed out in Autumn 1: goes first in Spring 1", [was("A1", "Radio", "", "Chess", "2ND")]);
  waited("had their first choice in Autumn: no priority", [was("A1", "Radio", "", "Radio", "1ST")]);
  wentFirst("Autumn 2 is read from the second set of choices", [was("A2", "Chess", "Radio", "Chess", "2ND")]);
  waited("…not the first", [was("A2", "Radio", "Chess", "Chess", "1ST")]);
  waited("a pupil who has gone since isn't mistaken for them", [Object.assign(was("A1", "Radio", "", "Chess", "2ND"), { email: "someone@x.test" })]);
  waited("only one Autumn half-term with dates: its choices are the first set", [was("A2", "Chess", "Radio", "Chess", "1ST")], { dates: D.map(d => d.half === "A1" ? { full: d.full, half: "LEX Week" } : d) });
  wentFirst("moved off it on every date: a miss", [was("A1", "Radio", "", "Radio", "1ST")], { ado: { ["0|" + first]: "Chess", ["1|" + first]: "Chess" } });
  waited("moved onto it by date: not a miss", [was("A1", "Radio", "", "Chess", "2ND")], { ado: { ["1|" + first]: "Radio" } });
  waited("placed for them by us: not a miss", [was("A1", "Radio", "", "Chess", "CENTRAL")]);
  waited("moved by hand with no reason: not a miss", [was("A1", "Radio", "", "Chess", "OVERRIDE", { isOverride: true })], { ao: { _term: "Spring", a1: { [first]: "Chess" } } });
  wentFirst("…swapped after missing out: a miss", [was("A1", "Radio", "", "Chess", "OVERRIDE", { isOverride: true })], { ao: { _term: "Spring", a1: { [first]: "Chess" }, _reason: { a1: { [first]: { to: "Chess", why: "missed" } } } } });
  // what isn't a miss
  waited("the same two activities the other way round are what they chose", [was("A1", "Drama then Art", "", "Drama then Art", "1ST")], { ado: { ["0|" + first]: "Art then Drama", ["1|" + first]: "Art then Drama" } });
  waited("given it, then out of school every time it ran: not a miss", [was("A1", "Karting", "", "Karting", "1ST")], { ado: { ["0|" + first]: "Radio", ["1|" + first]: "Out of school" } });
  wentFirst("…but put on something else when it ran is", [was("A1", "Karting", "", "Karting", "1ST")], { ado: { ["0|" + first]: "Out of school", ["1|" + first]: "Radio" } });
  wentFirst("…and so is never being given it, then away", [was("A1", "Radio", "", "Chess", "2ND")], { ado: { ["0|" + first]: "Out of school", ["1|" + first]: "Out of school" } });
  // names
  wentFirst("a first choice that has since come off the list still counts", [was("A1", "Fencing", "", "Chess", "2ND")]);
  waited("…one LEX didn't know at the time doesn't", [was("A1", "Fencing", "", "Chess", "1ST", { whyNot: [{ act: "Fencing", reason: "not found" }] })]);
  // Summer counts both, and more misses go first
  {
    const both = [was("A1", "Radio", "", "Chess", "2ND"), was("Sp1", "Radio", "", "Chess", "2ND"), Object.assign(was("A1", "Radio", "", "Chess", "2ND"), { email: quick })];
    const out = ENG(W(both, { ao: { _term: "Summer" } })).run();
    t("in Summer, two misses go ahead of one", out.log.some(l => l.includes(first + " → Golf") && l.includes("A1, Sp1")) && out.res.find(r => ne(r.email) === quick && r.half === "S1").alloc === "Chess", out.log.filter(l => /→/.test(l)).join(" | "));
    t("…and Autumn's and Spring's results stay as they were", J(out.res.filter(r => r.half !== "S1")) === J(both));
  }
  {
    // Spring 1 already run without the priority: pressing the green button moves nobody.
    const had = [was("A1", "Radio", "", "Chess", "2ND"), Object.assign(form(quick, "", "Golf"), { half: "Sp1", alloc: "Golf", st: "1ST", lvl: 1 }), was("Sp1", "Golf", "", "Chess", "2ND")];
    const E = ENG(W(had)), out = E.go("all"), on = e => out.res.find(r => ne(r.email) === e && r.half === "Sp1");
    t("a place already held isn't taken to give to them", on(quick).alloc === "Golf" && on(first).alloc === "Chess" && !out.run.moved.length);
    t("…and a kept place doesn't claim they went first for it", J(on(first).missedHalves) === "[]", J(on(first).missedHalves));
    const E2 = ENG(W(had.map(r => r.half === "Sp1" && ne(r.email) === first ? Object.assign({}, r, { missedHalves: ["A1"] }) : r))).go("all");
    t("…or lose it if they did", J(E2.res.find(r => ne(r.email) === first && r.half === "Sp1").missedHalves) === '["A1"]');
  }
  t("the Run page says earlier terms count, and being away doesn't", src.includes("Autumn counts in Spring, and both count in Summer. Being out of school doesn't count as missing it."));
}

function v215Tests() {
  S("v215 — one pupil, all year");
  const D = [{ full: "12/09/2026", half: "A1", label: "Sat 12 Sep 2026" }, { full: "09/01/2027", half: "Sp1", label: "Sat 9 Jan 2027" }, { full: "16/01/2027", half: "Sp1", label: "Sat 16 Jan 2027" }, { full: "13/03/2027", half: "Sp2", label: "Sat 13 Mar 2027" }];
  const A = [{ n: "Golf", di: [0, 1, 2, 3] }, { n: "Chess", di: [1, 2] }, { n: "Bake-Off", di: [0, 1, 2] }, { n: "Bake-Off K", di: [1, 2] }, { n: "Rowing", di: [0] }];
  const M = W => new Function("W", `
    const dates=W.dates,acts=W.acts,pupils=W.pupils||[],formData=W.fd||[],allocRes=W.res||[],allocOverrides=W.ovr||{},allocDateOverrides=W.ado||{},attendance=W.att||{},activityLog=W.log||[],SPECIAL_ALLOCS=new Set();
    let _engMapCache=null;
    function _todayYmd(){return 20261224;}
    function normEmail(e){return String(e||"").trim().toLowerCase();}
    function buildEngMap(){const m={};allocRes.forEach(r=>{if(r.alloc&&!r.isOverride)m[normEmail(r.email)+"|"+r.half]=r.alloc;});return m;}
    function findActByName_exact(n){return acts.find(a=>a.n===n)||null;} function findActByName(n){return acts.find(a=>a.n.toLowerCase()===String(n||"").toLowerCase())||null;}
    function _formHalves(){return ["Sp1","Sp2"];} function cmpPupilYgSurnameRaw(a,b){return (a.surname||"").localeCompare(b.surname||"");}
    ${["function parseDateDmy(", "function sortedDateIndices(){", "function _diHasHappened(di,todayYmd){", "function halfLabel(half){", "function getEffectiveAllocOnDate(ne,di,engMap){", "function _stripChargeSuffix(",
      "function _choicesFor(fd,half){", "function _rowChoices(row,half){", "function _resolveChoice(raw){", "function _halfOverrideKey(half,ne){", "function allocOverrideReason(half,email){", "function allocRegisterSaysOnDate(email,di){",
      "function findPupilsLike(q){", "function _whyNotText(w){", "function pupilYear(email){", "function pupilLogLine(r,ne,yg){", "function pupilChanges(ne,yg,cloud){"].map(a => grab(a, "\r\n}", a)).join("\n")}
    ${["function halvesInOrder(){", "function _termOfHalf(half){", "function _isOutOfSchool(v){", "function _actFamily(n){", "function _relatedAct(a,b){", "function _formSlot("].map(a => grab(a, "\r\n", a)).join("\n")}
    ${grab("const OVR_REASONS={", "\r\n};", "OVR_REASONS")}
    return {pupilYear,pupilLogLine,pupilChanges,findPupilsLike,_whyNotText};`)(Object.assign({ dates: D, acts: A }, W));
  const E = "ann@example.test", H = (W, half) => M(W).pupilYear(E).find(x => x.half === half);
  // choices
  let x = H({ fd: [{ email: E, s1c1: "Golf", s1c2: "Chess", s1c3: "Zorbing" }], res: [{ email: E, half: "Sp1", alloc: "Chess", lvl: 2, st: "2ND", whyNot: [{ act: "Golf", reason: "full", detail: "8/8" }] }] }, "Sp1");
  t("a choice they missed says why, one they got says so", x.choices.map(c => c.name + ":" + c.note).join("|") === "Golf:Full (8 of 8) by the time they were placed|Chess:Got it|Zorbing:", JSON.stringify(x.choices));
  t("how they were placed is in words", x.how === "The run gave them Chess, their 2nd choice.", x.how);
  x = H({ fd: [{ email: E, s1c1: "Chess" }], res: [{ email: E, half: "A1", alloc: "Golf", lvl: 1, st: "1ST", s1c1: "Golf", s1c2: "Rowing" }] }, "A1");
  t("an earlier term shows the choices its own run used, not this term's responses", x.choices.map(c => c.name).join() === "Golf,Rowing" && x.choices[0].got && !x.choices[1].got, JSON.stringify(x.choices));
  x = M({ acts: [{ n: "Golf", di: [0, 4] }, { n: "Chess", di: [4] }], dates: D.concat({ full: "07/11/2026", half: "A2", label: "Sat 7 Nov 2026" }), res: [{ email: E, half: "A2", alloc: "Chess", lvl: 1, st: "1ST", s1c1: "Golf", s2c1: "Chess" }] }).pupilYear(E).find(y => y.half === "A2");
  t("v217: Autumn 2 shows Autumn 2's choices, not Autumn 1's", x.choices.map(c => c.name).join() === "Chess" && x.choices[0].got, JSON.stringify(x.choices));
  x = H({ fd: [{ email: E, s1c1: "Bake-Off" }], ado: { ["1|" + E]: "Bake-Off K", ["2|" + E]: "Bake-Off K" }, res: [{ email: E, half: "Sp1", alloc: "Bake-Off", lvl: 1, st: "1ST" }] }, "Sp1");
  t("a group of the activity they chose counts as getting it, on the days they are on it", x.choices[0].got && x.choices[0].note === "Got it, as Bake-Off K" && x.how === "The run gave them Bake-Off, their 1st choice.", JSON.stringify(x));
  x = H({ fd: [{ email: E, s1c1: "Golf" }], ado: { ["1|" + E]: "Chess", ["2|" + E]: "Chess" }, res: [{ email: E, half: "Sp1", alloc: "Golf", lvl: 1, st: "1ST" }] }, "Sp1");
  t("a place they never took up isn't called theirs", !x.choices[0].got && x.on.join() === "Chess" && x.how.endsWith("Changes since then took them off it on every Saturday."), JSON.stringify(x));
  x = H({ fd: [{ email: E, s1c1: "Golf", s1c2: "Golf", s1c3: "Chess" }], res: [{ email: E, half: "Sp1", alloc: "Golf", lvl: 1, st: "1ST" }] }, "Sp1");
  t("the same choice twice counts once", x.choices.filter(c => c.got).length === 1 && x.choices[1].note === "The same choice again" && !x.how.includes("Changes since"), JSON.stringify(x));
  // by hand, set for them, none
  const ovr = { sp1: { [E]: "Chess" }, _reason: { sp1: { [E]: { to: "Chess", why: "missed" } } } };
  x = H({ ovr, res: [{ email: E, half: "Sp1", alloc: "Chess", lvl: 0, st: "OVERRIDE", isOverride: true }] }, "Sp1");
  t("moved by hand says so, with the reason", x.how === "Put on Chess by hand for the half-term (swapped after missing out).", x.how);
  t("…and one stored with capitals is found", H({ ovr: { sp1: { "Ann@Example.test": "Chess" } } }, "Sp1").how.startsWith("Put on Chess by hand"));
  t("taken off by hand", H({ ovr: { sp1: { [E]: "__UNASSIGNED__" } } }, "Sp1").how === "Taken off by hand for the half-term.");
  t("no place, set for them, and out of school are told apart", H({ res: [{ email: E, half: "Sp1", alloc: null, st: "UNMATCHED" }] }, "Sp1").how.startsWith("The run had no place") &&
    H({ res: [{ email: E, half: "Sp1", alloc: "Golf", st: "CENTRAL" }] }, "Sp1").how === "Every Saturday was set for them." && H({ res: [{ email: E, half: "Sp1", alloc: "Out of school", st: "CENTRAL" }] }, "Sp1").how === "Out of school every Saturday.");
  t("chose but not placed yet; and one-off entries only", H({ fd: [{ email: E, s1c1: "Golf" }] }, "Sp1").how === "Not placed yet." && H({ ado: { ["1|" + E]: "Golf" } }, "Sp1").how === "Set Saturday by Saturday.");
  t("priority from missing out earlier is mentioned", H({ res: [{ email: E, half: "Sp2", alloc: "Golf", lvl: 1, st: "1ST", missedHalves: ["Sp1"] }] }, "Sp2").how.endsWith("because they missed their first choice in Spring 1."));
  t("a half-term with nothing at all is marked empty", (() => { const y = M({}).pupilYear(E); return y.map(v => v.half).join() === "A1,Sp1,Sp2" && y.every(v => !v.any) && y[0].past && !y[1].past; })());
  t("the register is read whatever activity it was taken under, for past Saturdays only", (() => { const y = M({ att: { ["0|Rowing|" + E]: { a: "present", b: "absent" }, ["1|Golf|" + E]: { a: "present" } } }).pupilYear(E); return y[0].sats[0].mark.act === "Rowing" && !y[1].sats[0].mark; })());
  // the log
  const L = (action, detail, yg) => M({}).pupilLogLine({ action, detail }, E, yg);
  const lines = [
    ["OVERRIDE_DATE", `1|${E}: Golf → Out of school`, "9 Jan 2027: Golf → Out of school"],
    ["OVERRIDE_DATE", `1|${E}: Golf → cleared`, "9 Jan 2027: one-off entry cleared (was Golf)"],
    ["OVERRIDE_DATE", `${E}: → Chess (Move a pupil: Sat 9 Jan 2027, was Golf)`, "Moved to Chess: Sat 9 Jan 2027, was Golf"],
    ["OVERRIDE", `${E} (SP1): — → Chess`, "Spring 1, the half-term: put on Chess"],
    ["OVERRIDE", `${E} (SP1): Golf → Chess`, "Spring 1, the half-term: Golf → Chess"],
    ["OVERRIDE", `${E} (SP1): Golf → cleared (engine places them)`, "Spring 1, the half-term: override taken off (was Golf)"],
    ["OVERRIDE", `${E} (SP1): — → Chess (Move a pupil: Sat 9 Jan 2027, was Golf)`, "Spring 1, moved to Chess: Sat 9 Jan 2027, was Golf"],
    ["OVERRIDE_REASON", `${E} (SP1): Chess — Changed first choice`, "Spring 1, reason given for Chess: changed first choice"],
    ["OVERRIDE", `Per-date move made a half-term override: ${E} Spring 1 Golf → Chess`, "One-off entries made into a half-term move: Spring 1 Golf → Chess"],
    ["UNDO", `${E}: Golf → Chess, Sat 9 Jan 2027`, "Undone: Golf → Chess, Sat 9 Jan 2027"]];
  const wrong = lines.filter(([a, d, want]) => L(a, d) !== want).map(([a, d]) => d + " ⇒ " + L(a, d));
  t("every kind of log line reads as plain words", !wrong.length, wrong.join(" · "));
  t("another pupil's line is left out, even if the address only starts the same", L("OVERRIDE", "x" + E + " (SP1): — → Chess") === null && L("OVERRIDE", E + ".uk (SP1): — → Chess") === null && L("OVERRIDE_DATE", "Upload: 3 set, 0 cleared across 2 dates", "Year 9") === null);
  t("a whole-year-group change is shown to that year only", L("OVERRIDE_DATE", "Bulk: Year 9 × 3 dates → Golf (39 overrides)", "Year 9") === "The whole of Year 9, 3 Saturdays: put on Golf" && L("OVERRIDE_DATE", "Bulk: Year 9 × 3 dates → Golf (39 overrides)", "Year 10") === null);
  const mine = { ts: "2026-12-01T10:00:00.000Z", action: "OVERRIDE", detail: `${E} (SP1): — → Chess`, user: "Me" };
  const ch = M({ log: [mine, { ts: "2026-12-03T10:00:00.000Z", action: "OVERRIDE", detail: `${E} (SP1): Chess → Golf`, user: "Me" }, { ts: "2026-12-04T10:00:00.000Z", action: "BACKUP", detail: E }] })
    .pupilChanges(E, "", [{ ts: "2026-12-01T10:00:00+00:00", action: "OVERRIDE", detail: mine.detail, user_name: "Someone" }]);
  t("the shared log and this browser's own are joined, once each, newest first", ch.length === 2 && ch[0].text.endsWith("Chess → Golf") && ch[1].who === "Someone", JSON.stringify(ch));
  t("search finds by either name, either way round, and by email; one letter finds nobody", (() => { const q = M({ pupils: [{ forename: "Testina", pref: "Ann", surname: "Example", email: E }, { forename: "Bo", surname: "Other", email: "" }] }).findPupilsLike;
    return q("ann ex").length === 1 && q("testina ex").length === 1 && q("example ann").length === 1 && q("ann@").length === 1 && !q("a").length && !q("bo o").length; })());
  t("the log is asked only for this pupil and whole-year changes", has('sharedLogLoad("pupil",300,"*"+ne+"*"),sharedLogLoad("pupil",300,"Bulk:*")'));
  t("Alloc History is gone, and nothing else writes to or clears its records but archiving", !has("renderAllocHistory") && !has("Save Results as History") && !has("Clear all allocation history"));
  if (!BK) return;
  // Real data: the page must agree with the timetable for every pupil on every date.
  const R = M({ dates: BK.dates, acts: BK.acts, pupils: BK.pupils, fd: BK.formData, res: BK.allocRes, ovr: BK.allocOverrides, ado: BK.allocDateOverrides, att: BK.attendance, log: BK.activityLog });
  let sat = 0, bad = 0, odd = 0; BK.pupils.filter(p => p.email).slice(0, 120).forEach(p => R.pupilYear(p.email).forEach(v => { sat += v.sats.length; if (v.choices.some(c => c.got) && !v.on.length) bad++; if (v.on.length && !v.how) odd++; }));
  t("real data: nobody is told they got a choice they aren't on, and every place is explained", sat > 100 && !bad && !odd, [sat, bad, odd].join());
}

function v216Tests() {
  S("v216 — the allocation report as a to-do list");
  const D = [["12/09/2026", "A1"], ["09/01/2027", "Sp1"], ["16/01/2027", "Sp1"], ["13/03/2027", "Sp2"], ["20/03/2027", "Sp2"], ["24/04/2027", "S1"]].map(([full, half]) => ({ full, half, label: "Sat " + ({ "12/09/2026": "12 Sep 2026", "09/01/2027": "9 Jan 2027", "16/01/2027": "16 Jan 2027", "13/03/2027": "13 Mar 2027", "20/03/2027": "20 Mar 2027", "24/04/2027": "24 Apr 2027" })[full] }));
  const none = { missingAct: [], unstaffed: [], idleStaff: [], nearDup: [], badCodes: [], overCap: [], blockGaps: [] };
  const M = W => new Function("W", "went", `
    const dates=W.dates,pupils=W.pupils||[],formData=W.fd||[],allocRes=W.res||[];let currentTab="",adminSub="",staffFilter="old",staffCalTerm="";const window={};
    function _todayYmd(){return W.today||20261224;} function normEmail(e){return String(e||"").trim().toLowerCase();}
    function allocUpcomingChecks(){return Object.assign({},W.none,W.up);} function allocPrescribedChoiceScan(){return {wrongYg:W.wrong||[]};}
    function _formHalves(){return ["Sp1","Sp2"];} function buildEngMap(){return {};} function getEffectiveAllocOnDate(ne,di){return (W.on||{})[ne+"|"+di]||null;}
    function allocUnmatchedHelp(){return W.help||[];} function ygSort(a){return a.sort();} function _choicesFor(f){return f?["Golf"]:[];}
    function allocHistoryMismatches(){if(W.boom)throw new Error("x");return W.mm||[];} function attLabel(x){return x;} function _arName(e){return e.split("@")[0];}
    function allocConvertibleMoves(){return W.conv||[];} function allocMaskedPlacements(){return W.mask||[];}
    const console={error(){}},go=n=>(...a)=>went.push(n+" "+a.map(x=>x===undefined?"":x).join("|").trim());
    const _goStaffCal=go("staff"),_goResultsByDate=go("bydate"),_goActivityRow=go("act"),_goAlloc=go("alloc"),_goNotices=go("notices"),render=()=>went.push("render "+currentTab+"/"+adminSub);
    ${["function parseDateDmy(", "function sortedDateIndices(){", "function _diHasHappened(di,todayYmd){", "function halfLabel(half){", "function _whyNotText(w){", "function allocTodo(todayYmd){"].map(a => grab(a, "\r\n}", a)).join("\n")}
    ${["function _pupilYmd(full){", "function allocTodoCount(){"].map(a => grab(a, "\r\n", a)).join("\n")}
    return {todo:allocTodo(),count:allocTodoCount()};`)(Object.assign({ dates: D, none }, W), M.went = []);
  const E = n => n + "@example.test", P = (n, yg) => ({ email: E(n), yg });
  const T = W => M(W).todo, line = x => x.level + " " + x.title + " | " + x.text;
  t("nothing wrong, nothing listed", !T({}).length && M({}).count === 0);

  // staffing
  let l = T({ up: { unstaffed: [{ di: 3, sess: "B", name: "Yoga", pupils: 4, acts: ["Knit then Yoga"] }, { di: 1, sess: "A", name: "Yoga", pupils: 6, acts: ["Knit then Yoga"] }, { di: 3, sess: "A", name: "Yoga", pupils: 5, acts: ["Yoga"] }] } });
  t("one activity with no staff is one entry, however many dates and sessions", l.length === 1 && line(l[0]) === "1 Yoga: 6 pupils, no staff | 13 Mar (P1 and P4), 9 Jan (P1). Part of Knit then Yoga.", l.map(line).join(" // "));
  l[0].btns[0][1](); t("…and its button opens the Staff Calendar at a date it is on", M.went[0] === "staff 3|", M.went.join());
  const four = ["A", "B", "C", "D"].flatMap(n => ["A", "B"].map(sess => ({ di: 3, sess, name: "Group " + n, pupils: 12, acts: ["Group " + n] })));
  l = T({ up: { unstaffed: four.concat([{ di: 1, sess: "A", name: "Yoga", pupils: 1, acts: ["Yoga"] }]) } });
  t("three or more on the same dates are one job; another date is its own", l.length === 2 && line(l[0]) === "1 Yoga: 1 pupil, no staff | 9 Jan (P1)." && line(l[1]) === "1 4 activities have pupils and no staff | 13 Mar (P1 and P4): Group A (12), Group B (12), Group C (12), Group D (12).", l.map(line).join(" // "));
  l = T({ up: { idleStaff: [1, 2, 3].map(di => ({ di, code: "AB", name: "Old", sess: "", why: "no pupils on it this date" })).concat([{ di: 1, code: "CD", name: "Old", sess: "", why: "no pupils on it this date" }]) } });
  t("staff on something with nobody on it: one entry, worth tidying, naming everyone", l.length === 1 && line(l[0]) === "2 Staff on “Old”, but no pupils on it that day | 9 Jan, 16 Jan, 13 Mar: AB, CD.", l.map(line).join(" // "));
  l = T({ up: { idleStaff: [0, 1, 2, 3, 4, 5].map(di => ({ di, code: "AB", name: "Old", sess: "", why: "no pupils on it this date" })) } });
  t("a long list of dates is cut short; one person's button shows just them", l[0].text === "12 Sep, 9 Jan, 16 Jan, 13 Mar and 2 more: AB." && (l[0].btns[0][1](), M.went[0] === "staff 0|AB"), l[0].text);
  // entries and capacity
  l = T({ up: { missingAct: [{ di: 3, email: E("a"), value: "Ghost", why: "no activity has this name" }, { di: 1, email: E("a"), value: "Ghost", why: "no activity has this name" }, { di: 1, email: E("b"), value: "Ghost", why: "no activity has this name" }, { di: 2, email: E("a"), value: "Golf", why: "doesn't run on this date" }], overCap: [{ di: 1, act: "Kayak", n: 9, cap: 8 }, { di: 2, act: "Kayak", n: 10, cap: 8 }] } });
  t("pupils down for something that isn't there or isn't on", l.some(x => x.title === "2 pupils down for “Ghost”, which isn't an activity in LEX" && x.btns.length === 1 && x.di === 1 && x.text.startsWith("9 Jan, 13 Mar.")) && l.some(x => x.title === "1 pupil down for “Golf”, which doesn't run that day" && x.btns.length === 2), l.map(line).join(" // "));
  t("over capacity: one entry per activity, with each day's number", l.some(x => line(x) === "1 Kayak: more pupils than its 8 places | 9 Jan has 9, 16 Jan has 10. Move someone, or raise the number of places."));
  l.find(x => /Kayak/.test(x.title)).btns.forEach(b => b[1]()); t("…with a way to see who, and to change the places", M.went.join() === "bydate 1|Kayak,act Kayak", M.went.join());
  t("soonest first", (() => { const q = T({ up: { overCap: [{ di: 3, act: "Late", n: 2, cap: 1 }, { di: 1, act: "Soon", n: 2, cap: 1 }], idleStaff: [{ di: 1, code: "AB", name: "Z", sess: "", why: "w" }] } }); return q.map(x => x.title.split(":")[0]).join().startsWith("Soon,Late,Staff on"); })());
  // pupils with nothing
  const all = (n, dis) => Object.fromEntries(dis.map(di => [E(n) + "|" + di, "Golf"]));
  l = T({ pupils: [P("ann", "Year 10"), P("bo", "Year 10"), P("cy", "Year 10")], fd: [{ email: E("ann") }], on: Object.assign(all("ann", [2, 4]), all("bo", [3, 4]), all("cy", [1, 2, 3, 4])),
    help: [{ email: E("ann"), half: "Sp1", whyNot: [{ act: "Golf", reason: "full", detail: "8/8" }], sugg: [{ act: "Chess", dates: 1, of: 2 }, { act: "Art", dates: 2, of: 2 }] }] });
  t("pupils with nothing are listed by year, this term's Saturdays to come only", l.length === 1 && line(l[0]) === "1 Year 10: 2 pupils have nothing on 3 Saturdays | 9 Jan (2), 16 Jan (1), 13 Mar (1).", l.map(line).join(" // "));
  t("each with why, and what has room", l[0].rows[0].note === "9 Jan, 13 Mar · Golf: full (8 of 8) by the time they were placed · room in Art" && l[0].rows[1].note === "9 Jan, 16 Jan · hasn't chosen for Spring 1", JSON.stringify(l[0].rows));
  t("Move opens on the right day or half-term, with the activity that has room", l[0].rows[0].move.join() === "d:1,Art" && l[0].rows[1].move.join() === "h:Sp1,", JSON.stringify(l[0].rows.map(x => x.move)));
  t("reminder emails are offered when someone hasn't chosen", l[0].btns.map(b => b[0]).join() === "Reminder emails");
  l = T({ pupils: Array.from({ length: 12 }, (_, i) => P("p" + i, "Year 9")), on: Object.assign({}, ...Array.from({ length: 12 }, (_, i) => all("p" + i, [1, 2, 3]))) });
  t("a whole year with nothing is a programme to set, not twelve reminders", l[0].title === "Year 9: everyone has nothing on 20 Mar" && l[0].btns.map(b => b[0]).join() === "Whole Year Group" && l[0].text === "Nobody in Year 9 chose for Spring 2, so this is for you to set." && !l[0].rows[0].note.includes("chosen"), l.map(line).join(" // "));
  l = T({ pupils: Array.from({ length: 12 }, (_, i) => P("p" + i, "Year 9")), fd: [{ email: E("p1") }], on: Object.assign({}, ...Array.from({ length: 12 }, (_, i) => all("p" + i, [1, 2, 3]))) });
  t("…even when one of them did choose", l[0].btns.map(b => b[0]).join() === "Whole Year Group" && l[0].text === "", l.map(line).join(" // ") + l[0].btns.map(b => b[0]));
  // what is over
  t("a half-term that is over is left out", !T({ today: 20270701, pupils: [P("ann", "Year 10")], wrong: [{ yg: "Year 10", n: 5, withCh: 6 }], mask: [{ email: E("ann"), half: "Sp1", act: "Golf", full: true, kind: "other", hidden: [1, 2], values: ["Chess"] }] }).length);
  const mk = (kind, full) => ({ email: E("ann"), half: "Sp1", act: "Golf", full, kind, hidden: [1], values: ["Chess", "Chess"] });
  l = T({ mask: [mk("other", true), mk("related", true), mk("out", false)], conv: [{ ne: E("bo"), half: "Sp1", kind: "other", canConvert: true, dis: [1] }, { ne: E("cy"), half: "Sp1", kind: "other", canConvert: false, dis: [] }] });
  t("places held but not used are worth tidying; moves within a group and one-offs are for information", l.map(x => x.level + x.title).join("|") === "21 pupil holds a place they won't use|21 pupil holds a place, but every Saturday is set to something else|31 pupil moved to another group of the same activity|31 pupil away from their usual activity on some Saturdays", l.map(x => x.level + x.title).join("|"));
  t("a place that can be freed isn't listed twice", T({ mask: [mk("other", true)], conv: [{ ne: E("ann"), half: "Sp1", kind: "other", canConvert: true, dis: [1] }] }).length === 1);
  // registers and bills
  const mm = (paid, benign) => ({ di: 0, ne: E("ann"), markedOn: "Golf", allocatedTo: "", a: "present", b: "", paid, benign });
  l = T({ mm: [mm(true, false), mm(false, false), mm(false, true)] });
  t("a mark under the wrong activity matters when there is money in it", l.map(x => x.level).join() === "1,3,3" && l[0].rows[0].note === "12 Sep · register says Golf (present), LEX has nothing" && l[0].rows[0].see.join() === "0,ann", JSON.stringify(l[0]));
  t("the number on the tab leaves out what is only for information", M({ mm: [mm(true, false), mm(false, false), mm(false, true)] }).count === 1);
  t("one check failing doesn't lose the rest", T({ boom: true, up: { overCap: [{ di: 1, act: "K", n: 2, cap: 1 }] } }).length === 1);

  // links to Results by Date
  const R = (pupils, on) => { const window = { _bdFilter: { x: 1 } }; let term = ""; new Function("window", "pupils", "dates", "getEffectiveAllocOnDate", "buildEngMap", "normEmail", "_arName", "_termOfHalf", "_termQuickSet", "render", "di", "value", "search", "let currentTab;" + grab("function _goResultsByDate(di,value,search){", "\r\n  if(value!=null)", "_goResultsByDate") + "if(value!=null)window._bdFilter['date_'+di]=new Set([value]);}\n_goResultsByDate(di,value,search);")
    (window, pupils, D, ne => on[ne], () => ({}), e => e, e => e.split("@")[0], h => h[0] === "S" ? "Spring" : "Autumn", v => { term = v; }, () => {}, 1, "Kayak", ""); return [window._bdLinkYg, term, Object.keys(window._bdFilter).join()].join("|"); };
  t("a link to who is on an activity opens on their year and term, not on the last year looked at", R([P("a", "Year 10"), P("b", "Year 9")], { [E("a")]: "Kayak" }) === "Year 10|Spring|date_1", R([P("a", "Year 10"), P("b", "Year 9")], { [E("a")]: "Kayak" }));
  t("…and on every year if they are from more than one", R([P("a", "Year 10"), P("b", "Year 9")], { [E("a")]: "Kayak", [E("b")]: "Kayak" }).startsWith("__ALL__"));
  t("the link's year lasts only while its filter is on, and gives way to a year button", has('const _bdYgCur=window._bdLinkYg||_ygQuickGet();') && has('_ygQuickSet(val);window._bdLinkYg="";') && has('window._bdLinkYg&&!window._bdSearch&&!Object.values(window._bdFilter).some(s=>s&&s.size>0))window._bdLinkYg="";'));
  t("the calendar's columns can be found by date", has('const th2=h("th",{"data-di":String(di),style:{minWidth:"128px"'));
}

// ── summary ──────────────────────────────────────────────────────────────────
(async () => {
  try { await p0Tests(); }
  catch (e) { fail++; failures.push("v169 P0 → the simulation threw: " + e.message); console.log("  FAIL  the P0 simulation threw — " + (e.stack || e)); }
  try { await p0v175Tests(); }
  catch (e) { fail++; failures.push("v175 P0 → the simulation threw: " + e.message); console.log("  FAIL  the v175 P0 simulation threw — " + (e.stack || e)); }
  try { await p0v176Tests(); }
  catch (e) { fail++; failures.push("v176 → the tests threw: " + e.message); console.log("  FAIL  the v176 tests threw — " + (e.stack || e)); }
  try { await v177Tests(); }
  catch (e) { fail++; failures.push("v177 → the tests threw: " + e.message); console.log("  FAIL  the v177 tests threw — " + (e.stack || e)); }
  try { await v178Tests(); }
  catch (e) { fail++; failures.push("v178 → the tests threw: " + e.message); console.log("  FAIL  the v178 tests threw — " + (e.stack || e)); }
  try { await v179Tests(); }
  catch (e) { fail++; failures.push("v179 → the tests threw: " + e.message); console.log("  FAIL  the v179 tests threw — " + (e.stack || e)); }
  try { await v181Tests(); }
  catch (e) { fail++; failures.push("v181 → the tests threw: " + e.message); console.log("  FAIL  the v181 tests threw — " + (e.stack || e)); }
  try { await v182Tests(); }
  catch (e) { fail++; failures.push("v182 → the tests threw: " + e.message); console.log("  FAIL  the v182 tests threw — " + (e.stack || e)); }
  try { v183Tests(); }
  catch (e) { fail++; failures.push("v183 → the tests threw: " + e.message); console.log("  FAIL  the v183 tests threw — " + (e.stack || e)); }
  try { v184Tests(); }
  catch (e) { fail++; failures.push("v184 → the tests threw: " + e.message); console.log("  FAIL  the v184 tests threw — " + (e.stack || e)); }
  try { v185Tests(); }
  catch (e) { fail++; failures.push("v185 → the tests threw: " + e.message); console.log("  FAIL  the v185 tests threw — " + (e.stack || e)); }
  try { v187Tests(); }
  catch (e) { fail++; failures.push("v187 → the tests threw: " + e.message); console.log("  FAIL  the v187 tests threw — " + (e.stack || e)); }
  try { await v188Tests(); }
  catch (e) { fail++; failures.push("v188 → the tests threw: " + e.message); console.log("  FAIL  the v188 tests threw — " + (e.stack || e)); }
  try { await v189Tests(); }
  catch (e) { fail++; failures.push("v189 → the tests threw: " + e.message); console.log("  FAIL  the v189 tests threw — " + (e.stack || e)); }
  try { v190Tests(); }
  catch (e) { fail++; failures.push("v190 → the tests threw: " + e.message); console.log("  FAIL  the v190 tests threw — " + (e.stack || e)); }
  try { v191Tests(); }
  catch (e) { fail++; failures.push("v191 → the tests threw: " + e.message); console.log("  FAIL  the v191 tests threw — " + (e.stack || e)); }
  try { v192Tests(); }
  catch (e) { fail++; failures.push("v192 → the tests threw: " + e.message); console.log("  FAIL  the v192 tests threw — " + (e.stack || e)); }
  try { v193Tests(); }
  catch (e) { fail++; failures.push("v193 → the tests threw: " + e.message); console.log("  FAIL  the v193 tests threw — " + (e.stack || e)); }
  try { v194Tests(); }
  catch (e) { fail++; failures.push("v194 → the tests threw: " + e.message); console.log("  FAIL  the v194 tests threw — " + (e.stack || e)); }
  try { v195Tests(); }
  catch (e) { fail++; failures.push("v195 → the tests threw: " + e.message); console.log("  FAIL  the v195 tests threw — " + (e.stack || e)); }
  try { v196Tests(); }
  catch (e) { fail++; failures.push("v196 → the tests threw: " + e.message); console.log("  FAIL  the v196 tests threw — " + (e.stack || e)); }
  try { v197Tests(); }
  catch (e) { fail++; failures.push("v197 → the tests threw: " + e.message); console.log("  FAIL  the v197 tests threw — " + (e.stack || e)); }
  try { v198Tests(); }
  catch (e) { fail++; failures.push("v198 → the tests threw: " + e.message); console.log("  FAIL  the v198 tests threw — " + (e.stack || e)); }
  try { v199Tests(); }
  catch (e) { fail++; failures.push("v199 → the tests threw: " + e.message); console.log("  FAIL  the v199 tests threw — " + (e.stack || e)); }
  try { v200Tests(); }
  catch (e) { fail++; failures.push("v200 → the tests threw: " + e.message); console.log("  FAIL  the v200 tests threw — " + (e.stack || e)); }
  try { v201Tests(); }
  catch (e) { fail++; failures.push("v201 → the tests threw: " + e.message); console.log("  FAIL  the v201 tests threw — " + (e.stack || e)); }
  try { v203Tests(); }
  catch (e) { fail++; failures.push("v203 → the tests threw: " + e.message); console.log("  FAIL  the v203 tests threw — " + (e.stack || e)); }
  try { v204Tests(); }
  catch (e) { fail++; failures.push("v204 → the tests threw: " + e.message); console.log("  FAIL  the v204 tests threw — " + (e.stack || e)); }
  try { v205Tests(); }
  catch (e) { fail++; failures.push("v205 → the tests threw: " + e.message); console.log("  FAIL  the v205 tests threw — " + (e.stack || e)); }
  try { v206Tests(); }
  catch (e) { fail++; failures.push("v206 → the tests threw: " + e.message); console.log("  FAIL  the v206 tests threw — " + (e.stack || e)); }
  try { v207Tests(); }
  catch (e) { fail++; failures.push("v207 → the tests threw: " + e.message); console.log("  FAIL  the v207 tests threw — " + (e.stack || e)); }
  try { v208Tests(); }
  catch (e) { fail++; failures.push("v208 → the tests threw: " + e.message); console.log("  FAIL  the v208 tests threw — " + (e.stack || e)); }
  try { v209Tests(); }
  catch (e) { fail++; failures.push("v209 → the tests threw: " + e.message); console.log("  FAIL  the v209 tests threw — " + (e.stack || e)); }
  try { v210Tests(); }
  catch (e) { fail++; failures.push("v210 → the tests threw: " + e.message); console.log("  FAIL  the v210 tests threw — " + (e.stack || e)); }
  try { await v211Tests(); }
  catch (e) { fail++; failures.push("v211 → the tests threw: " + e.message); console.log("  FAIL  the v211 tests threw — " + (e.stack || e)); }
  try { v212Tests(); }
  catch (e) { fail++; failures.push("v212 → the tests threw: " + e.message); console.log("  FAIL  the v212 tests threw — " + (e.stack || e)); }
  try { await v213Tests(); }
  catch (e) { fail++; failures.push("v213 → the tests threw: " + e.message); console.log("  FAIL  the v213 tests threw — " + (e.stack || e)); }
  try { v214Tests(); }
  catch (e) { fail++; failures.push("v214 → the tests threw: " + e.message); console.log("  FAIL  the v214 tests threw — " + (e.stack || e)); }
  try { v215Tests(); }
  catch (e) { fail++; failures.push("v215 → the tests threw: " + e.message); console.log("  FAIL  the v215 tests threw — " + (e.stack || e)); }
  try { v216Tests(); }
  catch (e) { fail++; failures.push("v216 → the tests threw: " + e.message); console.log("  FAIL  the v216 tests threw — " + (e.stack || e)); }
  try { v217Tests(); }
  catch (e) { fail++; failures.push("v217 → the tests threw: " + e.message); console.log("  FAIL  the v217 tests threw — " + (e.stack || e)); }
  try { await v186Tests(); }
  catch (e) { fail++; failures.push("v186 → the tests threw: " + e.message); console.log("  FAIL  the v186 tests threw — " + (e.stack || e)); }
  try { await blockTests(); }
  catch (e) { fail++; failures.push("v171 blocks → the tests threw: " + e.message); console.log("  FAIL  the block tests threw — " + (e.stack || e)); }
  try { blockUseTests(); }
  catch (e) { fail++; failures.push("v172 blocks → the tests threw: " + e.message); console.log("  FAIL  the block-use tests threw — " + (e.stack || e)); }
  console.log("\n" + "═".repeat(60));
  console.log(`${pass} passed · ${fail} failed · ${skip} skipped`);
  if (failures.length) { console.log("\nFailures:"); failures.forEach(f => console.log("  • " + f)); }
  console.log("═".repeat(60));
  finished = true;
  process.exit(fail ? 1 : 0);
})();
