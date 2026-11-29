/* ==========================================================================
   LiquiGlass kernel — the liqui.design glass material, in vanilla JS.

   A surface is four stacked layers plus the content, exactly as the
   liqui.design handbook describes them:

     .lq-ba   Backdrop A — blur() + saturate(), never changes after first paint
     .lq-bb   Backdrop B — displacement only, backdrop-filter: url(#…),
              sampling A's output (separate layer on purpose: while the
              filter's feImage decodes, Chromium treats a combined
              "url(#f) blur()" chain as inert — split, the surface is
              frosted from the first frame and refraction fades in over it)
     .lq-tint gradient carrying legibility, scaled by frost
     .lq-rim  the specular rim: hairline outline + key light band
     .lq-content  your content, above all of it

   The displacement map is generated on a canvas — never as an SVG document
   data URI, which Chromium rasterizes with CSS features disabled and smears.
   Maps are cached module-wide by size + optics; filters are hoisted into a
   single persistent hidden <svg> registry, so a remounted surface references
   an already-decoded filter and refracts on the first frame.

   Rendering tiers, chosen per surface at mount by feature detection:
     refract — Chromium: the page behind the surface, displaced
     copy    — Safari/Firefox: a copy of a known backdrop (data-backdrop /
               data-backdrop-image ancestor), blurred + displaced through the
               element's own filter, which both engines do draw
     frost   — blur, tint and the baked rim, everywhere else

   Honors prefers-reduced-transparency (forced frost, opaque tint via CSS).
   Measures surfaces with offsetWidth/ResizeObserver contentRect — layout
   sizes, immune to the transforms popups animate with.
   ========================================================================== */
