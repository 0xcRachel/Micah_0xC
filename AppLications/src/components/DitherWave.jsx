import { useEffect, useRef } from 'react';

// ==================== PIXEL DITHER WAVE ====================
// Canvas2D pixel/dither sweep + card swell. Ported from the MoonLab
// "Plans & billing" source (D:\StudioCompany\docs\billing-pixel-swell.md).
//
// Differences from the original, and why:
//  - No TypeScript: this project is plain JSX.
//  - Hues are the kitsune palette; lightness/saturation switch on the body's
//    .dark-mode class so the wave reads on both the lavender daylight card
//    and the plum night card.
//  - onReveal/onFinish live in a ref. The originals sat in the effect deps,
//    which restarts the animation on every parent re-render (React 18 hands
//    you a new function identity each render).
//  - A missing sourceSelector no longer aborts the wave; it just means no
//    cell lights up like a pressed button.

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

// Hue rings: lavender -> orchid -> plum, with one champagne spark so the
// sweep has a warm beat against all that purple.
const PALETTES = {
  KITSUNE: [278, 292, 306, 320, 268, 338, 44, 284],
};

const DURATION = 1440;
const PULL_DURATION = 700;
const PULL_DEPTH = 0.07;
const BLUR_RADIUS = 12;
const BLUR_REACH = 62;
const BLUR_FRONT = 1.6;
const BLUR_TRAIL = 1.1;
const BLUR_RINGS = 5;
const STEP = 12;

const isDark = () =>
  typeof document !== 'undefined' &&
  document.body.classList.contains('dark-mode');

function makePalette(hues, dark) {
  return hues.map((hue) =>
    dark ? `hsl(${hue} 88% 68%)` : `hsl(${hue} 62% 55%)`
  );
}

function makeHalo(hues, dark) {
  const halo = document.createElement('canvas');
  halo.width = halo.height = 192;
  const context = halo.getContext('2d');
  if (!context) return halo;

  const lit = dark ? 69 : 60;
  const mid = dark ? 58 : 52;
  const head = dark ? 0.7 : 0.34;
  const tail = dark ? 0.28 : 0.13;

  hues.forEach((hue, index) => {
    const angle = (index / hues.length) * Math.PI * 2;
    const x = 96 + Math.cos(angle) * 54;
    const y = 96 + Math.sin(angle) * 54;
    const glow = context.createRadialGradient(x, y, 0, x, y, 40);
    glow.addColorStop(0, `hsl(${hue} 100% ${lit}% / ${head})`);
    glow.addColorStop(0.45, `hsl(${hue} 100% ${mid}% / ${tail})`);
    glow.addColorStop(1, `hsl(${hue} 100% ${mid}% / 0)`);
    context.fillStyle = glow;
    context.fillRect(0, 0, 192, 192);
  });
  return halo;
}

/** Ring blur strength: peaks on the crest, decays ahead and behind it. */
function blurAt(distance, crest) {
  const t = (distance - crest) / BLUR_REACH;
  return t < 0 ? Math.exp(-t * t * BLUR_FRONT) : Math.exp(-t * BLUR_TRAIL);
}

