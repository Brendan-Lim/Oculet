
// 6C: browser globals are shadowed inside the module so unmounting the React page stops every loop and listener.
export function mountLanding() {
  let alive = true; const __ls = [], __obs = [], __ivs = [];
  const addEventListener = (t, f, o) => { window.addEventListener(t, f, o); __ls.push([window, t, f]); };
  
  const requestAnimationFrame = (f) => (alive ? window.requestAnimationFrame((t) => { if (alive) f(t); }) : 0);
  const setTimeout = (f, ms) => window.setTimeout(() => { if (alive) f(); }, ms);
  const setInterval = (f, ms) => { const id = window.setInterval(() => { if (alive) f(); }, ms); __ivs.push(id); return id; };
  const IntersectionObserver = class extends window.IntersectionObserver { constructor(cb, o) { super((...a) => { if (alive) cb(...a); }, o); __obs.push(this); } };
  const document = new Proxy(window.document, { get(t, k) { if (k === "addEventListener") return (ty, f, o) => { t.addEventListener(ty, f, o); __ls.push([t, ty, f]); }; const v = Reflect.get(t, k); return typeof v === "function" ? v.bind(t) : v; } });

  const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const RM = WF.reduced();
  const ARROW = `<svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6H10M7 3L10 6 7 9" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
  // 6C: the design-study banner is removed from the production page
  void ("01 · Public landing page", "Illustrative motion on synthetic records · nothing computed · survey figures checked against sources");
  Oculet.applyHead();
  $("#lbrand").innerHTML = WF.lockup(32); $("#lbrand").setAttribute("aria-label", "Oculet home");
  $("#lfootB").innerHTML = WF.lockup(24);
  $$(".hero-cta .btn--primary").forEach((b) => (b.innerHTML = "See Oculet in action " + ARROW));
  $("#brReplay").innerHTML = WF.glyph("replay", 12) + " Replay";

  /* ───────── 1 · HERO SCANNER (MotionSites Scanner Comparison, adapted) ───────── */
  const scan = $("#scan"), belt = $("#belt"), fx = $("#fx"), sg = $("#scanGraph"), sgNodes = $("#sgNodes"), sgSvg = $("#sgSvg");
  const REC = {
    contract: { dep: "sales", kind: "Commitment", t: WF.names.onboarding, m: "Due 11 Dec · customer", at: [0.40, 0.0] },
    customer: { dep: "sales", kind: "Customer", t: WF.names.existingCustomer, m: "1 commitment", at: [0.66, 0.28] },
    lead: { dep: "sales", kind: "Lead", t: WF.names.pilotProspect, m: "Potential, not qualified", at: [0.66, 0.53] },
    campaign: { dep: "marketing", kind: "Task", t: "Launch campaign", m: "Depends on the release", at: [0.40, 0.68] },
    res: { dep: "finance", kind: "Reservation", t: "Campaign ads", m: "60 test credits held", at: [0.04, 0.0] },
    release: { dep: "engineering", kind: "Milestone", t: "Release 2.0", m: '<span style="text-decoration:line-through;opacity:.7">9 Dec</span> → 14 Dec', at: [0.05, 0.40] }
  };
  const EDG = [["contract", "release"], ["campaign", "release"], ["contract", "customer"]];
  const CARDS = [
    { agent: "S", who: "Sales agent", rt: "Codex", src: "MCP", cls: "", recs: ["contract", "customer"], badge: ["Commitment", "validated"],
      body: `<pre><span class="k">record_commitment</span>(\n  entity: <span class="s">"contract"</span>,\n  customer: <span class="s">"existing-customer"</span>,\n  due_at: <span class="s">"2026-12-11T09:00"</span>,\n  requires: <span class="s">"release"</span>)</pre>` },
    { agent: null, who: "Test inbox", rt: "Gmail", src: "Gmail", cls: "card--mail", recs: ["lead"], badge: ["Lead", "potential"],
      body: `<div class="mail-s">Re: Your pilot</div><p>Thanks, this looks useful. Before we commit, can you support audit log export in the pilot?</p>` },
    { agent: "M", who: "Marketing agent", rt: "Codex · session 2", src: "MCP", cls: "", recs: ["campaign"], badge: ["Task", "validated"],
      body: `<pre><span class="k">report_activity</span>(\n  task: <span class="s">"Launch campaign"</span>,\n  depends_on: <span class="s">"release"</span>,\n  status: <span class="s">"scheduled"</span>)</pre>` },
    { agent: "M", who: "Marketing agent", rt: "Codex · session 2", src: "MCP", cls: "", recs: ["res"], badge: ["Reservation", "60 / 100"],
      body: `<pre><span class="k">reserve_budget</span>(\n  resource: <span class="s">"budget"</span>,\n  quantity: <span class="s">60</span>,\n  purpose: <span class="s">"Campaign ads"</span>)\n<span class="c"># ok · capacity 100</span></pre>` },
    { agent: "E", who: "Engineering agent", rt: "Claude Code", src: "MCP", cls: "card--term", recs: ["release"], badge: ["Milestone", "changed"],
      body: `<pre><span class="c">$ claude · engineering</span>\n<span class="k">update_milestone</span>(\n  entity: <span class="s">"release"</span>,\n  available_at: <span class="s">"2026-12-14T09:00"</span>)\n<span class="c"># was 2026-12-09</span></pre>` }
  ];
  const GAP = 340, CW = () => (innerWidth < 900 ? 230 : 300);
  belt.innerHTML = CARDS.map((c, i) => `<article class="card ${c.cls}" data-i="${i}"><div class="card-h">${WF.cardIcon(c)}<div><b>${c.who}</b><small>${c.rt}</small></div><span class="card-src">${c.src}</span></div>${c.body}</article>`).join("");
  const cardEls = $$(".card", belt);
  sgNodes.innerHTML = Object.entries(REC).map(([id, r]) => `<div class="sg-n dep-${r.dep}" data-id="${id}" style="opacity:0"><span class="gn-ic">${WF.kindIcon(r.kind, 16)}</span><span><small>${r.kind}</small><b>${r.t}</b><span class="sg-m">${r.m}</span></span></div>`).join("");
  const nodeEl = (id) => $(`.sg-n[data-id="${id}"]`, sgNodes);
  const S = { off: 0, speed: 118, slow: false, paused: false, docked: {}, impact: false, holdUntil: 0, parts: [], loopT: 0, drag: null, visible: true };
  let W = 0, H = 0, SX = 0, dpr = 1, ctx = fx.getContext("2d");
  function measure() { const r = scan.getBoundingClientRect(); W = r.width; H = r.height; SX = Math.round(W * 0.5); dpr = Math.min(2, devicePixelRatio || 1); fx.width = W * dpr; fx.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); sgSvg.setAttribute("viewBox", `0 0 ${SX} ${H}`); Object.keys(S.docked).forEach((id) => placeDocked(id)); drawEdges(); }
  function dockPos(id) { const r = REC[id]; return [Math.round(r.at[0] * SX), Math.round(r.at[1] * (H - 120) + 52)]; }
  function placeDocked(id) { const [x, y] = dockPos(id), el = nodeEl(id); el.style.transform = `translate(${x}px,${y}px)`; }
  function dock(id, fromY, delay) {
    const el = nodeEl(id), [x, y] = dockPos(id); S.docked[id] = true;
    if (RM) { el.style.opacity = 1; placeDocked(id); drawEdges(); return; }
    /* Creative Clutter: identity-preserving flight into the arrangement, power3.inOut, small stagger */
    el.animate([{ opacity: 0, transform: `translate(${SX - 30}px,${fromY - 26}px) scale(.55)` }, { opacity: 1, offset: 0.25 }, { opacity: 1, transform: `translate(${x}px,${y}px) scale(1)` }], { duration: 1150, delay, easing: "cubic-bezier(.65,0,.35,1)", fill: "both" }).onfinish = () => { el.style.opacity = 1; placeDocked(id); el.getAnimations().forEach((a) => a.cancel()); drawEdges(true); };
  }
  function undock(id) { const el = nodeEl(id); delete S.docked[id]; el.getAnimations().forEach((a) => a.cancel()); el.style.opacity = 0; el.classList.remove("is-hit", "is-ok", "is-changed"); const st = el.querySelector(".sg-stamp"); if (st) st.remove(); drawEdges(); }
  function center(id, side) { const [x, y] = dockPos(id), el = nodeEl(id), w = el.offsetWidth, h = el.offsetHeight; return side === "l" ? [x, y + h / 2] : side === "r" ? [x + w, y + h / 2] : [x + w / 2, y + h / 2]; }
  function epath(a, b) {
    const ea = nodeEl(a), eb = nodeEl(b), [ax, ay] = dockPos(a), [bx, by] = dockPos(b), aw = ea.offsetWidth, ah = ea.offsetHeight, bw = eb.offsetWidth, bh = eb.offsetHeight;
    const gapR = bx - (ax + aw), gapL = ax - (bx + bw);
    if (gapR > 24 || gapL > 24) { const left = gapL > 24; const s = [left ? ax : ax + aw, ay + ah / 2], t = [left ? bx + bw : bx, by + bh / 2]; const c = Math.max(40, Math.abs(t[0] - s[0]) * 0.45) * (left ? -1 : 1); return `M${s[0]},${s[1]} C${s[0] + c},${s[1]} ${t[0] - c},${t[1]} ${t[0]},${t[1]}`; }
    const down = by > ay; const s = [ax + aw * 0.7, down ? ay + ah : ay], t = [bx + bw * 0.3, down ? by : by + bh]; const c = Math.max(30, Math.abs(t[1] - s[1]) * 0.5) * (down ? 1 : -1);
    return `M${s[0]},${s[1]} C${s[0]},${s[1] + c} ${t[0]},${t[1] - c} ${t[0]},${t[1]}`;
  }
  function drawEdges(anim) {
    sgSvg.querySelectorAll(".sg-e").forEach((p) => { const [a, b] = p.dataset.k.split(">"); if (!(S.docked[a] && S.docked[b])) p.remove(); });
    EDG.forEach(([a, b]) => {
      if (!(S.docked[a] && S.docked[b])) return;
      let p = sgSvg.querySelector(`[data-k="${a}>${b}"]`);
      const isNew = !p; if (!p) { p = document.createElementNS("http://www.w3.org/2000/svg", "path"); p.setAttribute("class", "sg-e"); p.dataset.k = `${a}>${b}`; sgSvg.prepend(p); }
      p.setAttribute("d", epath(a, b));
      if (isNew && anim && !RM) { const L = p.getTotalLength(); p.style.strokeDasharray = L; p.animate([{ strokeDashoffset: L }, { strokeDashoffset: 0 }], { duration: 700, easing: "cubic-bezier(.2,.8,.2,1)" }).onfinish = () => (p.style.strokeDasharray = ""); }
    });
  }
  function stamp(id, html) { const el = nodeEl(id); if (el.querySelector(".sg-stamp")) return; const s = document.createElement("span"); s.className = "sg-stamp"; s.innerHTML = html; el.appendChild(s); if (!RM) s.animate([{ transform: "translateY(-14px) scale(1.4)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 420, easing: "cubic-bezier(.2,.8,.2,1.4)" }); }
  async function runImpact() {
    S.impact = true; const cap = $("#sgCapT");
    nodeEl("release").classList.add("is-changed");
    cap.textContent = "Release 2.0 moved. Following what depends on it…";
    await WF.sleep(500);
    /* Dotted Path Traveller: traveller placed from the real edge geometry; impact runs from the change outward */
    const trav = async (k, cls) => { const p = sgSvg.querySelector(`[data-k="${k}"]`); if (!p) return; const L = p.getTotalLength(); const c = document.createElementNS("http://www.w3.org/2000/svg", "circle"); c.setAttribute("r", 7); c.setAttribute("class", "sg-trav"); sgSvg.appendChild(c); p.classList.add("is-hot");
      await WF.tween(900, (v) => { const pt = p.getPointAtLength(L * (1 - v)); c.setAttribute("cx", pt.x); c.setAttribute("cy", pt.y); }); c.remove(); if (cls) p.classList.add(cls); };
    await Promise.all([trav("contract>release", "is-conf"), WF.sleep(250).then(() => trav("campaign>release"))]);
    if (!S.impact) return;
    nodeEl("contract").classList.add("is-hit"); stamp("contract", WF.mark("confirmed", "CF-01 Timeline"));
    nodeEl("campaign").classList.add("is-ok"); stamp("campaign", WF.mark("clear", "moves with release"));
    cap.textContent = "Due 11 Dec, three days before 14 Dec. Found before anyone acted.";
    S.holdUntil = performance.now() + (RM ? 0 : 4200);
  }
  function resetLoop() { Object.keys(S.docked).forEach(undock); S.impact = false; S.off = -(60 + CW() * 0.5); $("#sgCapT").textContent = "Records arrive as agents report"; }
  /* particles */
  function emit(y0, y1, n) { for (let i = 0; i < n; i++) S.parts.push({ x: SX - 2, y: y0 + Math.random() * (y1 - y0), vx: -(40 + Math.random() * 150), vy: (Math.random() - 0.5) * 26, life: 0, max: 0.5 + Math.random() * 0.8, r: 0.6 + Math.random() * 1.8, c: Math.random() < 0.55 ? "255,255,255" : "150,158,255" }); }
  function drawParts(dt) { ctx.clearRect(0, 0, W, H); S.parts = S.parts.filter((p) => (p.life += dt) < p.max); S.parts.forEach((p) => { p.x += p.vx * dt; p.y += p.vy * dt; const a = 1 - p.life / p.max; ctx.fillStyle = `rgba(${p.c},${a.toFixed(3)})`; ctx.fillRect(p.x, p.y, p.r, p.r); }); }
  function frame(dt) {
    const cw = CW(), now = performance.now();
    if (S.impact && now > S.holdUntil && S.holdUntil && !S.drag) { S.holdUntil = 0; resetLoop(); }
    if (!S.paused && !S.drag && !(S.impact && S.holdUntil)) S.off -= S.speed * (S.slow ? 0.35 : 1) * dt;
    cardEls.forEach((el, i) => {
      const x = SX + 60 + i * GAP + S.off;
      el.style.transform = `translate3d(${x}px,0,0)`;
      const cut = Math.max(0, Math.min(cw, SX - x));
      el.style.clipPath = cut > 0 ? `inset(0 0 0 ${cut}px round 18px)` : "";
      el.style.visibility = cut >= cw ? "hidden" : "visible";
      const crossed = x < SX;
      const r = el.getBoundingClientRect(), sr = scan.getBoundingClientRect();
      if (cut > 0 && cut < cw && !S.paused) emit(r.top - sr.top + 6, r.bottom - sr.top - 6, dt > 0 ? 5 : 0);
      CARDS[i].recs.forEach((id, k) => {
        if (crossed && !S.docked[id]) { dock(id, r.top - sr.top + r.height / 2, k * 110); $("#badgeK").textContent = CARDS[i].badge[0]; $("#badgeS").textContent = CARDS[i].badge[1]; if (id === "release" && !S.impact) setTimeout(runImpact, RM ? 0 : 1250); }
        else if (!crossed && S.docked[id]) { undock(id); if (id === "release") { S.impact = false; S.holdUntil = 0; } }
      });
    });
    drawParts(dt);
  }
  let last = performance.now();
  function loop(now) { const dt = Math.min(0.05, (now - last) / 1000); last = now; if (S.visible) frame(dt); requestAnimationFrame(loop); }
  measure(); addEventListener("resize", measure);
  if (RM) {
    /* Reduced motion: one composed static frame with the finished story (release card half-scanned) */
    $("#scanPause").hidden = true; S.off = -(60 + 4 * GAP + CW() * 0.1); frame(0); S.paused = true; /* release card 10% past the line: being scanned, fully legible */
  } else { resetLoop(); requestAnimationFrame(loop); }
  belt.addEventListener("mouseenter", () => (S.slow = true)); belt.addEventListener("mouseleave", () => (S.slow = false));
  belt.addEventListener("pointerdown", (e) => { S.drag = { x: e.clientX, off: S.off }; belt.classList.add("is-drag"); belt.setPointerCapture(e.pointerId); });
  belt.addEventListener("pointermove", (e) => { if (S.drag) S.off = Math.min(-(CW() * 0.2), S.drag.off + (e.clientX - S.drag.x)); });
  belt.addEventListener("pointerup", () => { S.drag = null; belt.classList.remove("is-drag"); });
  $("#scanPause").addEventListener("click", (e) => { S.paused = !S.paused; e.target.textContent = S.paused ? "Play" : "Pause"; e.target.setAttribute("aria-pressed", S.paused); });
  new IntersectionObserver((es) => es.forEach((x) => (S.visible = x.isIntersecting))).observe(scan);
  document.addEventListener("visibilitychange", () => { last = performance.now(); });
  window.__hero = S;

  /* Oculet, the cyclops, beside the scanner. It reacts only to this illustration's own synthetic events:
     the eye follows the card crossing the line, and it startles only while the illustrated CF-01 record is marked. */
  const guard = document.createElement("div"); guard.className = "oc-guard"; scan.appendChild(guard);
  const gp = Oculet.mount(guard, { scale: 4, autoplay: !RM });
  let gMode = "watch", gLast = "";
  S.guard = { player: gp, mode: () => gMode }; /* debug hook for checks/run-checks.mjs (mascot rule) */
  function gLook() {
    const sr = scan.getBoundingClientRect(), lineX = sr.left + sr.width * 0.5, me = guard.getBoundingClientRect(), mx = me.left + me.width / 2;
    let dx = 0, best = Infinity;
    cardEls.forEach((el) => { const r = el.getBoundingClientRect(); if (el.style.visibility === "hidden") return;
      if (r.left < lineX && r.right > lineX) { dx = -3; best = -1; }
      else if (best !== -1 && r.left > lineX && r.left - lineX < best && r.left < sr.right) { best = r.left - lineX; dx = Math.max(-3, Math.min(3, Math.round(((r.left + r.right) / 2 - mx) / 70))); } });
    return { dx, dy: -1 };
  }
  const HOLD = { pupil: "s", extras: ["bang"], dx: -3, dy: -1, brow: "up", mouth: "o" };
  setInterval(() => {
    const hit = !!$(".sg-n.is-hit", sgNodes);
    if (RM || S.paused) { if (gp.playing) gp.stop(); const k = hit ? "hit" : "still"; if (k !== gLast) { gLast = k; gp.state = "idle"; gp.i = 0; gp.aim(hit ? HOLD : null); } return; }
    if (gLast) { gLast = ""; gp.play(true); }
    if (hit && gMode === "watch") { gMode = "alert"; gp.override = null; gp.loop = false; gp.set("alert"); }
    else if (gMode === "alert" && !gp.playing) { gMode = "hold"; gp.loop = true; gp.state = "idle"; gp.i = 0; gp.override = HOLD; gp.play(true); }
    else if (!hit && gMode !== "watch") { gMode = "watch"; gp.loop = true; gp.set("idle"); }
    if (gMode === "watch") gp.override = gLook();
  }, 120);

  /* ───────── 2 · THE PROBLEM AND SURVEY EVIDENCE ───────── */
  const O = WF.oculet;
  $("#pbWeek").innerHTML = O.WEEK.map((d, i) => `<li class="pb-d dep-${d.dep}${d.bad ? " is-bad" : ""}" data-i="${i}"><span class="pb-day mono">${d.day}</span><span class="pb-who">${d.who}</span><b>${d.act}</b><span class="pb-why">${WF.glyph(d.bad ? "confirmed" : "clear", 10)}${d.why}</span></li>`).join("");
  const pbm = Oculet.mount($("#pbMascot"), { scale: 2, autoplay: false }); pbm.set("idle", false);
  let pbDone = RM; /* reduced motion: the week is simply there, never waiting on a scroll position */
  if (RM) $$(".pb-d").forEach((li) => li.classList.add("is-in"));
  new IntersectionObserver((es) => es.forEach((x) => { if (!x.isIntersecting || pbDone) return; pbDone = true;
    $$(".pb-d").forEach((li, i) => { if (RM) li.classList.add("is-in"); else setTimeout(() => li.classList.add("is-in"), 180 + i * 420); });
    if (!RM) { pbm.loop = true; pbm.set("idle"); } }), { threshold: 0.35 }).observe($("#pbWeek"));
  // 6C refinement: evidence is rendered by React (src/landing/Landing.tsx) as visual statistics
  // 6C refinement: evidence is rendered by React (src/landing/Landing.tsx) as visual statistics

  /* ───────── 3 · THE AI WORKFORCE: apart vs connected (original sequence) ───────── */
  const wkStage = $("#wkStage"), wkLines = $("#wkLines"), STATUS = O.STATUS;
  const tile = (w) => `<li class="wkt dep-${w.dep}" data-id="${w.id}" data-tone="${w.joined.tone}" data-verified="${STATUS[w.status].tone === "verified"}">
      <div class="wkt-h"><span class="wkt-av wkt-av--pv pv-${w.provider || "neutral"}" aria-hidden="true">${WF.providerGlyph(w.provider, 18)}</span><div><b>${w.name}</b><small>${w.role}</small></div></div>
      <div class="wkt-meta"><span class="wkt-k">${O.KIND[w.kind]}</span><span class="wkt-s wkt-s--${STATUS[w.status].tone}" title="${w.statusDetail || STATUS[w.status].note}">${WF.glyph(STATUS[w.status].tone === "verified" ? "verified" : "unknown", 10)}${STATUS[w.status].label}</span></div>
      <div class="wkt-b"><span class="wkt-q">${w.belief}</span>${w.prov === "recorded-fixture" ? `<span class="wkt-p mono">From the recorded demo fixture</span>` : ""}${w.see ? `<a class="wkt-see mono" href="${w.see.href}">${w.see.text}</a>` : ""}</div>
      <div class="wkt-j">${WF.mark(w.joined.mark[0], w.joined.mark[1])}${w.joined.why ? `<span>${w.joined.why}</span>` : ""}</div></li>`;
  $("#wkL").innerHTML = O.WORKFORCE.filter((w) => w.side === "l").map(tile).join("");
  $("#wkR").innerHTML = O.WORKFORCE.filter((w) => w.side === "r").map(tile).join("");
  
  const nVer = O.WORKFORCE.filter((w) => STATUS[w.status].tone === "verified").length, nAd = O.WORKFORCE.length - nVer;
  $("#wkCount").innerHTML = `<b>${nVer} tools with recorded Oculet verification</b> · ${nAd} adapter ready · ${O.NEXT.length} connecting next`;
  $("#wkNext").innerHTML = `<span class="wk-next-k mono">Connecting next</span><ul>${O.NEXT.map((n) => `<li class="wkn"><span class="wkt-av wkt-av--pv pv-${n.provider}" aria-hidden="true">${WF.providerGlyph(n.provider, 16)}</span><span><b>${n.name}</b><small>${n.role}</small></span><span class="wkt-s wkt-s--unknown" title="${n.statusDetail || STATUS[n.status].note}">${WF.glyph("unknown", 10)}${STATUS[n.status].label}</span></li>`).join("")}</ul>`;
  $("#wkLegend").innerHTML = `<span><i class="lg-v"></i>Verified with Oculet · locally, in a test account or by direct read</span><span><i class="lg-u"></i>Adapter ready · first live read next</span><span>Illustration: every observation shown is synthetic, except those marked “From the recorded demo fixture”, which restate records from the scenario fixture.</span>`;
  const wkm = Oculet.mount($("#wkMascot"), { scale: 3, theme: "dark", autoplay: false });
  let wkMode = "apart";
  function wkDraw(t) {
    const sr = wkStage.getBoundingClientRect(), core = $("#wkCore").getBoundingClientRect();
    wkLines.setAttribute("viewBox", `0 0 ${sr.width} ${sr.height}`);
    if (innerWidth < 900) { wkLines.innerHTML = ""; return; }
    const cx = core.left - sr.left + core.width / 2, cy = core.top - sr.top + core.height / 2;
    wkLines.innerHTML = $$(".wkt", wkStage).map((el) => { const r = el.getBoundingClientRect(), left = r.left + r.width / 2 < core.left + core.width / 2;
      const x1 = left ? r.right - sr.left : r.left - sr.left, y1 = r.top - sr.top + r.height / 2, x2 = left ? core.left - sr.left : core.right - sr.left;
      const d = `M${x1},${y1} C${(x1 + x2) / 2},${y1} ${(x1 + x2) / 2},${cy} ${x2},${cy}`;
      // 6C: members never tested with Oculet get a visibly illustrative (dotted, faded) connector, never a solid one
      return el.dataset.verified === "true" ? `<path class="wkl wkl--${el.dataset.tone}" d="${d}" pathLength="1" style="stroke-dasharray:1;stroke-dashoffset:${1 - t}"/>`
        : `<path class="wkl wkl--${el.dataset.tone} wkl--illus" d="${d}" pathLength="1" style="opacity:${0.65 * t}"/>`; }).join("");
  }
  async function wkSet(mode, animate) {
    wkMode = mode; $$("#wkSeg button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.m === mode));
    wkStage.classList.toggle("is-joined", mode === "joined");
    const joined = mode === "joined";
    $("#wkCoreT").textContent = joined ? "1 record still uses 9 Dec · 1 promise falls before 14 Dec" : "Not connected";
    $("#wkNote").textContent = joined ? "With shared context: the same six observations, linked in one graph. The clash is visible before anyone acts. The dotted line is the adapter-ready member, awaiting its first live read. (Illustration.)" : "On their own: every belief is reasonable, and nobody sees that they disagree. (Illustration.)";
    if (!joined) { wkm.stop(); wkm.override = null; wkm.state = "idle"; wkm.i = 0; wkm.aim({ closed: true }); wkDraw(0); return; }
    wkm.override = null;
    if (animate && !RM) { await WF.tween(1100, (v) => wkDraw(v), WF.ease.inOut3); wkm.loop = false; wkm.set("alert"); setTimeout(() => { wkm.loop = true; wkm.set("observe"); }, 2300); }
    else { wkDraw(1); wkm.aim({ brow: "flat", mouth: "smirk", extras: ["bang"] }); }
  }
  $$("#wkSeg button").forEach((b) => b.addEventListener("click", () => wkSet(b.dataset.m, true)));
  wkSet(RM ? "joined" : "apart", false);
  let wkAuto = false;
  new IntersectionObserver((es) => es.forEach((x) => { if (x.isIntersecting && !wkAuto && !RM) { wkAuto = true; setTimeout(() => { if (wkMode === "apart") wkSet("joined", true); }, 1400); } }), { threshold: 0.5 }).observe(wkStage);
  addEventListener("resize", () => wkDraw(wkMode === "joined" ? 1 : 0));
  window.__wk = wkSet;

  /* ───────── 3 · BLAST RADIUS (Dotted Path Traveller, visual pattern) ───────── */
  const brPath = $("#brPath"), brDot = $("#brDot"), brStops = $("#brStops"), svgNS = "http://www.w3.org/2000/svg";
  const STOPS = [
    { t: 0.0, dep: "engineering", kind: "Milestone", ti: "Release 2.0", m: "9 → 14 Dec", cls: "is-changed", below: true },
    { t: 0.5, dep: "sales", kind: "Commitment", ti: WF.names.onboarding, m: "Due 11 Dec", hit: true },
    { t: 1.0, dep: "sales", kind: "Customer", ti: WF.names.existingCustomer, m: "Customer", below: false }
  ];
  const L = brPath.getTotalLength();
  /* mask reveal keeps the dotted pattern still instead of sliding it */
  const defs = $("#brSvg defs"), mask = document.createElementNS(svgNS, "mask"); mask.id = "brMask"; const mp = document.createElementNS(svgNS, "path"); mp.setAttribute("d", brPath.getAttribute("d")); mp.setAttribute("stroke", "#fff"); mp.setAttribute("stroke-width", 14); mp.setAttribute("fill", "none"); mp.style.strokeDasharray = `${L} ${L}`; mask.appendChild(mp); defs.appendChild(mask); brPath.setAttribute("mask", "url(#brMask)");
  brStops.innerHTML = STOPS.map((s, i) => { const pt = brPath.getPointAtLength(s.t * L); return `<span class="br-pin" data-i="${i}" style="left:${pt.x / 7.2}%;top:${pt.y / 5.2}%"></span><div class="br-stop dep-${s.dep} ${s.below ? "below" : ""}" data-i="${i}" style="left:${pt.x / 7.2}%;top:${pt.y / 5.2}%"><span class="gn-ic">${WF.kindIcon(s.kind, 16)}</span><span><small>${s.kind}</small><b>${s.ti}</b></span><span class="muted" style="font-size:12.5px">${s.m}</span></div>`; }).join("");
  function brSet(v) {
    mp.style.strokeDashoffset = L * (1 - v); const pt = brPath.getPointAtLength(L * v); brDot.setAttribute("cx", pt.x); brDot.setAttribute("cy", pt.y);
    STOPS.forEach((s, i) => { const on = v >= s.t - 0.005; $(`.br-stop[data-i="${i}"]`).classList.toggle("is-on", on); $(`.br-pin[data-i="${i}"]`).classList.toggle("is-on", on); $(`#brSteps li[data-s="${i}"]`).classList.toggle("is-on", on);
      if (s.cls) $(`.br-stop[data-i="${i}"]`).classList.toggle(s.cls, on);
      if (s.hit) { const st = $(`.br-stop[data-i="${i}"]`); st.classList.toggle("is-hit", v > s.t + 0.04); $(`.br-pin[data-i="${i}"]`).classList.toggle("is-hit", v > s.t + 0.04); if (v > s.t + 0.04 && !st.querySelector(".st")) { st.insertAdjacentHTML("beforeend", WF.mark("confirmed", "CF-01 Timeline")); if (!RM) st.querySelector(".st").animate([{ transform: "translateY(-12px) scale(1.4)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 420, easing: "cubic-bezier(.2,.8,.2,1.4)" }); } if (v <= s.t + 0.04) { const x = st.querySelector(".st"); if (x) x.remove(); } }
    });
    brDot.setAttribute("stroke", v > 0.54 ? "#b3261e" : "#111");
  }
  let brPlaying = false;
  async function brPlay() { if (brPlaying) return; brPlaying = true; brSet(0); await WF.sleep(300); await WF.tween(3600, brSet, (t) => t); brPlaying = false; }
  brSet(RM ? 1 : 0);
  new IntersectionObserver((es) => es.forEach((x) => { if (x.isIntersecting && !RM) brPlay(); }), { threshold: 0.5 }).observe($("#brStage"));
  $("#brReplay").addEventListener("click", brPlay);
  window.__br = { play: brPlay, set: brSet };

  /* ───────── 4 · PARALLEL FUTURES (Eduardbodak deal + Learn Git Branching) ───────── */
  const FUT = WF.fixture.futures.branches; // 6C: sanitized typed copy (src/landing/data.ts)
  const pfCards = $("#pfCards"), pfSvg = $("#pfSvg"), pfStage = $("#pfStage");
  pfCards.innerHTML = FUT.map((b, i) => `<div class="fcard" data-i="${i}" tabindex="0" aria-label="Hypothetical future ${i + 1}: ${b.name}. ${b.tradeoff}"><div class="fcard-in">
      <div class="fface fface--front"><span class="mono">${WF.glyph("hypo", 11)} Hypothetical ${i + 1}</span><h3>${b.name}</h3></div>
      <div class="fface fface--back"><span class="st st--hypo">${WF.glyph("hypo", 11)}Hypothetical ${i + 1}</span><h3>${b.name}</h3><div class="op">${b.ops.map((o) => `${o[0]} · ${o[1]} · ${o[2]}`).join("<br>")}</div><div class="res">${WF.mark("clear", i === 2 ? "CF-01 no longer applies" : "CF-01 cleared")}${b.external.length ? `<span class="st st--potential">${WF.glyph("blocked", 11)}GitHub write</span>` : `<span class="st st--clear">No external write</span>`}</div><p>${b.tradeoff}</p></div>
    </div></div>`).join("");
  const fcs = $$(".fcard", pfCards);
  function pfLayout(v, flip) {
    const w = pfStage.clientWidth, narrow = w < 900; const col = Math.min(380, (w - 40) / 3);
    pfSvg.innerHTML = ""; const rootX = w / 2, rootY = 118;
    fcs.forEach((c, i) => {
      const e = WF.ease.inOut3(Math.max(0, Math.min(1, v * 1.4 - i * 0.2)));
      const tx = narrow ? 0 : (i - 1) * col * e, ty = narrow ? 170 + i * 320 * e : WF.lerp(16 - i * 6, 190, e), rot = narrow ? 0 : WF.lerp((i - 1) * -4, 0, e);
      c.style.transform = `translate(${tx}px,${ty}px) rotate(${rot}deg)`; c.style.zIndex = 2 - Math.abs(i - 1);
      if (!narrow && e > 0.02) { const x2 = rootX + tx, y2 = ty + 4; const p = document.createElementNS(svgNS, "path"); p.setAttribute("d", `M${rootX},${rootY} C${rootX},${rootY + 60} ${x2},${y2 - 60} ${x2},${y2}`); p.setAttribute("fill", "none"); p.setAttribute("stroke", "#0369a1"); p.setAttribute("stroke-width", 2); p.setAttribute("stroke-dasharray", "6 5"); p.style.opacity = e; pfSvg.appendChild(p); const d = document.createElementNS(svgNS, "circle"); d.setAttribute("cx", x2); d.setAttribute("cy", y2); d.setAttribute("r", 6); d.setAttribute("fill", "#0369a1"); d.style.opacity = e; pfSvg.appendChild(d); }
    });
    if (narrow) pfStage.style.height = 180 + 3 * 320 + "px"; else pfStage.style.height = "";
  }
  /* Oculet examines each hypothetical branch in turn (futures state; blueprint fork lights the branch it is looking at) */
  const pfm = Oculet.mount($("#pfMascot"), { scale: 3, autoplay: false });
  const pfLook = (i) => pfm.aim({ extras: ["fork"], lit: i + 1, dx: [-3, 0, 3][i], dy: 1, brow: "tilt", mouth: "smirk", lid: 1 });
  pfm.aim({ extras: ["fork"], lit: 0, brow: "arch", mouth: "grin" });
  async function pfPlay() { fcs.forEach((c) => c.classList.remove("is-flipped")); await WF.tween(1500, (v) => pfLayout(v), (t) => t); for (let i = 0; i < 3; i++) { await WF.sleep(220); pfLook(i); fcs[i].classList.add("is-flipped"); await WF.sleep(480); } await WF.sleep(500); pfm.aim({ brow: "up", mouth: "grin", extras: ["fork"], lit: 0 }); }
  pfLayout(RM ? 1 : 0); if (RM) { fcs.forEach((c) => c.classList.add("is-flipped")); pfLook(1); }
  fcs.forEach((c, i) => c.addEventListener("mouseenter", () => pfLook(i)));
  fcs.forEach((c) => { c.addEventListener("click", () => c.classList.toggle("is-flipped")); c.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); c.classList.toggle("is-flipped"); } }); });
  let pfDone = false; new IntersectionObserver((es) => es.forEach((x) => { if (x.isIntersecting && !pfDone && !RM) { pfDone = true; pfPlay(); } }), { threshold: 0.45 }).observe(pfStage);
  addEventListener("resize", () => pfLayout(pfDone || RM ? 1 : 0));
  window.__pf = { play: pfPlay, layout: pfLayout };

  /* ───────── 5 · EXPLODED ANATOMY (Exploded Product with Leader Labels, visual pattern) ───────── */
  const LAYERS = [
    { n: "Founder approval", d: "Exact operations and digest. Goes stale if the graph moves.", chips: [["verified", "Founder-confirmed"]], bg: "#faf9f6", fg: "#111", ring: "#111" },
    { n: "Execution and readback", d: "Dispatch, then independent readback before anything is done.", chips: [["verified", "Gmail draft read back"], ["verified", "GitHub write read back"], ["sim", "Simulated in demo"]], bg: "#111111", fg: "#fff" },
    { n: "Rules and Parallel Futures", d: "Deterministic checks for eight classes; isolated futures.", chips: [["clear", "Computed, not inferred"]], bg: "#ffffff", fg: "#111", ring: "#d3cec6" },
    { n: "Relate business graph", d: "One controlled writer; versioned records with evidence.", chips: [["clear", "Native Relate locally · WASM in browser"]], bg: "#0007cb", fg: "#fff" },
    { n: "Agents, tools and sources", d: "Agents report over MCP; Oculet reads Gmail, GitHub and Wispr Flow directly.", chips: [["unknown", "An agent claim is not a fact"]], bg: "#f1eee9", fg: "#111", dots: true }
  ];
  const exStack = $("#exStack"), exLabels = $("#exLabels"), exLines = $("#exLines"), exStage = $("#exStage");
  exStack.innerHTML = LAYERS.map((l, i) => `<div class="ex-plate" data-i="${i}" style="background:${l.bg};color:${l.fg};${l.ring ? `box-shadow:inset 0 0 0 1.5px ${l.ring}, 0 40px 60px -40px rgba(5,8,107,.5);` : ""}">${l.dots ? `<svg width="220" height="220" viewBox="0 0 220 220">${["#2a9a8c", "#de5b8a", "#ec8a3b", "#8b74d1", "#2a34ff", "#111"].map((c, k) => `<circle cx="${40 + (k % 3) * 70}" cy="${70 + Math.floor(k / 3) * 80}" r="18" fill="${c}"/>`).join("")}</svg>` : i === 3 ? `<svg width="240" height="240" viewBox="0 0 240 240"><g stroke="rgba(255,255,255,.6)" stroke-width="2" fill="none"><path d="M50 60L120 120 190 70M120 120L80 190M120 120L190 170"/></g>${[[50, 60], [190, 70], [120, 120], [80, 190], [190, 170]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="13" fill="#fff"/>`).join("")}</svg>` : ""}</div>`).join("");
  exLabels.innerHTML = LAYERS.map((l, i) => `<li class="ex-lab" data-i="${i}"><b>${l.n}</b><small>${l.d}</small><span style="display:flex;gap:6px;flex-wrap:wrap">${l.chips.map(([k, t]) => WF.mark(k, t)).join("")}</span></li>`).join("");
  const plates = $$(".ex-plate", exStack), labs = $$(".ex-lab", exLabels);
  function exSet(v) {
    const n = plates.length, sr = exStage.getBoundingClientRect(), narrow = innerWidth < 900;
    plates.forEach((pl, i) => {
      /* per-layer staggered progress so the stack visibly comes apart (not a uniform stretch) */
      const e = WF.ease.inOut3(Math.max(0, Math.min(1, v * 1.6 - (n - 1 - i) * 0.15)));
      const gap = WF.lerp(12, narrow ? 64 : 108, e), y = (i - (n - 1) / 2) * gap;
      pl.style.transform = `translateY(${y}px) rotateX(60deg) rotateZ(-45deg)`; pl.style.zIndex = n - i;
    });
    exLines.innerHTML = "";
    labs.forEach((lb, i) => {
      const pr = plates[i].getBoundingClientRect(); const py = pr.top - sr.top + pr.height / 2, px = pr.right - sr.left - pr.width * 0.18;
      const lr = lb.getBoundingClientRect(); lb.style.top = py + "px"; lb.style.opacity = Math.max(0, Math.min(1, v * 1.6 - (n - 1 - i) * 0.15 - 0.4));
      if (narrow) return;
      const lx = exLabels.getBoundingClientRect().left - sr.left;
      exLines.insertAdjacentHTML("beforeend", `<path d="M${px},${py} H${lx - 4}" style="opacity:${lb.style.opacity}"/><circle cx="${px}" cy="${py}" r="3" style="opacity:${lb.style.opacity}"/>`);
    });
  }
  exSet(RM ? 1 : 0);
  let exDone = false; new IntersectionObserver((es) => es.forEach((x) => { if (x.isIntersecting && !exDone && !RM) { exDone = true; WF.tween(1800, exSet, (t) => t); } }), { threshold: 0.45 }).observe(exStage);
  addEventListener("resize", () => exSet(exDone || RM ? 1 : 0));
  window.__ex = exSet;
  // 6C refinement: capability lists come from the versioned capability manifest (rendered by React)

  /* ───────── 6 · SCENARIOS (Autoplay Hero with Progress, visual pattern) ───────── */
  const SC = [
    { k: "Scenario A · flagship", h: "The broken<br><em>product launch.</em>", p: "Engineering delays a release. Marketing and sales keep working to the old date, and a customer commitment falls due before the feature exists.", art: artA() },
    { k: "Scenario B", h: "The double-spent<br><em>budget.</em>", p: "Two agents each request 60 of 100 test credits. Each request looks affordable alone. Together they exceed what the founder approved.", art: artB() },
    { k: "Scenario C", h: "The prospect that became<br><em>a customer risk.</em>", p: "A prospect replies to a test email asking for audit log export. Sales proposes promising it. Engineering has withdrawn that capability.", art: artC() }
  ];
  function artA() { return `<svg viewBox="0 0 520 420"><g font-family="Geist, sans-serif"><path d="M140 210 C 240 210, 260 120, 360 120" stroke="#ff8a73" stroke-width="3" fill="none"/><path d="M140 210 C 240 210, 260 300, 360 300" stroke="rgba(255,255,255,.5)" stroke-width="2" fill="none"/><rect x="40" y="180" width="160" height="60" rx="30" fill="#111"/><text x="120" y="216" fill="#fff" text-anchor="middle" font-size="15">Release · 14 Dec</text><rect x="300" y="90" width="180" height="60" rx="30" fill="#fff"/><text x="390" y="126" fill="#111" text-anchor="middle" font-size="15">Onboarding · 11 Dec</text><rect x="300" y="270" width="180" height="60" rx="30" fill="#fff"/><text x="390" y="306" fill="#111" text-anchor="middle" font-size="15">Launch campaign</text><rect x="398" y="72" width="80" height="22" rx="4" fill="#fde9e5"/><text x="438" y="88" fill="#b3261e" text-anchor="middle" font-size="12" font-weight="600">◆ CF-01</text></g></svg>`; }
  function artB() { return `<svg viewBox="0 0 520 420"><g font-family="Geist, sans-serif"><text x="60" y="120" fill="#c9ccff" font-size="13" letter-spacing="1">GROWTH TEST BUDGET · 100 CREDITS</text><rect x="60" y="140" width="400" height="44" rx="8" fill="rgba(255,255,255,.12)"/><rect x="60" y="140" width="240" height="44" rx="8" fill="#fff"/><text x="76" y="168" fill="#111" font-size="14">Campaign ads · 60 held</text><rect x="300" y="140" width="160" height="44" fill="none" stroke="#ff8a73" stroke-width="2.5" stroke-dasharray="6 5"/><rect x="300" y="200" width="240" height="44" rx="8" fill="none" stroke="#ff8a73" stroke-width="2.5"/><text x="316" y="228" fill="#ffb4a6" font-size="14">Sales event · 60 requested</text><text x="60" y="300" fill="#fff" font-size="40" font-weight="300">120 / 100</text><text x="60" y="330" fill="#ffb4a6" font-size="14">◆ CF-02 · combined reservations exceed capacity</text></g></svg>`; }
  function artC() { return `<svg viewBox="0 0 520 420"><g font-family="Geist, sans-serif"><rect x="40" y="70" width="200" height="90" rx="16" fill="#fff"/><text x="60" y="104" fill="#111" font-size="14" font-weight="600">Re: Pilot</text><text x="60" y="128" fill="#585858" font-size="13">…audit log export?</text><path d="M240 115 C 300 115, 300 210, 330 210" stroke="rgba(255,255,255,.6)" stroke-width="2" fill="none"/><rect x="290" y="186" width="190" height="50" rx="25" fill="#fff"/><text x="385" y="216" fill="#111" text-anchor="middle" font-size="14">Promise audit export</text><path d="M385 236 L 385 300" stroke="#ff8a73" stroke-width="3"/><rect x="300" y="300" width="170" height="50" rx="25" fill="#fff"/><text x="385" y="330" fill="#111" text-anchor="middle" font-size="14" text-decoration="line-through">Audit log export</text><rect x="398" y="168" width="80" height="22" rx="4" fill="#fde9e5"/><text x="438" y="184" fill="#b3261e" text-anchor="middle" font-size="12" font-weight="600">◆ CF-05</text></g></svg>`; }
  $("#scSlides").innerHTML = SC.map((s, i) => `<div class="sc-slide ${i ? "" : "is-on"}" role="group" aria-roledescription="slide" aria-label="${i + 1} of 3"><div><div class="mono">${s.k}</div><h3>${s.h}</h3><p>${s.p}</p><a class="btn btn--outline" style="margin-top:12px" href="#/demo/${["launch", "budget", "prospect"][i]}/1">Open scenario ${"ABC"[i]} ${ARROW}</a></div><div class="sc-art" aria-hidden="true">${s.art}</div></div>`).join("");
  $("#scTicks").innerHTML = SC.map((s, i) => `<button class="sc-tick" type="button" data-i="${i}" aria-current="${i === 0}"><span><i></i></span>${["The broken product launch", "The double-spent budget", "The prospect that became a customer risk"][i]}</button>`).join("");
  /* one clock drives both slide advance and tick fill; manual advance restarts it; stops when hidden or off-screen */
  const D = 6500, scS = { i: 0, t0: performance.now(), paused: RM, vis: false };
  function scGo(i) { scS.i = (i + 3) % 3; scS.t0 = performance.now(); $$(".sc-slide").forEach((s, k) => s.classList.toggle("is-on", k === scS.i)); $$(".sc-tick").forEach((t, k) => { t.setAttribute("aria-current", k === scS.i); t.querySelector("i").style.width = k < scS.i ? "100%" : "0"; }); }
  function scLoop(now) { if (!scS.paused && scS.vis && !document.hidden) { const f = (now - scS.t0) / D; $$(".sc-tick i")[scS.i].style.width = Math.min(100, f * 100) + "%"; if (f >= 1) scGo(scS.i + 1); } else scS.t0 = now - (parseFloat($$(".sc-tick i")[scS.i].style.width || 0) / 100) * D; requestAnimationFrame(scLoop); }
  requestAnimationFrame(scLoop);
  $$(".sc-tick").forEach((t) => t.addEventListener("click", () => scGo(+t.dataset.i)));
  $("#scPrev").addEventListener("click", () => scGo(scS.i - 1)); $("#scNext").addEventListener("click", () => scGo(scS.i + 1));
  $("#scPlay").addEventListener("click", (e) => { scS.paused = !scS.paused; e.currentTarget.textContent = scS.paused ? "▶" : "❚❚"; e.currentTarget.setAttribute("aria-label", scS.paused ? "Play autoplay" : "Pause autoplay"); });
  if (RM) { $("#scPlay").textContent = "▶"; }
  new IntersectionObserver((es) => es.forEach((x) => (scS.vis = x.isIntersecting))).observe($(".sc"));
  return () => { alive = false; __ls.forEach(([t, ty, f]) => t.removeEventListener(ty, f)); __obs.forEach((o) => o.disconnect()); __ivs.forEach((i) => window.clearInterval(i)); };
}
