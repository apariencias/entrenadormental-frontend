#!/usr/bin/env node
/**
 * encoding-report.mjs — Auditoría de encoding confiable (fuente de verdad).
 *
 * Lee cada archivo de producción como Buffer real, decodifica UTF-8 estricto
 * y reporta problemas de codificación usando SOLO codepoints ASCII en la salida
 * (para que ninguna consola corrompa el reporte).
 *
 * Uso:  node scripts/encoding-report.mjs
 */

import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();

// Directorios que nunca audita
const SKIP_DIRS = new Set(['.git', 'node_modules', '.netlify', '.continue']);

// Archivos objetivo (producción + config). Se listan explícitamente.
const TARGETS = [
  'index.html',
  'la-calma-de-mama.html',
  'pareja-ideal.html',
  'mentoria.html',
  'success.html',
  'cancel.html',
  'css/style.css',
  'js/form-validation.js',
  'flow-field.js',
  'netlify/functions/create-checkout-session.js',
  'netlify/functions/send-contact.js',
  'netlify/functions/send-welcome.js',
  'netlify/functions/stripe-webhook.js',
  'netlify.toml',
  'package.json',
  'robots.txt',
  'sitemap.xml',
];

// ── Clasificación de codepoints ─────────────────────────────────────────────
// Rango de "ruido CJK / caja / otros" que indican mojibake avanzado.
function isJunk(cp) {
  return (
    (cp >= 0x3000 && cp <= 0x9fff) || // CJK, kana, etc.
    (cp >= 0xac00 && cp <= 0xd7af) || // Hangul
    (cp >= 0xf900 && cp <= 0xfaff) || // CJK compat
    (cp >= 0xff00 && cp <= 0xffef) || // Fullwidth
    cp === 0x201a || // ‚  (mojibake típico de bytes)
    cp === 0x0192    // ƒ  (mojibake típico)
  );
}

// Patrones de mojibake de "un ciclo" (Ã, Â, â, €) — SOLO los bytes que
// delatan re-codificación. Las comillas tipográficas (U+201C/201D/2019) NO
// se marcan aquí: son tipografía editorial legítima.
function isMojibake(cp) {
  return (
    cp === 0x00c3 || // Ã
    cp === 0x00c2 || // Â
    cp === 0x00e2 || // â
    cp === 0x20ac    // €
  );
}

// Guion "no separable" U+2011: SIEMPRE es un error tipográfico (debería ser
// ASCII '-'). La raya (U+2014), guion largo (U+2013), etc. son tipografía
// editorial legítima y NO se marcan.
function isDashAnomaly(cp) {
  return cp === 0x2011;
}

const REPLACEMENT = 0xfffd;
const SPANISH_OK = new Set([
  0x00e1, 0x00e9, 0x00ed, 0x00f3, 0x00fa, 0x00f1, // á é í ó ú ñ
  0x00c1, 0x00c9, 0x00cd, 0x00d3, 0x00da, 0x00d1, // Á É Í Ó Ú Ñ
  0x00bf, 0x00a1, 0x00ab, 0x00bb, 0x00b7, 0x00b0, 0x00bd, 0x00a0,
]);

function cpHex(cp) {
  return 'U+' + cp.toString(16).toUpperCase().padStart(4, '0');
}

// ── Analiza un archivo ──────────────────────────────────────────────────────
function analyze(file) {
  let abs;
  try {
    abs = join(ROOT, file);
    statSync(abs);
  } catch {
    return { file, missing: true };
  }

  const buf = readFileSync(abs);

  // 1) ¿Bytes válidos UTF-8?
  let utf8Valid = true;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    utf8Valid = false;
  }

  const text = new TextDecoder('utf-8').decode(buf);
  const cps = [...text].map((ch) => ch.codePointAt(0));

  const found = {
    fffd: 0,
    junk: 0,
    mojibake: 0,
    dash: 0,
    spanishOk: 0,
    samples: [],
  };

  const seen = new Set();
  cps.forEach((cp) => {
    if (cp === REPLACEMENT) found.fffd++;
    else if (isJunk(cp)) found.junk++;
    else if (isMojibake(cp)) found.mojibake++;
    else if (isDashAnomaly(cp)) found.dash++;
    if (SPANISH_OK.has(cp)) found.spanishOk++;

    const isProblem =
      cp === REPLACEMENT || isJunk(cp) || isMojibake(cp) || isDashAnomaly(cp);
    if (isProblem && !seen.has(cp) && found.samples.length < 8) {
      seen.add(cp);
      found.samples.push(cp);
    }
  });

  return { file, utf8Valid, ...found };
}

// ── Ejecuta ─────────────────────────────────────────────────────────────────
console.log('============================================================');
console.log(' ENCODING REPORT — fuente de verdad (salida solo-ASCII)');
console.log('============================================================\n');

let problems = 0;
const rows = [];

for (const file of TARGETS) {
  const r = analyze(file);
  if (r.missing) {
    console.log(`MISSING        ${file}`);
    continue;
  }
  const bad = r.fffd + r.junk + r.mojibake + r.dash;
  if (bad > 0 || !r.utf8Valid) problems++;

  const status = bad === 0 && r.utf8Valid ? 'CLEAN' : 'ISSUES';
  const sampleStr = r.samples.map(cpHex).join(' ');
  rows.push({
    file,
    status,
    utf8: r.utf8Valid ? 'yes' : 'NO',
    fffd: r.fffd,
    junk: r.junk,
    mojibake: r.mojibake,
    dash: r.dash,
    ok: r.spanishOk,
    sampleStr,
  });
}

// Imprime en formato de tabla ancha
const pad = (s, n) => String(s).padEnd(n);
console.log(
  pad('FILE', 44) + pad('STATUS', 8) + pad('UTF8', 6) +
  pad('FFFD', 6) + pad('JUNK', 6) + pad('MOJI', 6) + pad('DASH', 6) + 'TILDES_OK'
);
console.log('-'.repeat(94));
for (const r of rows) {
  console.log(
    pad(r.file, 44) + pad(r.status, 8) + pad(r.utf8, 6) +
    pad(r.fffd, 6) + pad(r.junk, 6) + pad(r.mojibake, 6) + pad(r.dash, 6) + r.ok
  );
}

console.log('\n------------------------------------------------------------');
console.log('Detalle de codepoints sospechosos (por archivo):');
let anyDetail = false;
for (const r of rows) {
  if (r.status === 'ISSUES' && r.sampleStr) {
    console.log(`  ${r.file}: ${r.sampleStr}`);
    anyDetail = true;
  }
}
if (!anyDetail) console.log('  (ninguno)');

console.log('\n------------------------------------------------------------');
if (problems === 0) {
  console.log('RESULTADO: TODO LIMPIO — 0 problemas de encoding.');
} else {
  console.log(`RESULTADO: ${problems} archivo(s) con problemas.`);
}
console.log('------------------------------------------------------------');