export default function DitherWave({
  plan = 'KITSUNE',
  x,
  y,
  replay,
  sourceSelector,
  contentSelector,
  pullContent = true,
  onReveal,
  onFinish,
}) {
  const canvas = useRef(null);
  const callbacks = useRef({ onReveal, onFinish });
  callbacks.current.onReveal = onReveal;
  callbacks.current.onFinish = onFinish;

  useEffect(() => {
    const surface = canvas.current;
    const host = surface?.parentElement;
    const mode = window.matchMedia('(prefers-reduced-motion: reduce)');
    const context = surface?.getContext('2d');
    const finish = () => {
      callbacks.current.onReveal?.(replay);
      callbacks.current.onFinish?.(replay);
    };
    if (!surface || !host || !context || mode.matches || document.hidden) {
      finish();
      return undefined;
    }

    const bounds = surface.getBoundingClientRect();
    const { width, height } = bounds;
    if (!width || !height) {
      finish();
      return undefined;
    }

    const button = sourceSelector ? host.querySelector(sourceSelector) : null;
    const control = button
      ? button.getBoundingClientRect()
      : { left: 0, right: 0, top: 0, bottom: 0 };

    const scale = Math.min(window.devicePixelRatio || 1, 2);
    surface.width = Math.round(width * scale);
    surface.height = Math.round(height * scale);
    context.scale(scale, scale);

    const originX = width * x;
    const originY = height * y;
    const reach = Math.hypot(
      Math.max(originX, width - originX),
      Math.max(originY, height - originY) * 1.2
    );

    // Progressive blur: stacked rings, each masked to a band around the crest.
    const content = contentSelector ? host.querySelector(contentSelector) : null;
    if (content) {
      content.style.transformOrigin = `${originX}px ${originY}px`;
      content.style.willChange = 'transform';
    }
    const rings = [];
    if (content) {
      for (let index = 0; index < BLUR_RINGS; index += 1) {
        const ring = document.createElement('div');
        ring.className = 'wave-blur';
        ring.setAttribute('aria-hidden', 'true');
        ring.style.setProperty('--wave-origin', `${originX}px ${originY}px`);
        host.insertBefore(ring, content);
        rings.push({
          element: ring,
          offset: (index - (BLUR_RINGS - 1) / 2) * BLUR_REACH * 0.62,
        });
      }
    }
    const resetRings = () => {
      for (const ring of rings) {
        ring.element.style.backdropFilter = '';
        ring.element.style.setProperty('-webkit-backdrop-filter', '');
        ring.element.style.setProperty('mask-image', 'none');
        ring.element.style.setProperty('-webkit-mask-image', 'none');
      }
    };
    const removeRings = () => {
      resetRings();
      for (const ring of rings) ring.element.remove();
      rings.length = 0;
    };

    const dark = isDark();
    const hues = PALETTES[plan] ?? PALETTES.KITSUNE;
    const palette = makePalette(hues, dark);
    const halo = makeHalo(hues, dark);
    const flash = dark ? '#fff' : '#7d55a0';
    const checker = dark ? '#1c1230' : '#f7f1f6';

    const cells = [];
    for (let row = 0; row * STEP < height; row += 1) {
      for (let col = 0; col * STEP < width; col += 1) {
        const left = col * STEP + 1;
        const top = row * STEP + 1;
        const dx = left - originX;
        const dy = top - originY;
        const angle = Math.atan2(dy, dx);
        const dither = ((BAYER[(row % 4) * 4 + (col % 4)] ?? 0) + 0.5) / 16;
        cells.push({
          x: left,
          y: top,
          delay: Math.abs(dx) / width,
          distance:
            Math.hypot(dx, dy * 1.2) + Math.sin(angle * 3 + row * 0.07) * 9,
          edge: Math.min(left, top, width - left, height - top),
          threshold: dither,
          color: Math.floor((angle + Math.PI) * 1.45 + col * 0.045 + row * 0.08),
          driftX: Math.cos(angle) * (4 + dither * 15),
          driftY: Math.sin(angle) * (3 + dither * 11),
          button:
            control.left < bounds.left + left &&
            bounds.left + left < control.right &&
            control.top < bounds.top + top &&
            bounds.top + top < control.bottom,
        });
      }
    }

    let frame = 0;
    let start;
    let revealed = false;
    surface.dataset.active = 'true';

    function reveal() {
      if (revealed) return;
      revealed = true;
      callbacks.current.onReveal?.(replay);
    }

    function stop() {
      cancelAnimationFrame(frame);
      context.clearRect(0, 0, width, height);
      if (surface) delete surface.dataset.active;
      removeRings();
      if (content) {
        content.style.transform = '';
        content.style.transformOrigin = '';
        content.style.willChange = '';
      }
      reveal();
      callbacks.current.onFinish?.(replay);
    }

    function draw(now) {
      if (start === undefined) start = now;
      const time = now - start;
      context.clearRect(0, 0, width, height);
      if (time >= DURATION) {
        stop();
        return;
      }
      if (time >= 580) reveal();

      const expansion = Math.min(1, Math.max(0, (time - 115) / 810));
      const radius = (1 - (1 - expansion) ** 1.33) * (reach + 25);
      const dissolve = Math.min(
        1,
        Math.max(0, (time - 820) / (DURATION - 820))
      );
      const fade = (1 - dissolve) ** 1.4;
      const charge = Math.max(0, 1 - time / 310);
      const swell = Math.sin(Math.PI * Math.min(1, expansion));
      const pull =
        time < PULL_DURATION ? Math.sin((Math.PI * time) / PULL_DURATION) : 0;
      const uFade = Math.min(1, Math.max(0, (time - 110) / 90)) * fade;

      // uPull: the content sinks towards the wave origin, then eases back.
      if (content && pullContent) {
        content.style.transform =
          pull > 0.001 ? `scale(${(1 - PULL_DEPTH * pull).toFixed(4)})` : '';
      }

      // uBlur: one masked backdrop-filter ring per band around the crest.
      // Rings stay fully opaque; the mask gradient does the fading, because an
      // element with both opacity and backdrop-filter double-composites the
      // backdrop and visibly washes the card out.
      if (uFade > 0) {
        for (const ring of rings) {
          const distance = Math.max(0, radius + ring.offset);
          const strength = blurAt(distance, radius) * uFade;
          const blur = BLUR_RADIUS * strength;
          const element = ring.element;
          if (blur < 0.25) {
            element.style.setProperty('mask-image', 'none');
            element.style.setProperty('-webkit-mask-image', 'none');
            continue;
          }
          const inner = Math.max(0, distance - BLUR_REACH * 0.5);
          const outer = distance + BLUR_REACH * 0.5;
          const peak = Math.min(1, strength * 1.3);
          const mask =
            `radial-gradient(circle at ${originX}px ${originY}px,` +
            ` rgba(0,0,0,0) ${inner.toFixed(1)}px,` +
            ` rgba(0,0,0,${peak.toFixed(3)}) ${((inner + outer) / 2).toFixed(1)}px,` +
            ` rgba(0,0,0,0) ${outer.toFixed(1)}px)`;
          element.style.backdropFilter = `blur(${blur.toFixed(2)}px)`;
          element.style.setProperty('-webkit-backdrop-filter', `blur(${blur.toFixed(2)}px)`);
          element.style.setProperty('mask-image', mask);
          element.style.setProperty('-webkit-mask-image', mask);
        }
      } else {
        resetRings();
      }

      const haloSize = Math.max(1, radius * 3.55);
      context.globalAlpha = swell ** 0.85 * fade * (dark ? 0.72 : 0.5);
      context.drawImage(
        halo,
        originX - haloSize / 2,
        originY - haloSize / 2,
        haloSize,
        haloSize
      );
      context.globalAlpha = 1;

      for (const cell of cells) {
        const delta = radius - cell.distance;
        const crest = Math.max(0, 1 - Math.abs(delta) / (31 + swell * 32));
        const trail =
          delta > 0 ? Math.max(0, 1 - delta / 150) * (0.28 + swell * 0.24) : 0;
        const rim =
          (1 - Math.min(1, cell.edge / 18)) *
          Math.min(1, Math.max(0, 1 - Math.abs(delta) / 105)) *
          0.53;
        const white = cell.button && cell.delay < time / 380 ? charge : 0;
        const strength = Math.min(
          1,
          white + (crest * 0.92 + trail + rim) * expansion ** 0.28 * fade
        );
        // Start with an inverted checker on the illuminated button, then let
        // the spectrum take over.
        if (
          cell.button &&
          time < 230 &&
          cell.delay < time / 380 &&
          cell.threshold < 0.52
        ) {
          context.globalAlpha = Math.min(0.88, charge + 0.19);
          context.fillStyle = checker;
          context.fillRect(cell.x, cell.y, STEP - 2, STEP - 2);
          continue;
        }
        if (
          strength < cell.threshold * (0.8 + dissolve * 0.55) ||
          strength < 0.045
        ) {
          continue;
        }
        context.fillStyle =
          white > 0.52 || (strength > 0.92 && cell.threshold < 0.2)
            ? flash
            : palette[(cell.color + Math.floor(time / 115)) % palette.length] ??
              flash;
        context.globalAlpha = Math.min(1, 0.3 + strength * 0.72) * fade;
        const size = Math.max(
          1,
          Math.round((STEP - 4 + strength * 2) * (1 - dissolve * 0.7))
        );
        context.fillRect(
          cell.x + Math.round(cell.driftX * dissolve),
          cell.y + Math.round(cell.driftY * dissolve),
          size,
          size
        );
      }
      context.globalAlpha = 1;
      frame = requestAnimationFrame(draw);
    }

    frame = requestAnimationFrame(draw);

    const onVisibility = () => {
      if (document.hidden) stop();
    };
    const onMotion = () => {
      if (mode.matches) stop();
    };
    document.addEventListener('visibilitychange', onVisibility);
    mode.addEventListener('change', onMotion);

    return () => {
      cancelAnimationFrame(frame);
      removeRings();
      if (content) {
        content.style.transform = '';
        content.style.transformOrigin = '';
        content.style.willChange = '';
      }
      delete surface.dataset.active;
      document.removeEventListener('visibilitychange', onVisibility);
      mode.removeEventListener('change', onMotion);
    };
  }, [contentSelector, plan, pullContent, replay, sourceSelector, x, y]);

  return (
    <canvas
      ref={canvas}
      className="dither-wave"
      tabIndex={-1}
      aria-hidden="true"
    />
  );
}
