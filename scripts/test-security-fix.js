// scripts/test-security-fix.js
// Prueba funcional del fix de seguridad usando mocks de Stripe y Resend.
// Verifica:
//  1. verify-session sin session_id => 400 (no envía nada)
//  2. session_id no pagada => paid:false, NO envía
//  3. session_id pagada => envía 1 vez (delivered:true)
//  4. segunda llamada misma sesión => dedupe, NO reenvía
//  5. webhook con firma inválida => 400
//  6. send-welcome (shim) sin session_id => 400

const Module = require("module");
const path = require("path");

// --- Mocks ---
let sentEmails = [];
const stripeSessions = {};

// Mock del SDK stripe
const stripeMock = {
  checkout: { sessions: { retrieve: async (id) => {
    if (!stripeSessions[id]) {
      const e = new Error("No such session"); e.code = "resource_missing"; throw e;
    }
    return stripeSessions[id];
  } } },
  webhooks: { constructEvent: (raw, sig, secret) => {
    if (sig !== "good_sig") { throw new Error("bad signature"); }
    return JSON.parse(raw);
  } },
};

// Mock de Resend
class ResendMock {
  constructor() { this.emails = { send: async (m) => { sentEmails.push(m); return { error: null }; } }; }
}

// Interceptar requires
const origRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === "stripe") return () => stripeMock;
  if (id === "resend") return { Resend: ResendMock };
  if (id === "@netlify/blobs") return { getStore: () => ({ // almacén en memoria
    get: async (k) => blob[k], set: async (k, v) => { blob[k] = v; }
  }) };
  return origRequire.apply(this, arguments);
};
const blob = {};

process.env.STRIPE_SECRET_KEY = "sk_test";
process.env.STRIPE_WEBHOOK_SECRET = "whsec";
process.env.RESEND_API_KEY = "re_test";

const verify = require("../netlify/functions/verify-session.js");
const webhook = require("../netlify/functions/stripe-webhook.js");
const shim = require("../netlify/functions/send-welcome.js");

const ev = (obj) => ({ httpMethod: "POST", body: JSON.stringify(obj), headers: {} });

let pass = 0, fail = 0;
function check(label, cond, extra) {
  console.log((cond ? "  PASS  " : "  FAIL  ") + label + (extra ? "  ->  " + extra : ""));
  cond ? pass++ : fail++;
}

(async () => {
  // 1. Sin session_id
  sentEmails = [];
  let r = await verify.handler(ev({}));
  check("Sin session_id => 400", r.statusCode === 400);
  check("Sin session_id => no envía", sentEmails.length === 0);

  // 2. Sesión NO pagada
  stripeSessions["cs_unpaid"] = {
    id: "cs_unpaid", payment_status: "unpaid", status: "open",
    customer_details: { email: "x@y.com", name: "X" }, metadata: {},
  };
  sentEmails = [];
  r = await verify.handler(ev({ session_id: "cs_unpaid" }));
  const body2 = JSON.parse(r.body);
  check("No pagada => paid:false", body2.paid === false);
  check("No pagada => no envía", sentEmails.length === 0);

  // 3. Sesión pagada => envía 1
  stripeSessions["cs_paid"] = {
    id: "cs_paid", payment_status: "paid", status: "complete",
    customer_details: { email: "cliente@correo.com", name: "Ana" },
    metadata: { productName: "La Calma de Mamá", customerName: "Ana" },
  };
  sentEmails = [];
  r = await verify.handler(ev({ session_id: "cs_paid" }));
  const body3 = JSON.parse(r.body);
  check("Pagada => paid:true delivered:true", body3.paid === true && body3.delivered === true);
  check("Pagada => 1 correo enviado", sentEmails.length === 1, "n=" + sentEmails.length);
  check("Pagada => destinatario correcto", sentEmails[0] && sentEmails[0].to === "cliente@correo.com");
  check("Pagada => contiene Zoom", sentEmails[0] && sentEmails[0].html.includes("zoom.us"));

  // 4. Dedupe: segunda llamada misma sesión
  sentEmails = [];
  r = await verify.handler(ev({ session_id: "cs_paid" }));
  const body4 = JSON.parse(r.body);
  check("Dedupe => delivered:false already_sent", body4.delivered === false && body4.reason === "already_sent");
  check("Dedupe => NO reenvía", sentEmails.length === 0);

  // 5. Webhook firma inválida
  let wr = await webhook.handler({ httpMethod: "POST", body: "{}", headers: { "stripe-signature": "bad" } });
  check("Webhook firma inválida => 400", wr.statusCode === 400);

  // 6. Webhook firma válida + sesión nueva pagada => envía
  const whEvent = {
    type: "checkout.session.completed",
    data: { object: {
      id: "cs_web", payment_status: "paid", status: "complete",
      customer_details: { email: "web@correo.com", name: "Luz" },
      metadata: { productName: "Sintoniza a tu Pareja Ideal", customerName: "Luz" },
    } },
  };
  sentEmails = [];
  wr = await webhook.handler({ httpMethod: "POST", body: JSON.stringify(whEvent), headers: { "stripe-signature": "good_sig" } });
  check("Webhook válido => 200", wr.statusCode === 200);
  check("Webhook válido => 1 correo", sentEmails.length === 1, "n=" + sentEmails.length);
  check("Webhook => contiene Zoom pareja", sentEmails[0] && sentEmails[0].html.includes("89673473958"));

  // 7. Webhook de la MISMA sesión ya entregada por verify => dedupe
  sentEmails = [];
  wr = await webhook.handler({ httpMethod: "POST", body: JSON.stringify({
    type: "checkout.session.completed",
    data: { object: stripeSessions["cs_paid"] },
  }), headers: { "stripe-signature": "good_sig" } });
  check("Webhook sesión ya entregada => NO reenvía", sentEmails.length === 0);

  // 8. Shim send-welcome sin session_id
  sentEmails = [];
  r = await shim.handler(ev({ name: "Hack", email: "hack@x.com", product: "La Calma de Mamá" }));
  check("Shim sin session_id => 400", r.statusCode === 400);
  check("Shim sin session_id => no envía (anti-forgery)", sentEmails.length === 0);

  // 9. Shim con session_id pagada => delega y envía
  sentEmails = [];
  r = await shim.handler(ev({ session_id: "cs_paid" }));
  check("Shim con session pagada ya entregada => dedupe", sentEmails.length === 0);

  console.log(`\n${fail === 0 ? "✅" : "❌"} ${pass} pasadas, ${fail} fallidas`);
  process.exit(fail === 0 ? 0 : 1);
})();