(() => {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';

  const supportsBackdropURL = (() => {
    try { return CSS.supports('backdrop-filter', 'url(#lq-probe)'); } catch { return false; }
  })();

  const supportsSquircle = (() => {
    try { return CSS.supports('corner-shape', 'squircle'); } catch { return false; }
  })();

  /* ---------- displacement maps: canvas-generated, cached by geometry ---------- */

  const mapCache = new Map();

  const sdRoundRect = (px, py, w, h, r) => {
    const qx = Math.abs(px) - (w / 2 - r);
    const qy = Math.abs(py) - (h / 2 - r);
    return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - r;
  };

  /**
   * R/G encode the outward unit gradient of the rounded-rect SDF, eased to
   * zero at `bezel` px inside the edge; everything past the shape is neutral.
   * feDisplacementMap scale (= refraction, px) supplies the magnitude.
   */
  function buildMap(W, H, radius, bezel, shape) {
    const key = `${W}|${H}|${radius}|${bezel}|` +
      (shape ? `${shape.x},${shape.y},${shape.w},${shape.h}` : 'full');
    const hit = mapCache.get(key);
    if (hit) return hit;

    const half = W * H > 180 * 180; /* generation is half-resolution above ~180×180 */
    const cw = Math.max(4, Math.round(W * (half ? 0.5 : 1)));
    const ch = Math.max(4, Math.round(H * (half ? 0.5 : 1)));
    const k = cw / W;

    const shp = shape
      ? { x: shape.x * k, y: shape.y * k, w: shape.w * k, h: shape.h * k }
      : { x: 0, y: 0, w: cw, h: ch };

    const cap = Math.min(shp.w, shp.h) / 2;
    const r = Math.min(radius * k, cap);
    const bz = Math.max(1, Math.min(bezel * k, cap));

    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const img = ctx.createImageData(cw, ch);
    const d = img.data;

    const smooth = (t) => {
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      return t * t * (3 - 2 * t);
    };

    for (let y = 0; y < ch; y++) {
      const py = y + 0.5 - (shp.y + shp.h / 2);
      for (let x = 0; x < cw; x++) {
        const px = x + 0.5 - (shp.x + shp.w / 2);
        let R = 128;
        let G = 128;
        const dist = sdRoundRect(px, py, shp.w, shp.h, r);
        if (dist < 0 && dist > -bz) {
          const t = smooth(1 + dist / bz); /* 1 at the rim → 0 at bezel depth */
          const gx = sdRoundRect(px + 1, py, shp.w, shp.h, r) - sdRoundRect(px - 1, py, shp.w, shp.h, r);
          const gy = sdRoundRect(px, py + 1, shp.w, shp.h, r) - sdRoundRect(px, py - 1, shp.w, shp.h, r);
          const len = Math.hypot(gx, gy) || 1;
          R = Math.round(128 + (gx / len) * t * 127);
          G = Math.round(128 + (gy / len) * t * 127);
        }
        const i = (y * cw + x) * 4;
        d[i] = R;
        d[i + 1] = G;
        d[i + 2] = 128;
        d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const url = canvas.toDataURL('image/png');
    mapCache.set(key, url);
    return url;
  }

  /* ---------- filter registry: one persistent hidden <svg> ---------- */

  const filters = new Map();
  let registry = null;

  function getFilter(o) {
    const map = buildMap(o.W, o.H, o.radius, o.bezel, o.shape || null);
    const key = [
      o.W, o.H, o.radius, o.bezel, o.refraction,
      o.dispersion ? 1 : 0, o.blur || 0,
      o.shape ? `${o.shape.x},${o.shape.y},${o.shape.w},${o.shape.h}` : 'full',
    ].join('|');
    let id = filters.get(key);
    if (id) return id;

    if (!registry) {
      registry = document.createElementNS(NS, 'svg');
      registry.setAttribute('class', 'lq-registry');
      registry.setAttribute('aria-hidden', 'true');
      registry.setAttribute('focusable', 'false');
      document.body.append(registry);
    }

    id = `lq-f${filters.size + 1}`;

    /* leave source data beyond the rim for it to bend */
    const padX = Math.min(50, 10 + Math.ceil(((o.refraction / 2 + 2) / o.W) * 100));
    const padY = Math.min(50, 10 + Math.ceil(((o.refraction / 2 + 2) / o.H) * 100));

    const mapTag =
      `<feImage x="0" y="0" width="${o.W}" height="${o.H}" preserveAspectRatio="none"` +
      ` href="${map}" xlink:href="${map}" result="map"/>`;

    let body;
    if (o.blur) {
      /* copy tier: blur the backdrop copy, then displace the blurred result */
      body =
        mapTag +
        `<feGaussianBlur in="SourceGraphic" stdDeviation="${o.blur}" result="soft"/>` +
        `<feDisplacementMap in="soft" in2="map" scale="${o.refraction}" xChannelSelector="R" yChannelSelector="G"/>`;
    } else if (o.dispersion) {
      /* chromatic aberration: each channel displaced at its own wavelength */
      const s = o.refraction;
      body =
        mapTag +
        `<feColorMatrix in="SourceGraphic" type="matrix" values="1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0" result="chR"/>` +
        `<feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0" result="chG"/>` +
        `<feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0" result="chB"/>` +
        `<feDisplacementMap in="chR" in2="map" scale="${(s * 1.08).toFixed(1)}" xChannelSelector="R" yChannelSelector="G" result="dR"/>` +
        `<feDisplacementMap in="chG" in2="map" scale="${s}" xChannelSelector="R" yChannelSelector="G" result="dG"/>` +
        `<feDisplacementMap in="chB" in2="map" scale="${(s * 0.92).toFixed(1)}" xChannelSelector="R" yChannelSelector="G" result="dB"/>` +
        `<feBlend in="dR" in2="dG" mode="screen" result="rg"/>` +
        `<feBlend in="rg" in2="dB" mode="screen"/>`;
    } else {
      body =
        mapTag +
        `<feDisplacementMap in="SourceGraphic" in2="map" scale="${o.refraction}" xChannelSelector="R" yChannelSelector="G"/>`;
    }

    const defs = document.createElementNS(NS, 'defs');
    defs.innerHTML =
      `<filter id="${id}" x="-${padX}%" y="-${padY}%" width="${100 + padX * 2}%" height="${100 + padY * 2}%"` +
      ` color-interpolation-filters="sRGB">${body}</filter>`;
    registry.append(defs);
    filters.set(key, id);
    return id;
  }

  /* ---------- surfaces ---------- */

  const surfaces = new Set();

  const ro = 'ResizeObserver' in window
    ? new ResizeObserver((entries) => {
        for (const en of entries) if (en.target.__lqRebuild) en.target.__lqRebuild();
      })
    : null;

  const bgRo = 'ResizeObserver' in window
    ? new ResizeObserver((entries) => {
        for (const en of entries) if (en.target.__lqSync) en.target.__lqSync();
      })
    : null;

  const backdropOf = (el) => {
    const host = el.closest('[data-backdrop]');
    if (!host) return null;
    return host.querySelector('[data-backdrop-image]') || host;
  };

  /* where the surface sits inside its known backdrop (scroll-invariant) */
  const copyShape = (el) => {
    const bg = backdropOf(el);
    if (!bg) return null;
    const eb = el.getBoundingClientRect();
    const bb = bg.getBoundingClientRect();
    if (!bb.width || !bb.height) return null;
    return {
      x: eb.left - bb.left,
      y: eb.top - bb.top,
      w: eb.width,
      h: eb.height,
      bw: bb.width,
      bh: bb.height,
    };
  };

  function wireCopy(el, cp) {
    const sync = () => {
      const bg = backdropOf(el);
      if (!bg) { cp.style.display = 'none'; return; }
      const s = copyShape(el);
      if (!s) return;
      cp.style.left = `${s.x}px`;
      cp.style.top = `${s.y}px`;
      cp.style.width = `${Math.round(s.bw)}px`;
      cp.style.height = `${Math.round(s.bh)}px`;
      const bs = getComputedStyle(bg);
      cp.style.backgroundImage = bs.backgroundImage;
      cp.style.backgroundSize = bs.backgroundSize;
      cp.style.backgroundPosition = bs.backgroundPosition;
      cp.style.backgroundColor = bs.backgroundColor === 'rgba(0, 0, 0, 0)' ? '#101016' : bs.backgroundColor;
      if (el.__lqRebuild) el.__lqRebuild();
    };
    el.__lqSync = sync;
    const bg = backdropOf(el);
    if (bg && bgRo) {
      bg.__lqSync = sync;
      bgRo.observe(bg);
    }
    window.addEventListener('resize', sync, { passive: true });
    requestAnimationFrame(() => requestAnimationFrame(sync));
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => sync()).catch(() => {});
    }
  }

  function enhance(el) {
    if (!el || !el.hasAttribute || !el.hasAttribute('data-glass') || surfaces.has(el)) return;
    surfaces.add(el);

    const num = (v, fallback) => {
      const n = parseFloat(v);
      return Number.isFinite(n) ? n : fallback;
    };
    const o = {
      radius: num(el.dataset.radius, 20),
      bezel: num(el.dataset.bezel, 24),
      refraction: num(el.dataset.refraction, 40),
      frost: Math.min(1, Math.max(0, num(el.dataset.frost, 0.54))),
      blur: num(el.dataset.blur, 0),
      dispersion: el.dataset.dispersion === 'true',
      finish: el.dataset.finish || 'classic',
    };

    /* publish the corner so nested items can stay concentric */
    el.style.setProperty('--lq-radius', `${o.radius}px`);
    el.style.setProperty('--lq-frost', o.frost);
    if (o.blur) el.style.setProperty('--lq-blur', `${o.blur}px`);
    el.setAttribute('data-finish', o.finish);

    /* the anatomy: four layers, then the content above them */
    const content = document.createElement('div');
    content.className = 'lq-content';
    while (el.firstChild) content.append(el.firstChild);

    const ba = document.createElement('div');
    ba.className = 'lq-ba';
    ba.setAttribute('aria-hidden', 'true');
    const tint = document.createElement('div');
    tint.className = 'lq-tint';
    tint.setAttribute('aria-hidden', 'true');
    const rim = document.createElement('div');
    rim.className = 'lq-rim';
    rim.setAttribute('aria-hidden', 'true');
    el.append(ba, tint, rim, content);

    const reduced = window.matchMedia('(prefers-reduced-transparency: reduce)');
    const smallScreen = window.matchMedia('(max-width: 640px)');
    let tier = 'frost';
    if (!reduced.matches) {
      if (supportsBackdropURL && el.dataset.frostOnly == null && !smallScreen.matches) tier = 'refract';
      else if (el.dataset.copy != null) tier = 'copy';
    }
    el.dataset.lqTier = tier;

    let bb = null;
    let cp = null;
    if (tier === 'refract') {
      bb = document.createElement('div');
      bb.className = 'lq-bb';
      bb.setAttribute('aria-hidden', 'true');
      el.insertBefore(bb, tint);
    } else if (tier === 'copy') {
      el.setAttribute('data-lq-copy', '');
      cp = document.createElement('div');
      cp.className = 'lq-copy';
      cp.setAttribute('aria-hidden', 'true');
      el.insertBefore(cp, tint);
      wireCopy(el, cp);
    }

    const rebuild = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (!w || !h) return;

      let shape = null;
      let W = w;
      let H = h;
      let cap = Math.min(w, h) / 2;
      if (tier === 'copy') {
        shape = copyShape(el);
        if (!shape) { cp.style.display = 'none'; return; }
        cp.style.display = '';
        W = Math.max(4, Math.round(shape.bw));
        H = Math.max(4, Math.round(shape.bh));
        cap = Math.min(shape.w, shape.h) / 2;
      }

      const radius = Math.min(o.radius * (supportsSquircle ? 1.4 : 1), cap);
      const id = getFilter({
        W,
        H,
        radius,
        bezel: Math.min(o.bezel, cap),
        refraction: o.refraction,
        dispersion: o.dispersion && tier === 'refract',
        blur: tier === 'copy' ? Math.max(2, (o.blur || 10) * 0.55) : 0,
        shape,
      });

      if (bb) {
        bb.style.backdropFilter = `url(#${id})`;
        bb.style.webkitBackdropFilter = `url(#${id})`;
      }
      if (cp) cp.style.filter = `url(#${id})`;
    };
    el.__lqRebuild = rebuild;

    if (ro) ro.observe(el);
    rebuild();
  }

  function scan(root) {
    (root || document).querySelectorAll('[data-glass]').forEach(enhance);
  }

  function refresh() {
    surfaces.forEach((el) => { if (el.__lqRebuild) el.__lqRebuild(); });
  }

  const mo = 'MutationObserver' in window
    ? new MutationObserver((muts) => {
        for (const m of muts) {
          for (const n of m.addedNodes) {
            if (n.nodeType !== 1) continue;
            if (n.matches && n.matches('[data-glass]')) enhance(n);
            if (n.querySelectorAll) n.querySelectorAll('[data-glass]').forEach(enhance);
          }
        }
      })
    : null;

  function start() {
    scan();
    if (mo) mo.observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }

  window.LiquiGlass = { scan, enhance, refresh };
})();
