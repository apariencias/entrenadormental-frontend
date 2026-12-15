// netlify/functions/verify-session.js
// ENDPOINT PÚBLICO y SEGURO.
// El navegador (success.html) lo llama con { session_id }.
// Valida el pago REAL contra la API de Stripe y, solo si está pagado,
// dispara la bienvenida (idempotente por sessionId).
//
// REGLA DE ORO: el cliente NO aporta nombre/email/producto. Todo se lee
// de la sesión de Stripe. Así no se puede falsificar un envío.

const stripe = require("stripe")(process.env.STRIPE_SECRET_KEY);
const { sendWelcome } = require("./_welcome-mailer");

function jsonResponse(statusCode, payload) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(payload),
  };
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Método no permitido" });
  }

  let body;
  try {
    body = event.body ? JSON.parse(event.body) : {};
  } catch {
    return jsonResponse(400, { error: "Cuerpo JSON inválido" });
  }

  const sessionId = typeof body.session_id === "string" ? body.session_id.trim() : "";
  if (!sessionId || !sessionId.startsWith("cs_")) {
    return jsonResponse(400, { error: "session_id requerido o inválido" });
  }

  try {
    // Fuente de verdad: Stripe
    const session = await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ["customer_details"],
    });

    if (!session) {
      return jsonResponse(404, { paid: false, error: "Sesión no encontrada" });
    }

    const paid =
      session.payment_status === "paid" ||
      session.status === "complete";

    if (!paid) {
      return jsonResponse(200, { paid: false, delivered: false });
    }

    // Datos SOLO desde Stripe (no del navegador)
    const md = session.metadata || {};
    const email =
      (session.customer_details && session.customer_details.email) ||
      md.customerEmail ||
      session.customer_email ||
      "";
    const name =
      md.customerName ||
      (session.customer_details && session.customer_details.name) ||
      "Hola";
    const product = md.productName || "La Calma de Mamá";

    if (!email) {
      console.error("[verify-session] Sesión pagada sin email:", sessionId);
      return jsonResponse(200, { paid: true, delivered: false, reason: "missing_email" });
    }

    const result = await sendWelcome({ name, email, product, sessionId });

    return jsonResponse(200, {
      paid: true,
      delivered: result.sent === true,
      reason: result.reason || null,
      product,
    });
  } catch (err) {
    // Si la sesión no existe, Stripe lanza error con code 'resource_missing'
    if (err && err.code === "resource_missing") {
      return jsonResponse(404, { paid: false, error: "Sesión no encontrada" });
    }
    console.error("[verify-session] Error:", err.message);
    return jsonResponse(500, { error: "No se pudo verificar la sesión." });
  }
};
