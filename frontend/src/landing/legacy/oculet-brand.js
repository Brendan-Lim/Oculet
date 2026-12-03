
(function () {
  "use strict";
  const B = window.OCULET_BRAND, ID = B.mascot.sprite;
  OC.setPants(B.mascot.shorts);
  const pal = (theme) => OC.palFor(ID, theme === "dark" ? "dark" : "color");
  const RM = () => OC.reduced();

  /* Static mascot SVG. Below 32 px the hand-drawn 16×16 favicon master is used, so small sizes stay legible. */
  function mark(size, theme) {
    const g = size < 32 ? OC.favicon(ID) : OC.compose(ID, {});
    return OC.toSVG(g, pal(theme), { size, noShadow: true });
  }
  function wordmark(px, theme) { return OC.pixelWord(B.wordmark, theme === "dark" ? "#faf9f6" : "#0007cb", px || 3); }
  /* Lockup: mascot + pixel wordmark. size = mascot px (16, 24, 32 …) */
  function lockup(size, theme, label) {
    const px = Math.max(2, Math.round(size / 10));
    return `<span class="oc-lk" role="img" aria-label="${label || B.product}"><span class="oc-lk-m" aria-hidden="true">${mark(size, theme)}</span><span class="oc-lk-w" aria-hidden="true">${wordmark(px, theme)}</span></span>`;
  }
  /* Live mascot: returns the player. opts: { scale, theme, state, autoplay, loop } */
  function mount(el, opts) {
    opts = opts || {};
    const cv = document.createElement("canvas"); cv.className = "oc-cv"; cv.setAttribute("aria-hidden", "true"); el.appendChild(cv);
    const p = new OC.Player(cv, ID, { scale: opts.scale || 4, pal: opts.theme === "dark" ? "dark" : "color", state: opts.state || "idle", autoplay: opts.autoplay !== false, loop: opts.loop !== false });
    return p;
  }
  /* Head metadata and favicon from the config (a production build would emit these statically) */
  function applyHead(pageTitle) {
    if (pageTitle) document.title = `${B.product} · ${pageTitle}`; /* otherwise keep the page <title> */
    const set = (sel, make) => { let n = document.head.querySelector(sel); if (!n) { n = make(); document.head.appendChild(n); } return n; };
    set('meta[name="description"]', () => Object.assign(document.createElement("meta"), { name: "description" })).content = B.meta.description;
    set('meta[name="theme-color"]', () => Object.assign(document.createElement("meta"), { name: "theme-color" })).content = B.meta.themeColor;
    set('meta[property="og:site_name"]', () => { const m = document.createElement("meta"); m.setAttribute("property", "og:site_name"); return m; }).content = B.meta.siteName;
    const cv = document.createElement("canvas"); OC.toCanvas(cv, OC.favicon(ID), pal("light"), 2);
    set('link[rel="icon"]', () => Object.assign(document.createElement("link"), { rel: "icon" })).href = cv.toDataURL("image/png");
  }
  window.Oculet = { B, ID, mark, wordmark, lockup, mount, applyHead, reduced: RM };
})();
