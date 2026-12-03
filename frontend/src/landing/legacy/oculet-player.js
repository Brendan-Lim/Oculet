
(function () {
  "use strict";
  const RM = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches || /[?&]reduced=1/.test(location.search);
  /* still frame that best explains each state when nothing moves */
  const KEY = { idle: 0, blink: 2, observe: 2, alert: 6, futures: 2 };

  class Player {
    constructor(canvas, id, opts) {
      opts = opts || {};
      this.cv = canvas; this.id = id; this.scale = opts.scale || 8; this.pal = opts.pal || "color";
      this.state = opts.state || "idle"; this.loop = opts.loop !== false; this.i = 0; this.t = null;
      this.override = null; this.onframe = opts.onframe || null;
      this.cv.style.imageRendering = "pixelated";
      this.draw(KEY[this.state] || 0);
      if (opts.autoplay !== false && !RM()) this.play();
    }
    frames() { return OC.states(this.id)[this.state]; }
    draw(i) {
      const fr = this.frames(); this.i = i % fr.length;
      const f = Object.assign({}, fr[this.i], this.override || {});
      OC.toCanvas(this.cv, OC.compose(this.id, f), OC.palFor(this.id, this.pal), this.scale);
      if (this.onframe) this.onframe(this.i, f);
    }
    play(force) {
      this.stop(); if (RM() && !force) { this.draw(KEY[this.state] || 0); return; }
      this.playing = true; const step = () => {
        const fr = this.frames(); this.draw(this.i);
        const ms = fr[this.i].ms; const last = this.i === fr.length - 1;
        this.t = setTimeout(() => { if (last && !this.loop) { this.playing = false; return; } this.i = (this.i + 1) % fr.length; step(); }, ms);
      }; step();
    }
    stop() { clearTimeout(this.t); this.t = null; this.playing = false; }
    set(state, play) { this.state = state; this.i = 0; this.stop(); this.draw(KEY[state] || 0); if (play !== false) this.play(); }
    setPal(p) { this.pal = p; this.draw(this.i); }
    /* live parameters (used by the hero specimen to aim the pupil): merged over the current frame */
    aim(o) { this.override = o; this.draw(this.i); }
  }
  OC.Player = Player; OC.KEY = KEY; OC.reduced = RM;
})();
