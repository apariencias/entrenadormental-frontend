// netlify/functions/send-welcome.js
// ⚠️ COMPAT SHIM — Ya NO envía bienvenidas a ciegas.
// Antes este endpoint era público y forjable (cualquiera con name+email+product
// recibía Zoom/audios sin pagar). Ahora delega en verify-session y EXIGE un
// session_id válido pagado. Toda la lógica vive en ./verify-session.js.
//
// Se mantiene este archivo para no romper URLs antiguas, pero solo reenvía
// a la verificación segura.

const verifySession = require("./verify-session");
exports.handler = async (event) => {
  const headers = { "Content-Type": "application/json; charset=utf-8" };
  
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, headers, body: "Method Not Allowed" };
  }

  let body;
  try {
    body = event.body ? JSON.parse(event.body) : {};
  } catch {
    return { statusCode: 400, headers, body: JSON.stringify({ error: "Cuerpo JSON inválido" }) };
  }

  // Acepta session_id (nuevo) o sessionId (compat). Sin él, NO se envía nada.
  const session_id = body.session_id || body.sessionId || "";
  if (!session_id) {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({
        error: "session_id requerido. La bienvenida solo se envía tras verificar el pago.",
      }),
    };
  }

  // Delega en verify-session (valida pago real contra Stripe + idempotencia).
  return verifySession.handler({
    ...event,
    body: JSON.stringify({ session_id }),
  });
};
