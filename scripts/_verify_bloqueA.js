// Verificación del BLOQUE A — conexión del conteo del espejo y el modal dinámico.
// Puro análisis estático: no ejecuta la página.
const fs = require('fs');
const h = fs.readFileSync('index.html', 'utf8');

const checks = [];

// 1) Los IDs que el JS necesita deben existir una sola vez en el marcado
const need = ['espejo-result', 'espejo-count', 'espejo-total', 'espejo-result-text',
              'espejo-modal-title', 'espejo-modal-desc', 'espejo', 'espejo-modal'];
for (const id of need) {
  const n = (h.match(new RegExp('id="' + id + '"', 'g')) || []).length;
  checks.push([`id "${id}" existe 1x`, n === 1, `encontrado ${n}`]);
}

// 2) Las 6 casillas deben compartir name="espejo_item"
//    Solo cuentan <input ... name="espejo_item">, no el selector del JS.
const cbs = (h.match(/<input[^>]*name="espejo_item"/g) || []).length;
checks.push(['6 casillas espejo_item', cbs === 6, `encontradas ${cbs}`]);
// Y el selector del JS debe seguir apuntando al mismo name
checks.push(['selector JS apunta a espejo_item',
  h.includes("querySelectorAll('input[name=\"espejo_item\"]')")]);

// 3) ¿copyFor / updateEspejo se declaran ANTES de usarse?
const iCopyFor   = h.indexOf('function copyFor');
const iUpdate    = h.indexOf('function updateEspejo');
const iListener  = h.indexOf("checkboxes.forEach(cb => cb.addEventListener('change', updateEspejo))");
checks.push(['copyFor antes del listener', iCopyFor > 0 && iCopyFor < iListener, `${iCopyFor} < ${iListener}`]);
checks.push(['updateEspejo antes del listener', iUpdate > 0 && iUpdate < iListener, `${iUpdate} < ${iListener}`]);

// 4) Las constantes del conteo deben declararse ANTES de updateEspejo (TDZ)
const consts = ['espejoResult', 'espejoCountEl', 'espejoTotalEl', 'espejoResultTx', 'modalTitle', 'modalDesc'];
for (const c of consts) {
  const decl = h.indexOf('const ' + c);
  checks.push([`${c} declarado antes de updateEspejo`, decl > 0 && decl < iUpdate, `${decl} < ${iUpdate}`]);
}

// 5) Cada tramo de copy debe tener sus 3 campos
const copyBlock = h.slice(h.indexOf('const COPY ='), h.indexOf('// Elige el tramo'));
for (const k of ['1:', '2:', '3:', '6:']) {
  const seg = copyBlock.slice(copyBlock.indexOf(k));
  const has = ['result:', 'title:', 'desc:'].every(f => seg.indexOf(f) > 0);
  checks.push([`COPY[${k}] completo`, has, has ? 'ok' : 'falta campo']);
}

// 6) updateEspejo debe refrescar el conteo, el texto y el modal
const upd = h.slice(iUpdate, iListener);
checks.push(['updateEspejo setea espejoCountEl', upd.includes('espejoCountEl.textContent')]);
checks.push(['updateEspejo setea espejoResultTx', upd.includes('espejoResultTx.textContent')]);
checks.push(['updateEspejo setea modalTitle', upd.includes('modalTitle.textContent')]);
checks.push(['updateEspejo setea modalDesc', upd.includes('modalDesc.textContent')]);
checks.push(['updateEspejo mantiene var marked', upd.includes('marked = n > 0')]);

let fail = 0;
for (const [name, ok, info] of checks) {
  if (!ok) fail++;
  console.log((ok ? 'OK   ' : 'FALLA') + '  ' + name + (info ? '  [' + info + ']' : ''));
}
console.log('\n' + (fail ? fail + ' PROBLEMA(S)' : 'TODO CORRECTO'));
