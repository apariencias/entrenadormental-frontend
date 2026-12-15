// netlify/functions/stripe-webhook.js
// FUENTE PRIMARIA de entrega.
// Verifica la firma de Stripe y, en 'checkout.session.completed' pagado,
// envía la bienvenida REAL (Zoom + audios) usando el módulo interno.
// Idempotente: si verify-session ya entregó, no reenvía (Netlify Blobs).
const stripe = require("stripe")(process.env.STRIPE_SECRET_KEY);
const { sendWelcome } = require("./_welcome-mailer");

exports.handler = async (event) => {
    const headers = { "Content-Type": "application/json; charset=utf-8" };
  const sig = event.headers["stripe-signature"];

  // Stripe requiere el body CRUDO para validar la firma.
  let rawBody = event.body;
  if (event.isBase64Encoded) {
    rawBody = Buffer.from(event.body || "", "base64").toString("utf8");
  }
  if (!rawBody) {
    return { statusCode: 400, headers, body: "Sin body" };
  }

    let webhookEvent;
    try {
    webhookEvent = stripe.webhooks.constructEvent(
      rawBody,
      sig,
      process.env.STRIPE_WEBHOOK_SECRET
    );
    } catch (err) {
    console.log("Webhook signature verification failed:", err.message);
    return { statusCode: 400, headers, body: "Firma inválida" };
    }

  if (webhookEvent.type === "checkout.session.completed") {
        const session = webhookEvent.data.object;
        const md = session.metadata || {};

    const paid =
      session.payment_status === "paid" || session.status === "complete";

    if (!paid) {
      console.log(`Sesión ${session.id} completada sin pago confirmado. Se ignora.`);
      return { statusCode: 200, headers, body: JSON.stringify({ ignored: true }) };
    }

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
      console.error(`[webhook] Sesión pagada sin email: ${session.id}`);
      return { statusCode: 200, headers, body: JSON.stringify({ delivered: false, reason: "missing_email" }) };
    }
        try {
      const result = await sendWelcome({
        name,
        email,
        product,
        sessionId: session.id,
      });
      console.log(`[webhook] ${session.id} -> entregado=${result.sent} (${result.reason || "ok"})`);
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ delivered: result.sent === true, reason: result.reason || null }),
};
    } catch (err) {
      console.error("[webhook] Error enviando bienvenida:", err);
      // Devolvemos 500 para que Stripe reintente el webhook más tarde.
      return { statusCode: 500, headers, body: "Failed to send welcome" };
    }
  }

  // Otros eventos: ACK para que Stripe no reintente.
  return { statusCode: 200, headers };
};
