
(function (root) {
  "use strict";

  
  const PAL = {
    color: {
      K: "#13152b", B: "#0007cb", L: "#3a44ff", b: "#05087f", W: "#ffffff", P: "#111111", G: "#ffffff",
      C: "#faf6ee", S: "#e3dccf", s: "#bdb4a5", M: "#9aa0ff", N: "#070a2e", R: "#e0553f", r: "#b3261e",
      H: "#1c8fe3", h: "#a9d6f7", Y: "#d9a326", D: "rgba(17,17,17,0.14)", T: "#c9bfae", E: "#2a34ff",
      U: "#2b2e4a", u: "#1b1d33", V: "#f0a43a", Q: "#ff86a8", O: "#4a0d2a"
    },
    dark: {
      K: "#02031a", B: "#2a34ff", L: "#6b74ff", b: "#0007cb", W: "#ffffff", P: "#0b0c1a", G: "#ffffff",
      C: "#faf6ee", S: "#d9d1c2", s: "#a99f8f", M: "#b9bdff", N: "#02031a", R: "#ff6a4d", r: "#e0553f",
      H: "#4fb3ff", h: "#2a5a86", Y: "#f0c24a", D: "rgba(0,0,0,0.35)", T: "#b8ad9a", E: "#6b74ff",
      U: "#3a3e63", u: "#262944", V: "#f5b552", Q: "#ff9cb9", O: "#3b0a22"
    }
  };
  /* Monochrome: every key resolves to ink or paper so the silhouette and eye survive one-colour printing */
  const DARK_KEYS = "KBLbPNRrHEUuO", LIGHT_KEYS = "WGCSsMhYTVQ";
  function monoPal(ink, paper, shadow) {
    const p = {}; for (const k of DARK_KEYS) p[k] = ink; for (const k of LIGHT_KEYS) p[k] = paper; p.D = shadow; return p;
  }
  PAL.mono = monoPal("#111111", "#faf9f6", "rgba(17,17,17,0.14)");
  PAL.inverse = monoPal("#faf9f6", "#070a2e", "rgba(255,255,255,0.14)");
  PAL.brand = monoPal("#0007cb", "#faf9f6", "rgba(0,7,203,0.14)");
  /* Silhouette test: every drawn pixel becomes ink, so only the outline shape is left to recognise */
  PAL.silhouette = monoPal("#111111", "#111111", "rgba(0,0,0,0)");

  /* Parallel Futures fork: root "0", branches "1" "2" "3"; the branch being compared is lit */
  const FORK = ["....11", "...1..", "000222", "...3..", "....33"];
  const FORK_SM = ["..1", "02.", "..3"]; // not used by default, kept for small sizes

  /* ───────────── Mascot sprite ───────────── */
  const C = {};

  /* A · Little guardian ─ round body, scarf, cowlick. Warm, character-led, the most "friend" of the four. */
  C.O = {
    id: "O", num: "02", name: "Oculet",
    w: 32, h: 32, mirrorMap: { L: "b" }, pants: "ink", 
    half: [
      "................",
      "...............K",
      "..............KC",
      "..............KC",
      ".............KCC",
      "..K........KKKCC",
      "..KK.....KKLLBBB",
      "..KBK...KLLBBBBB",
      "..KBBK.KLBBBBBBB",
      "..KLBBKLBBBBBBBB",
      "...KLBBLBBBBBBBB",
      "....KLBBBBBBBBBB",
      "....KLBBBBBBBBBB",
      "....KLBBBBBBBBBB",
      "....KLBBBBBBBBBB",
      "....KLBBBBBBBBBB",
      "....KLBBBBBBBBBB",
      "..KKKLBBBBBBBBBB",
      ".KLBKLBBBBBBBBBB",
      ".KLBKBBBBBBBBBBB",
      ".KLBKBBBBBBBBBBB",
      ".KLBKBBBBBBBBBBB",
      ".KLBKBBBBBBBBBBB",
      "KLBBBKVVVVVVVVVV",
      "KLBBBKUUUUUUUUUU",
      "KBBBBKUUUUUUUUUU",
      ".KKKKKuuuuuuK...",
      "......KbbbbK....",
      "......KbbbbK....",
      ".....KbbbbbbK...",
      ".....KKKKKKKK...",
      "......DDDDDDDDDD"
    ],
    overlays: [
      { x: 16, y: 2, rows: ["S", "S", "SS", "SS"] },                       // horn shading on the right
      { x: 7, y: 17, rows: ["QQ..............QQ"] },                       // blush
      { x: 14, y: 23, rows: ["CCCC"] }                                     // belt buckle (one body row below the mouth keeps them apart)
    ],
    alts: {
      clearArm: { x: 27, y: 17, rows: ["K____", "K____", "K____", "K____", "K____", "K____", "_____", "_____", "_____", "_____"] },
      waveA: { x: 26, y: 11, rows: ["..KKK.", ".KLLLK", ".KLLLK", "..KLK.", "..KLK.", ".KLK..", ".KK..."] },
      waveB: { x: 26, y: 11, rows: ["..KKKK", "..KLLK", "..KLLK", "..KLK.", ".KLK..", ".KLK..", ".KK..."] }
    },
    eye: {
      x: 10, y: 10, sclera: "W", lid: "B", lidLine: "K",
      mask: ["..WWWWWWWW..", ".WWWWWWWWWW.", "WWWWWWWWWWWW", "WWWWWWWWWWWW", "WWWWWWWWWWWW", ".WWWWWWWWWW.", "..WWWWWWWW.."],
      closed: ["............", "............", "............", "KK........KK", "..KKKKKKKK..", "............", "............"],
      happy: ["............", "............", "...KKKKKK...", "..K......K..", ".K........K.", "............", "............"],
      pupils: {
        n: { home: [4, 1], rows: [".PPP.", "PPPGP", "PPPPP", "PPPPP", ".PPP."] },
        s: { home: [5, 2], rows: ["PP", "PP"] },
        l: { home: [3, 0], rows: [".PPPP.", "PPPPGP", "PPPPPP", "PPPPPP", "PGPPPP", ".PPPP."] }
      }
    },
    parts: {
      brow: { x: 12, y: 7, def: "arch", v: {
        arch: { rows: ["..KKKK..", ".K....K.", "K......K"] },
        up: { y: 6, rows: ["..KKKK..", ".K....K.", "K......K"] },
        flat: { y: 8, rows: ["KKKKKKKK"] },
        tilt: { y: 7, rows: ["......KK", "..KKKK..", "KK......"] }
      } },
      mouth: { x: 10, y: 18, def: "smile", v: {
        grin: { rows: ["............", "K..........K", ".KW......WK.", "..KKKKKKKK.."] },
        smile: { rows: ["KKKKKKKKKKKK", "KWOOOOOOOOWK", ".KOOQQQQOOK.", "..KKKKKKKK.."] },
        o: { rows: ["....KKKK....", "...KOOOOK...", "...KOQQOK...", "....KKKK...."] },
        smirk: { rows: ["............", "..........K.", "...KWKKKKK..", "............"] }
      } }
    },
    breatheRow: 6,
    extras: {
      bang: { x: 25, y: 0, rows: ["RR", "RR", "RR", "RR", "rr", "..", "RR"] },
      fork: { x: 24, y: 0, fork: true }
    },
    favicon: {
      w: 16, h: 16, mirrorMap: { L: "b" },
      half: [
        ".......K",
        "......KC",
        "K...KKKC",
        "KK.KLBBB",
        "KBKLBWWW",
        ".KBBWWWW",
        "..KBWWWW",
        "..KBWWWW",
        "..KBBWWW",
        "..KQBBBB",
        "..KBKKKK",
        ".KLBBKQQ",
        ".KLBBBBB",
        ".KKKUUUU",
        "...KbbK.",
        "...KKKK."
      ],
      overlays: [{ x: 8, y: 1, rows: ["S", "S"] }, { x: 7, y: 5, rows: ["PP", "PP"] }]
    },
    states: function () {
      const G = { mouth: "grin", brow: "arch" }, H = { mouth: "smile", brow: "arch" }, x = (a, b) => Object.assign({}, a, b);
      const blinks = (base) => blinkSeq(base);
      const wave = { alt: ["clearArm", "waveA"] }, wave2 = { alt: ["clearArm", "waveB"] };
      return {
        idle: [x(G, { ms: 700 }), x(G, { ms: 700, breathe: true }), x(H, { ms: 650 }), x(H, { ms: 650, breathe: true }),
          x(H, { ms: 140, brow: "up" }), x(H, { ms: 140 }), x(H, { ms: 140, brow: "up" }), x(H, { ms: 450 }), ...blinks(G), x(G, { ms: 500 })],
        blink: [x(G, { ms: 900 }), ...blinks(G), x(H, { ms: 700 }), ...blinks(H), x(G, { ms: 300 })],
        observe: [x(G, { ms: 300, brow: "flat" }),
          x(G, { ms: 110, dx: -1, brow: "flat" }), x(G, { ms: 760, dx: -3, lid: 1, brow: "flat" }),
          x(G, { ms: 110, dx: -1, brow: "flat" }), x(G, { ms: 260, brow: "arch" }),
          x(G, { ms: 110, dx: 1, brow: "flat" }), x(G, { ms: 760, dx: 3, lid: 1, brow: "flat" }),
          x(G, { ms: 110, dx: 1, brow: "flat" }), x(H, { ms: 300 }), ...blinks(G)],
        alert: [x(G, { ms: 500 }),
          { ms: 90, pupil: "l", bob: -1, brow: "up", mouth: "o" },
          { ms: 130, pupil: "s", bob: -2, brow: "up", mouth: "o", extras: ["bang"] },
          { ms: 70, pupil: "s", sx: 1, brow: "up", mouth: "o", extras: ["bang"] },
          { ms: 70, pupil: "s", sx: -1, brow: "up", mouth: "o", extras: ["bang"] },
          { ms: 70, pupil: "s", sx: 1, brow: "up", mouth: "o", extras: ["bang"] },
          { ms: 900, pupil: "s", brow: "up", mouth: "o", extras: ["bang"] },
          { ms: 500, brow: "flat", mouth: "smirk", extras: ["bang"] }],
        futures: [
          { ms: 420, lid: 1, dy: -1, dx: 1, brow: "tilt", mouth: "smirk", extras: ["fork"], lit: 0 },
          { ms: 640, lid: 1, dy: -1, dx: 3, brow: "tilt", mouth: "smirk", extras: ["fork"], lit: 1 },
          { ms: 640, lid: 1, dy: 0, dx: 3, brow: "tilt", mouth: "smirk", extras: ["fork"], lit: 2 },
          { ms: 640, lid: 1, dy: 1, dx: 3, brow: "tilt", mouth: "smirk", extras: ["fork"], lit: 3 },
          { ms: 300, brow: "up", mouth: "grin", extras: ["fork"], lit: 0 },
          x(H, { ms: 500 })],
        hello: [x(H, { ms: 300 }), x(H, x(wave, { ms: 220, happy: true })), x(H, x(wave2, { ms: 220, happy: true })), x(H, x(wave, { ms: 220, happy: true })),
          x(H, x(wave2, { ms: 220, happy: true })), x(H, x(wave, { ms: 220, happy: true })), x(H, x(wave2, { ms: 260, happy: true })),
          x(H, x(wave, { ms: 500, brow: "up" })), x(H, { ms: 500 })]
      };
    }
  };

  /* ───────────── States (frame lists). ms = hold time. Each frame defines pose and duration. ─────────────
     Frame keys: dx dy (pupil offset), pupil n|s|l, lid (rows covered), closed, breathe, bob (whole sprite y), sx (shake x),
     raise (C only: neck lifts head), alt (named overlay), extras [names], lit (fork branch 0..3), sclera (override key) */
  const blinkSeq = (base) => [Object.assign({}, base, { ms: 60, lid: 3 }), Object.assign({}, base, { ms: 110, closed: true }), Object.assign({}, base, { ms: 60, lid: 3 })];

  function states(c) {
    if (c.states) return c.states();
    const big = c.w >= 32, far = big ? 3 : c.id === "D" ? 2 : 3, up = big ? 2 : c.id === "D" ? 2 : 2;
    const ex = (n) => (c.extras[n] ? [n] : []);
    const idle = c.id === "C"
      ? [{ ms: 700 }, { ms: 700, raise: 1 }, { ms: 700 }, { ms: 700, raise: 1 }, ...blinkSeq({}), { ms: 500 }]
      : [{ ms: 650 }, { ms: 650, breathe: true, alt: "knot2" }, { ms: 650 }, { ms: 650, breathe: true, alt: "knot2" }, ...blinkSeq({}), { ms: 450 }];
    const blink = [{ ms: 900 }, ...blinkSeq({}), { ms: 700 }, ...blinkSeq({}), { ms: 300 }];
    const R = c.id === "C" ? 2 : 0;
    const observe = [
      { ms: 300, raise: R },
      { ms: 110, dx: -1, raise: R }, { ms: 760, dx: -far, lid: 1, raise: R },
      { ms: 110, dx: -1, raise: R }, { ms: 260, dx: 0, raise: R },
      { ms: 110, dx: 1, raise: R }, { ms: 760, dx: far, lid: 1, raise: R },
      { ms: 110, dx: 1, raise: R }, { ms: 260, dx: 0, raise: R },
      ...blinkSeq({ raise: R })
    ];
    const al = ex("bang").concat(c.id === "C" ? ["led"] : []);
    const alert = [
      { ms: 500 },
      { ms: 90, pupil: "l", bob: -1 },
      { ms: 130, pupil: "s", bob: -2, extras: al, raise: c.id === "C" ? 2 : 0 },
      { ms: 70, pupil: "s", bob: 0, sx: 1, extras: al, raise: c.id === "C" ? 2 : 0 },
      { ms: 70, pupil: "s", bob: 0, sx: -1, extras: al, raise: c.id === "C" ? 2 : 0 },
      { ms: 70, pupil: "s", bob: 0, sx: 1, extras: al, raise: c.id === "C" ? 2 : 0 },
      { ms: 900, pupil: "s", bob: 0, extras: al, raise: c.id === "C" ? 2 : 0 },
      { ms: 400, pupil: "n", extras: ex("bang"), raise: c.id === "C" ? 1 : 0 }
    ];
    const fk = ex("fork"), sc = c.id === "C" ? "H" : null;
    const futures = [
      { ms: 420, lid: 1, dy: -1, dx: 1, extras: fk, lit: 0, sclera: sc },
      { ms: 640, lid: 1, dy: -up, dx: far - 1, extras: fk, lit: 1, sclera: sc },
      { ms: 640, lid: 1, dy: -up + 1, dx: far, extras: fk, lit: 2, sclera: sc },
      { ms: 640, lid: 1, dy: 0, dx: far, extras: fk, lit: 3, sclera: sc },
      { ms: 260, lid: 2, dy: -1, dx: 1, extras: fk, lit: 0, sclera: sc },
      { ms: 500, dx: 0, dy: 0 }
    ];
    if (c.id === "D") futures.forEach((f, i) => { if (f.extras) f.dx = [0, -2, 0, 2, 0][i] ?? 0; if (f.extras) f.dy = -1; });
    return { idle, blink, observe, alert, futures };
  }
  const STATE_INFO = {
    idle: { label: "Idle", note: "Breath and the occasional blink. Used at rest: nav hover, empty states, onboarding." },
    blink: { label: "Blink", note: "Two blinks. The smallest sign of life, safe at favicon and 24 px sizes." },
    observe: { label: "Observing", note: "The eye scans left and right. In the hero it follows records crossing the scanner." },
    alert: { label: "Alert", note: "Startle, constrict, vermilion mark. Reserved for a confirmed finding; never decorative." },
    futures: { label: "Comparing futures", note: "Looks across three branches in turn. Blueprint colour, used only with Parallel Futures." }
  };

  /* ───────────── Engine ───────────── */
  function expand(def) {
    const hw = def.w / 2;
    return def.half.map((row, y) => {
      if (row.length !== hw) throw new Error(`${def.id || "favicon"} half row ${y} has ${row.length} chars, expected ${hw}`);
      const right = row.split("").reverse().map((k) => (def.mirrorMap && def.mirrorMap[k]) || k);
      return row.split("").concat(right);
    });
  }
  function paint(g, ov) {
    ov.rows.forEach((row, j) => row.split("").forEach((k, i) => {
      const y = ov.y + j, x = ov.x + i; if (k === "." || k === " " || !g[y] || x < 0 || x >= g[y].length) return;
      g[y][x] = k === "_" ? "." : k;
    }));
  }
  function drawEye(g, c, f) {
    const e = c.eye, H = e.mask.length;
    const isW = (i, j) => e.mask[j] && e.mask[j][i] === "W";
    if (f.closed || (f.happy && e.happy)) {
      e.mask.forEach((row, j) => row.split("").forEach((k, i) => { if (k === "W") g[e.y + j][e.x + i] = e.lid; }));
      paint(g, { x: e.x, y: e.y, rows: f.closed ? e.closed : e.happy });
      return;
    }
    const scl = f.sclera || e.sclera;
    e.mask.forEach((row, j) => row.split("").forEach((k, i) => { if (k === "W") g[e.y + j][e.x + i] = scl; }));
    const p = e.pupils[f.pupil || "n"], px = p.home[0] + (f.dx || 0), py = p.home[1] + (f.dy || 0);
    p.rows.forEach((row, j) => row.split("").forEach((k, i) => {
      if (k === "." || !isW(px + i, py + j)) return; g[e.y + py + j][e.x + px + i] = k;
    }));
    if (e.post) paint(g, { x: e.x, y: e.y, rows: e.post.rows.map((r, j) => r.split("").map((k, i) => (k !== "." && isW(i, j) && g[e.y + j][e.x + i] === scl ? k : ".")).join("")) });
    const lid = Math.min(f.lid || 0, H);
    for (let j = 0; j < lid; j++) e.mask[j].split("").forEach((k, i) => { if (k === "W") g[e.y + j][e.x + i] = j === lid - 1 ? e.lidLine : e.lid; });
  }
  function forkRows(lit, dim) {
    return FORK.map((r) => r.split("").map((k) => (k === "." ? "." : k === "0" || +k === lit ? "H" : dim ? "h" : "h")).join(""));
  }
  function compose(c, f) {
    f = f || {};
    let g = expand(c);
    (c.overlays || []).forEach((o) => paint(g, o));
    [].concat(f.alt || []).forEach((a) => { if (c.alts && c.alts[a]) paint(g, c.alts[a]); });
    if (c.eye) drawEye(g, c, f);
    /* expression parts (brow, mouth): each frame names a variant, or the part's default is used */
    if (c.parts) Object.entries(c.parts).forEach(([name, part]) => {
      const v = part.v[f[name] || part.def]; if (v) paint(g, { x: v.x != null ? v.x : part.x, y: v.y != null ? v.y : part.y, rows: v.rows });
    });
    const W = c.w, H = c.h, blank = () => Array(W).fill(".");
    if (f.breathe && c.breatheRow != null) { g.splice(c.breatheRow, 1); g.unshift(blank()); }
    if (f.raise && c.raise) {
      const n = f.raise, top = c.raise.top, neck = c.raise.neck;
      const head = g.slice(0, top + 1);
      for (let y = 0; y <= top; y++) g[y] = blank();
      head.forEach((row, y) => { if (y - n >= 0) g[y - n] = row; });
      for (let y = top - n + 1; y <= top; y++) g[y] = neck.slice();
    }
    // separate ground shadow so bobbing lifts the body, not the shadow
    const shadow = g.map((row) => row.map((k) => (k === "D" ? "D" : ".")));
    let body = g.map((row) => row.map((k) => (k === "D" ? "." : k)));
    if (f.bob) { const n = f.bob; body = body.map((_, y) => (body[y - n] ? body[y - n].slice() : blank())); }
    if (f.sx) body = body.map((row) => { const r = row.slice(); if (f.sx > 0) { r.pop(); r.unshift("."); } else { r.shift(); r.push("."); } return r; });
    g = body.map((row, y) => row.map((k, x) => (k === "." ? shadow[y][x] : k)));
    (f.extras || []).forEach((name) => {
      const ex = c.extras[name]; if (!ex) return;
      if (ex.fork) paint(g, { x: ex.x, y: ex.y, rows: forkRows(f.lit || 0) });
      else if (ex.dots) paint(g, { x: ex.x, y: ex.y, rows: [[1, 2, 3].map((i) => (i === f.lit ? "H" : "h")).join("..") ] });
      else paint(g, ex.followRaise && f.raise ? Object.assign({}, ex, { y: ex.y - f.raise }) : ex);
    });
    return g;
  }
  function composeStatic(def) { const g = expand(Object.assign({ id: "favicon" }, def)); (def.overlays || []).forEach((o) => paint(g, o)); return g; }
  function favicon(c) { return c.favicon ? composeStatic(c.favicon) : compose(c, {}); }

  /* Mascot palette: applies its swaps (light/dark refer to the one-colour palette's paper/ink) */
  
  const PANTS = {
    ink: { label: "Ink shorts, marigold belt", color: { U: "#2b2e4a", u: "#1b1d33", V: "#f0a43a" }, dark: { U: "#3a3e63", u: "#262944", V: "#f5b552" } },
    marigold: { label: "Marigold shorts, ink belt", color: { U: "#f0a43a", u: "#c77d16", V: "#13152b" }, dark: { U: "#f5b552", u: "#d08a22", V: "#02031a" } },
    leather: { label: "Leather shorts, ink belt", color: { U: "#9a6a3c", u: "#74502b", V: "#13152b" }, dark: { U: "#b07c49", u: "#8a5f35", V: "#02031a" } }
  };
  let pantsChoice = null;
  function palFor(id, name) {
    if (typeof name === "object") return name;
    let base = PAL[name || "color"]; const sw = C[id] && C[id].palSwap && C[id].palSwap[name || "color"];
    const pk = C[id] && C[id].pants && (name === "color" || name === "dark" || !name) ? PANTS[pantsChoice || C[id].pants] : null;
    if (pk) base = Object.assign({}, base, pk[name || "color"]);
    if (!sw) return base;
    const p = Object.assign({}, base); Object.entries(sw).forEach(([k, v]) => (p[k] = v === "light" ? base.W : v === "dark" ? base.K : v)); return p;
  }

  /* SVG: one rect per horizontal run of the same colour */
  function toSVG(g, palName, opts) {
    opts = opts || {}; const pal = typeof palName === "object" ? palName : PAL[palName || "color"]; const h = g.length, w = g[0].length;
    let out = "";
    g.forEach((row, y) => { let x = 0; while (x < w) { const k = row[x]; let e = x + 1; while (e < w && row[e] === k) e++; if (k !== "." && pal[k] && !(opts.noShadow && k === "D")) out += `<rect x="${x}" y="${y}" width="${e - x}" height="1" fill="${pal[k]}"/>`; x = e; } });
    const size = opts.size ? ` width="${opts.size}" height="${opts.size * h / w}"` : "";
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"${size} shape-rendering="crispEdges"${opts.title ? ` role="img" aria-label="${opts.title}"` : ' aria-hidden="true"'}>${opts.title ? `<title>${opts.title}</title>` : ""}${out}</svg>`;
  }
  function toCanvas(cv, g, palName, scale, opts) {
    opts = opts || {}; const pal = typeof palName === "object" ? palName : PAL[palName || "color"]; const h = g.length, w = g[0].length, s = scale || 1;
    if (!opts.keepSize) { cv.width = w * s; cv.height = h * s; }
    const ctx = cv.getContext("2d"); ctx.clearRect(0, 0, cv.width, cv.height);
    g.forEach((row, y) => row.forEach((k, x) => { if (k !== "." && pal[k] && !(opts.noShadow && k === "D")) { ctx.fillStyle = pal[k]; ctx.fillRect(x * s, y * s, s, s); } }));
    return cv;
  }

  /* Original 5×7 lowercase pixel wordmark */
  const GLYPHS = {
    o: ["....", "....", ".XX.", "X..X", "X..X", "X..X", ".XX."],
    c: ["....", "....", ".XXX", "X...", "X...", "X...", ".XXX"],
    u: ["....", "....", "X..X", "X..X", "X..X", "X..X", ".XXX"],
    l: ["XX.", ".X.", ".X.", ".X.", ".X.", ".X.", ".XX"],
    e: ["....", "....", ".XX.", "X..X", "XXXX", "X...", ".XXX"],
    t: [".X..", ".X..", "XXX.", ".X..", ".X..", ".X..", "..XX"]
  };
  function pixelWord(word, color, scale) {
    let x = 0, out = ""; const s = scale || 1;
    word.split("").forEach((ch) => { const gl = GLYPHS[ch]; gl.forEach((row, y) => row.split("").forEach((k, i) => { if (k === "X") out += `<rect x="${x + i}" y="${y}" width="1" height="1"/>`; })); x += gl[0].length + 1; });
    const w = x - 1;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} 7" width="${w * s}" height="${7 * s}" shape-rendering="crispEdges" fill="${color}" role="img" aria-label="oculet"><title>oculet</title>${out}</svg>`;
  }

  const EXTRA_STATE_INFO = { hello: { label: "Hello", note: "A happy wave with closed, smiling eye. Onboarding, the guided demo welcome and a verified resolution." } };
  const OC = { PAL, C, palFor, PANTS, setPants: (k) => { pantsChoice = PANTS[k] ? k : null; }, getPants: () => pantsChoice, EXTRA_STATE_INFO,
    stateInfo: (s) => STATE_INFO[s] || EXTRA_STATE_INFO[s], ORDER: ["O"], STATE_INFO, states: (id) => states(C[id]), compose: (id, f) => compose(C[id], f), favicon: (id) => favicon(C[id]), toSVG, toCanvas, pixelWord, FORK, FORK_SM };
  if (typeof module !== "undefined" && module.exports) module.exports = OC; else root.OC = OC;
})(typeof window !== "undefined" ? window : globalThis);
