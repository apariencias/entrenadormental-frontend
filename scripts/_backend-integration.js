// Prueba de integración del BACKEND real — sin red, sin cobros, sin correos.
// Carga .env, mockea Stripe vía require.cache e intercepta global.fetch (usado por Resend).

const path = require('path');
const fs = require('fs');

for (const line of fs.readFileSync('.env', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
  if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}

const Module = require('module');
const origRequire = Module.prototype.require;
let capturedStripe = null;
Module.prototype.require = function (id) {
  if (id === 'stripe') {
    return function () {
      return { checkout: { sessions: { create: async (opts) => {
        capturedStripe = opts;
        return { url: 'https://checkout.stripe.test/ABC', id: 'cs_test_123' };
      } } } };
    };
  }
  return origRequire.apply(this, arguments);
};

let capturedEmailBody = null;
const origFetch = global.fetch;
global.fetch = async (url, opts) => {
  if (typeof url === 'string' && url.includes('api.resend.com')) {
    capturedEmailBody = opts && opts.body ? JSON.parse(opts.body) : null;
    return { ok: true, status: 200, json: async () => ({ id: 'email_test_1' }), text: async () => '' };
  }
  return origFetch(url, opts);
};

const ev = (obj) => ({ httpMethod: 'POST', body: JSON.stringify(obj), headers: { 'content-type': 'application/json' } });

(async () => {
  let pass = 0, fail = 0;
  const check = (l, c, extra) => { console.log((c ? '  PASS  ' : '  FAIL  ') + l + (extra ? '  ->  ' + extra : '')); c ? pass++ : fail++; };

  const checkout = require(path.resolve('netlify/functions/create-checkout-session.js'));
  console.log('\n=== create-checkout-session.js ===');

  capturedStripe = null;
  let r = await checkout.handler(ev({ customerName: 'Ana Lopez', customerEmail: 'ana@correo.com', customerWhatsapp: '+525512345678', productName: 'La Calma de Mama', productTone: 'f' }));
  check('E.164 -> status 200', r.statusCode === 200, 'code=' + r.statusCode);
  check('E.164 integro en metadata', capturedStripe && capturedStripe.metadata.customerWhatsapp === '+525512345678', JSON.stringify(capturedStripe && capturedStripe.metadata.customerWhatsapp));
  check('E.164 en payment_intent_data', capturedStripe && capturedStripe.payment_intent_data.metadata.customerWhatsapp === '+525512345678');
  check('Devuelve url', typeof JSON.parse(r.body).url === 'string');

  capturedStripe = null;
  r = await checkout.handler(ev({ customerName: 'Ana', customerEmail: 'a@b.com', customerWhatsapp: '+52 55 1234 5678', productName: 'La Calma de Mama' }));
  check('Con espacios -> 200 (Stripe lo acepta)', r.statusCode === 200);
  check('Con espacios -> guardado tal cual (backend NO normaliza)', capturedStripe && capturedStripe.metadata.customerWhatsapp === '+52 55 1234 5678', JSON.stringify(capturedStripe && capturedStripe.metadata.customerWhatsapp));

  r = await checkout.handler(ev({ customerName: 'Ana', customerEmail: 'a@b.com', customerWhatsapp: '', productName: 'La Calma de Mama' }));
  check('WhatsApp vacio -> 400', r.statusCode === 400, 'code=' + r.statusCode);

  r = await checkout.handler(ev({ customerName: 'Ana', customerEmail: 'a@b.com', customerWhatsapp: '+525512345678', productName: 'Fantasma' }));
  check('Producto invalido -> 400', r.statusCode === 400, 'code=' + r.statusCode);

  // productName tolerante a acentos y mayúsculas/minúsculas
  for (const pn of ['La Calma de Mama', 'La Calma de Mamá', 'LA CALMA DE MAMÁ']) {
    capturedStripe = null;
    r = await checkout.handler(ev({ customerName: 'Ana', customerEmail: 'a@b.com', customerWhatsapp: '+525512345678', productName: pn }));
    check(`Producto "${pn}" -> 200`, r.statusCode === 200, 'code=' + r.statusCode);
    check(`"${pn}" usa price de La Calma`, capturedStripe && capturedStripe.line_items[0].price === process.env.STRIPE_PRICE_ID_CALMA);
    check(`"${pn}" normaliza productName en metadata`, capturedStripe && capturedStripe.metadata.productName === 'La Calma de Mamá', JSON.stringify(capturedStripe && capturedStripe.metadata.productName));
    check(`"${pn}" genera cancel_url con slug`, capturedStripe && capturedStripe.cancel_url.includes('/la-calma-de-mama.html'), capturedStripe && capturedStripe.cancel_url);
  }

  const sendContact = await import('file://' + path.resolve('netlify/functions/send-contact.js').replace(/\\/g, '/'));
  console.log('\n=== send-contact.js ===');

  capturedEmailBody = null;
  r = await sendContact.handler(ev({ name: 'Ana Lopez', email: 'ana@correo.com', whatsapp: '+525512345678', product: 'La Calma de Mama' }));
  check('E.164 -> status 200', r.statusCode === 200, 'code=' + r.statusCode);
  check('E.164 presente en corpus del correo', capturedEmailBody && JSON.stringify(capturedEmailBody).includes('+525512345678'));

  capturedEmailBody = null;
  r = await sendContact.handler(ev({ name: 'Ana', email: 'a@b.com', whatsapp: '<script>alert(1)</script>', product: 'La Calma de Mama' }));
  const rawXss = capturedEmailBody && JSON.stringify(capturedEmailBody).includes('<script>alert(1)<');
  check('XSS NO se escapa (riesgo)', rawXss === false, rawXss ? 'SCRIPT CRUDO INSERTADO' : 'mitigado');

  r = await sendContact.handler(ev({ name: 'Ana', whatsapp: '+525512345678' }));
  check('Sin email -> 400', r.statusCode === 400, 'code=' + r.statusCode);

  console.log('\n==========================');
  console.log('RESULTADO: ' + pass + ' PASS / ' + fail + ' FAIL');
  console.log('==========================');
  process.exit(fail ? 1 : 0);
})();
