/**
 * flow-field.js — Entrenador Mental · Breathing Gold Flow Field (v4)
 * ---------------------------------------------------------------------------
 * Animación de partículas doradas para el hero. Autocontenida, sin dependencias
 * externas. Robusta ante cualquier forma de carga (directa o diferida).
 *
 * USO EN UNA LANDING:
 *   1) Dentro del hero:
 *        <canvas id="flow-canvas" aria-hidden="true"></canvas>
 *   2) Opcional, antes del script:
 *        <script>
 *          window.FLOW_FIELD_CONFIG = {
 *            theme: 'romantic',   // 'gold' | 'romantic' | 'calm' (u omitir)
 *            speedFactor: 0.32,
 *            opacityFactor: 0.6,
 *            density: 1.0
 *          };
 *        </script>
 *   3) <script src="flow-field.js"></script>
 *
 *   Funciona igual si el script se carga con <script src> (síncrono),
 *   con defer/async, o inyectado dinámicamente después de DOMContentLoaded.
 *
 * CONFIG (window.FLOW_FIELD_CONFIG) — todos opcionales:
 *   theme         'gold' | 'romantic' | 'calm'     paleta de color   [gold]
 *   speedFactor   número 0.1–1.5                    velocidad flujo  [0.5]
 *   opacityFactor número 0.1–1.0                    intensidad       [0.6]
 *   density       número 0.3–1.5                    densidad         [1.0]
 *
 * API EN TIEMPO REAL (window.FlowField):
 *   FlowField.setSpeed(factor)     ajusta velocidad global
 *   FlowField.setColors([hex,...]) recolorea (acepta hex en [0])
 *   FlowField.pause() / resume()   control manual del loop
 *   FlowField.destroy()            detiene y libera (SPA-friendly)
 *
 * Rendimiento:
 *   - Respeta prefers-reduced-motion (no dibuja).
 *   - Pausa el loop cuando el hero sale del viewport.
 *   - Pausa el loop cuando la pestaña no está visible.
 *   - Delta-time acotado: sin saltos tras pausas.
 *   - Idempotente: nunca crea dos loops sobre el mismo canvas.
 */
