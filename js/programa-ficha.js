/* ==========================================================================
   PROGRAMA-FICHA.JS — Fuente única de la fecha de inicio en la home
   ==========================================================================
   PROPÓSITO
   La fecha de "próximo inicio" de cada tarjeta en #seleccion-realidad NO se
   escribe en el index. Se lee en tiempo real del CONFIG_FECHAS de la landing
   de cada curso. Así, cuando edites la fecha en la landing (su única zona
   editable), la home se actualiza sola. Cero duplicación, cero desincronía.

   FUENTE
   Cada landing expone `window.CONFIG_FECHAS` (array). La ficha toma la primera
   entrada con estado "disponible" — es decir, el próximo inicio real.

   FALLBACK
   Si la landing no responde (offline, archivo bloqueado), conserva el texto
   que traiga el HTML. Nunca deja un hueco vacío.
   ========================================================================== */

(function () {
    'use strict';

    const CACHE_PREFIX = 'ficha-fechas:';
    const CACHE_TTL    = 1000 * 60 * 60;  // 1 hora

    /* ----------------------------------------------------------------------
       Normaliza la fecha corta: "Lunes 30 de Noviembre" -> "lunes 30 de nov."
       Se mantiene el día completo, mes abreviado con punto. Tono editorial,
       sin ruido. Si el formato no coincide, devuelve el texto limpio.
       ---------------------------------------------------------------------- */
    function fechaCorta(dia) {
        if (!dia) return '';
        const texto = String(dia).trim().replace(/\s+/g, ' ');
        const meses = {
            enero: 'ene', febrero: 'feb', marzo: 'mar', abril: 'abr',
            mayo: 'may', junio: 'jun', julio: 'jul', agosto: 'ago',
            septiembre: 'sep', setiembre: 'sep', octubre: 'oct',
            noviembre: 'nov', diciembre: 'dic'
        };
        // Captura: "Lunes 11 de Enero" / "Martes 19 de Enero"
        const m = texto.match(/^([^\d]+?)\s*(\d{1,2})\s+de\s+([A-Za-zÁÉÍÓÚáéíóúñ]+)/i);
        if (!m) return texto.toLowerCase();
        const diaSemana = m[1].trim().toLowerCase();
        const num       = parseInt(m[2], 10);
        const mes       = meses[m[3].toLowerCase()] || m[3].toLowerCase().slice(0, 3);
        return `${diaSemana} ${num} de ${mes}.`;
    }

    /* Primera fecha realmente disponible = próximo inicio.
       Ignora las marcadas como "lleno". */
    function proximoInicio(fechas) {
        if (!Array.isArray(fechas) || !fechas.length) return null;
        const disponibles = fechas.filter(f => f && f.estado !== 'lleno' && f.dia);
        return disponibles.length ? disponibles[0] : null;
    }

    /* ---- caché en sessionStorage: solo para evitar repedir el HTML -------- */
    function leerCache(url) {
        try {
            const raw = sessionStorage.getItem(CACHE_PREFIX + url);
            if (!raw) return null;
            const data = JSON.parse(raw);
            if (!data || (Date.now() - data.t) > CACHE_TTL) return null;
            return data.fechas;
        } catch (e) { return null; }
    }
    function escribirCache(url, fechas) {
        try {
            sessionStorage.setItem(CACHE_PREFIX + url, JSON.stringify({ t: Date.now(), fechas }));
        } catch (e) { /* modo privado / cuota: se ignora */ }
    }

    /* ---- Extrae CONFIG_FECHAS del HTML de la landing ---------------------- */
    async function obtenerFechasLanding(landingUrl) {
        const cache = leerCache(landingUrl);
        if (cache) return cache;

        const res = await fetch(landingUrl, { credentials: 'same-origin' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const html = await res.text();

        // Se aísla la declaración del arreglo y se leen SOLO los campos que la
        // ficha necesita (dia, estado). Sin eval: el HTML descargado nunca se ejecuta.
        const m = html.match(/const\s+CONFIG_FECHAS\s*=\s*\[([\s\S]*?)\]\s*;/);
        if (!m) throw new Error('CONFIG_FECHAS no encontrado');

        const fechas = [];
        const entradas = m[1].match(/\{[^{}]*\}/g) || [];
        entradas.forEach(obj => {
            const dia    = obj.match(/dia\s*:\s*(["'`])(.*?)\1/);
            const estado = obj.match(/estado\s*:\s*(["'`])(.*?)\1/);
            if (dia) fechas.push({ dia: dia[2], estado: estado ? estado[2] : 'disponible' });
        });
        if (!fechas.length) throw new Error('CONFIG_FECHAS vacío');

        escribirCache(landingUrl, fechas);
        return fechas;
    }

    /* ---- Rellena una ficha concreta -------------------------------------- */
    async function pintarFicha(nodo) {
        const landing    = nodo.getAttribute('data-landing');
        const fechaOut   = nodo.querySelector('[data-ficha="fecha"]');
        if (!landing || !fechaOut) return;

        try {
            const fechas = await obtenerFechasLanding(landing);
            const prox   = proximoInicio(fechas);
            if (!prox) return; // conserva el texto de respaldo

            const corta = fechaCorta(prox.dia);
            if (corta) fechaOut.textContent = corta;
            nodo.classList.add('is-synced'); // permite animación de "actualizado"
        } catch (err) {
            // Silencioso por diseño: el fallback ya está en el HTML.
            nodo.classList.add('is-fallback');
        }
    }

    /* ---- Arranque -------------------------------------------------------- */
    function init() {
        const fichas = document.querySelectorAll('[data-ficha-programa]');
        if (!fichas.length) return;
        fichas.forEach(pintarFicha);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }
})();