(function () {
  'use strict';

  // ── Paletas por tema: tono base HSL y variación por profundidad (z) ────────
  var THEMES = {
    gold:     { hue: 44,  satBase: 46, satRange: 20, lightBase: 48, lightRange: 18 },
    romantic: { hue: 22,  satBase: 50, satRange: 18, lightBase: 54, lightRange: 16 },
    calm:     { hue: 210, satBase: 40, satRange: 18, lightBase: 55, lightRange: 16 }
  };

  var DEFAULT_CONFIG = {
    theme: 'gold',
    speedFactor: 0.5,
    opacityFactor: 0.6,
    density: 1.0
  };

  // ── Estado del módulo (una sola instancia por página) ──────────────────────
  var state = {
    canvas: null,
    ctx: null,
    config: null,
    palette: null,
    particles: [],
    W: 0,
    H: 0,
    raf: null,
    lastTimestamp: 0,
    heroVisible: true,
    customColors: null,   // null = usar paleta por tema
    pendingSpeed: null,   // ajuste pedido antes de boot (se aplica en init)
    running: false
  };

  var MAX_DELTA_MS = 200;

  /* ── Utilidades ──────────────────────────────────────────────────────────── */

  function clamp(n, min, max) {
    return Math.min(max, Math.max(min, n));
  }

  function numOrDefault(value, def, min, max) {
    if (typeof value !== 'number' || isNaN(value)) return def;
    return clamp(value, min, max);
  }

  function resolveConfig() {
    var raw = window.FLOW_FIELD_CONFIG || {};
    var themeName = (typeof raw.theme === 'string' && THEMES[raw.theme]) ? raw.theme : DEFAULT_CONFIG.theme;
    return {
      themeName:     themeName,
      speedFactor:   numOrDefault(raw.speedFactor,   DEFAULT_CONFIG.speedFactor,   0.1, 1.5),
      opacityFactor: numOrDefault(raw.opacityFactor, DEFAULT_CONFIG.opacityFactor, 0.1, 1.0),
      density:       numOrDefault(raw.density,       DEFAULT_CONFIG.density,       0.3, 1.5)
    };
  }

  /* ── Pseudo-Perlin: tres octavas de seno/coseno entrelazadas ──────────────── */
  function noise(x, y, t) {
    return (
      Math.sin(x * 0.85 + t * 0.26) * Math.cos(y * 0.62 + t * 0.18) +
      Math.sin(x * 1.32 + y * 0.88 + t * 0.12) * 0.48 +
      Math.cos(x * 0.41 - y * 1.05 + t * 0.08) * 0.28
    ) / 1.76;
  }

  /* ── Dimensiones con soporte DPR ──────────────────────────────────────────── */
  function resize() {
    if (!state.canvas) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    state.W = state.canvas.clientWidth || window.innerWidth;
    state.H = state.canvas.clientHeight || window.innerHeight;
    state.canvas.width  = Math.round(state.W * dpr);
    state.canvas.height = Math.round(state.H * dpr);
    state.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /* ── Construcción de partículas ───────────────────────────────────────────── */
  function buildParticles() {
    state.particles = [];
    var base = Math.min(560, Math.round((state.W * state.H) / 3400));
    var count = Math.max(60, Math.round(base * state.config.density));
    for (var i = 0; i < count; i++) {
      var z = Math.random();
      state.particles.push({
        x:           Math.random() * state.W,
        y:           Math.random() * state.H,
        z:           z,
        size:        0.35 + z * 1.55,
        baseOpacity: (0.06 + z * 0.44) * state.config.opacityFactor,
        speed:       0.20 + z * 0.75,
        phase:       Math.random() * Math.PI * 2,
        hueShift:    (Math.random() - 0.5) * 9
      });
    }
  }

  function softResetAfterPause() {
    for (var i = 0; i < state.particles.length; i++) {
      state.particles[i].phase = (state.particles[i].phase + 0.01) % (Math.PI * 2);
    }
  }

  /* ── Color final de una partícula ────────────────────────────────────────── */
  function particleColor(p, alpha) {
    if (state.customColors) {
      var c = state.customColors;
      return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + alpha.toFixed(3) + ')';
    }
    var pal = state.palette;
    var h = pal.hue + p.hueShift;
    var s = pal.satBase + p.z * pal.satRange;
    var l = pal.lightBase + p.z * pal.lightRange;
    return 'hsla(' + h.toFixed(1) + ',' + s.toFixed(1) + '%,' + l.toFixed(1) + '%,' + alpha.toFixed(3) + ')';
  }

  /* ── Loop de dibujo ──────────────────────────────────────────────────────── */
  function draw(now) {
    state.raf = requestAnimationFrame(draw);

    if (!state.lastTimestamp) { state.lastTimestamp = now; return; }

    var deltaMs = now - state.lastTimestamp;
    if (deltaMs > MAX_DELTA_MS) {
      deltaMs = 16.67;
      softResetAfterPause();
    }
    var deltaSec = deltaMs / 1000;
    state.lastTimestamp = now;

    var t = performance.now() / 1000;
    var breath = 0.68 + Math.sin(t * 0.785) * 0.32;
    var moveFactor = deltaSec * 60 * state.config.speedFactor;

    // Trail: deja estelas sutiles sobre el fondo del hero.
    state.ctx.fillStyle = 'rgba(10,10,10,0.15)';
    state.ctx.fillRect(0, 0, state.W, state.H);

    for (var i = 0; i < state.particles.length; i++) {
      var p = state.particles[i];
      var angle = noise(p.x / 230, p.y / 230, t) * Math.PI * 2.65;

      p.x += Math.cos(angle) * p.speed * breath * moveFactor;
      p.y += Math.sin(angle) * p.speed * breath * 0.66 * moveFactor;

      if (p.x < -4) p.x = state.W + 4;
      else if (p.x > state.W + 4) p.x = -4;
      if (p.y < -4) p.y = state.H + 4;
      else if (p.y > state.H + 4) p.y = -4;

      var o = p.baseOpacity * (0.60 + Math.sin(t * 0.82 + p.phase) * 0.40);

      state.ctx.beginPath();
      state.ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      state.ctx.fillStyle = particleColor(p, o);
      state.ctx.fill();
    }
  }

  /* ── Control único del loop ──────────────────────────────────────────────── */
  function startLoop() {
    if (state.raf) return;             // ya corriendo
    if (!state.heroVisible) return;    // hero fuera de pantalla
    if (document.hidden) return;       // pestaña oculta
    state.lastTimestamp = 0;
    state.running = true;
    state.raf = requestAnimationFrame(draw);
  }

  function stopLoop() {
    if (state.raf) {
      cancelAnimationFrame(state.raf);
      state.raf = null;
    }
    state.running = false;
  }

  /* ── Init: mide + construye (idempotente sobre el canvas ya montado) ──────── */
  function init() {
    resize();
    buildParticles();
    state.ctx.clearRect(0, 0, state.W, state.H);
    state.lastTimestamp = 0;
    startLoop();
  }

  /* ── Observadores: viewport + visibilidad de pestaña ─────────────────────── */
  function attachObservers() {
    if ('IntersectionObserver' in window) {
      var hero = state.canvas.closest('.hero') || state.canvas;
      var visIO = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          state.heroVisible = e.isIntersecting;
          if (state.heroVisible) startLoop();
          else stopLoop();
        });
      }, { threshold: 0 });
      visIO.observe(hero);
    }

    var resizeTimer;
    window.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(init, 180);
    }, { passive: true });

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        stopLoop();
      } else {
        state.lastTimestamp = 0;
        softResetAfterPause();
        startLoop();
      }
    });
  }

  /* ── Boot idempotente ────────────────────────────────────────────────────── */
  function boot() {
    var canvas = document.getElementById('flow-canvas');
    if (!canvas) return;
    if (canvas.dataset.flowFieldInit === 'true') return;   // ya inicializado
    canvas.dataset.flowFieldInit = 'true';

    // Accesibilidad: no dibujar si el usuario prefiere movimiento reducido.
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      canvas.style.display = 'none';
      return;
    }

    var ctx = canvas.getContext('2d');
    if (!ctx) return;

    state.canvas = canvas;
    state.ctx = ctx;
    state.config = resolveConfig();
    state.palette = THEMES[state.config.themeName];

    // Si setSpeed() se llama antes del boot, aplicar el valor pendiente.
    if (state.pendingSpeed !== null) {
      state.config.speedFactor = state.pendingSpeed;
      state.pendingSpeed = null;
    }

    init();
    attachObservers();
  }

  /* ── API pública en tiempo real (window.FlowField) ───────────────────────── */
  window.FlowField = {
    setSpeed: function (factor) {
      if (typeof factor !== 'number' || isNaN(factor)) return;
      var v = clamp(factor, 0.1, 1.5);
      if (state.config) state.config.speedFactor = v;
      else state.pendingSpeed = v;   // boot() aun no corrio: se aplica en init()
    },
    setColors: function (colors) {
      if (!Array.isArray(colors) || colors.length < 1) return;
      var first = colors[0];
      if (typeof first === 'string' && first.charAt(0) === '#') {
        var hex = first.replace('#', '');
        if (hex.length === 6) {
          state.customColors = [
            parseInt(hex.substring(0, 2), 16),
            parseInt(hex.substring(2, 4), 16),
            parseInt(hex.substring(4, 6), 16)
          ];
        }
      }
    },
    pause: function () { stopLoop(); },
    resume: function () { state.lastTimestamp = 0; startLoop(); },
    destroy: function () {
      stopLoop();
      if (state.canvas) {
        state.canvas.dataset.flowFieldInit = 'false';
        try { state.ctx.clearRect(0, 0, state.W, state.H); } catch (e) { /* noop */ }
      }
      state.particles = [];
      state.canvas = null;
      state.ctx = null;
    }
  };

  /* ── Arranque robusto: soporta carga directa y diferida ──────────────────── */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
