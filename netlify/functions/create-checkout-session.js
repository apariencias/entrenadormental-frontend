// netlify/functions/create-checkout-session.js
// VERSIÓN MULTI-PRODUCTO: Soporte para "La Calma de Mamá" y "Sintoniza a tu Pareja Ideal"

const stripe = require("stripe")(process.env.STRIPE_SECRET_KEY);

// =============================================================================
// 🔧 ZONA DE CONFIGURACIÓN — Los Price IDs se leen desde variables de entorno
// =============================================================================
const PRICE_ID_CALMA = process.env.STRIPE_PRICE_ID_CALMA;
const PRICE_ID_PAREJA = process.env.STRIPE_PRICE_ID_PAREJA;

// Mapeo de ProductName → Price ID
const PRODUCT_PRICE_MAP = {
    "La Calma de Mamá": PRICE_ID_CALMA,
    "Sintoniza a tu Pareja Ideal": PRICE_ID_PAREJA,
    // Puedes agregar más productos aquí en el futuro
};

// Mapeo de ProductName → Slug para URL de cancelación
const PRODUCT_SLUG_MAP = {
    "La Calma de Mamá": "la-calma-de-mama",
    "Sintoniza a tu Pareja Ideal": "pareja-ideal",
};

// Normaliza un nombre de producto para compararlo de forma tolerante:
// ignora acentos y mayúsculas/minúsculas y colapsa espacios.
// "La Calma de Mama" === "la calma de mamá" === "LA CALMA DE MAMÁ"
function normalizeProductName(value) {
    return String(value || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim();
}

// Índices de búsqueda con claves normalizadas (se calculan una sola vez)
const PRICE_BY_NORMALIZED = Object.fromEntries(
    Object.entries(PRODUCT_PRICE_MAP).map(([key, priceId]) => [normalizeProductName(key), priceId])
);
const SLUG_BY_NORMALIZED = Object.fromEntries(
    Object.entries(PRODUCT_SLUG_MAP).map(([key, slug]) => [normalizeProductName(key), slug])
);
// =============================================================================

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

    // Validación: los Price IDs deben venir de variables de entorno
    const missingEnv = [];
    if (!PRICE_ID_CALMA) missingEnv.push("STRIPE_PRICE_ID_CALMA");
    if (!PRICE_ID_PAREJA) missingEnv.push("STRIPE_PRICE_ID_PAREJA");
    if (missingEnv.length > 0) {
        console.error(`Configuración de Stripe incompleta. Faltan: ${missingEnv.join(", ")}`);
        return jsonResponse(500, {
            error: "Configuración de Stripe incompleta",
            missing: missingEnv,
        });
    }

    let body;
    try {
        body = event.body ? JSON.parse(event.body) : {};
    } catch {
        return jsonResponse(400, { error: "Cuerpo JSON inválido" });
    }

    const customerName = typeof body.customerName === "string" ? body.customerName.trim() : "";
    const customerEmail = typeof body.customerEmail === "string" ? body.customerEmail.trim() : "";
    const customerWhatsapp = typeof body.customerWhatsapp === "string" ? body.customerWhatsapp.trim() : "";

    if (!customerName || !customerEmail || !customerWhatsapp) {
        return jsonResponse(400, {
            error: "Faltan datos obligatorios: nombre, correo y WhatsApp son requeridos.",
        });
    }

    const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail);
    if (!emailOk) {
        return jsonResponse(400, { error: "El correo electrónico no es válido." });
    }

    // =========================================================================
    // SELECCIÓN DINÁMICA DEL PRICE ID SEGÚN EL PRODUCTO
    // =========================================================================
        const productName = typeof body.productName === "string" ? body.productName.trim() : "La Calma de Mamá";
    const normalizedProduct = normalizeProductName(productName);

    const priceId = PRICE_BY_NORMALIZED[normalizedProduct];
    if (!priceId) {
        console.error(`Producto no configurado: ${productName}`);
        return jsonResponse(400, { error: `El producto "${productName}" no está disponible para pago.` });
    }

    // Nombre canónico del producto (para metadata y slug), tal como está configurado
    const canonicalProductName =
        Object.keys(PRODUCT_PRICE_MAP).find(
            (key) => normalizeProductName(key) === normalizedProduct
        ) || productName;

    // =========================================================================
    // CONFIGURACIÓN DE URLS
    // =========================================================================
    const envBaseUrl = process.env.URL || process.env.DEPLOY_PRIME_URL || process.env.DEPLOY_URL;
    const isLocalDev = process.env.NETLIFY_DEV === "true";

    if (!envBaseUrl && !isLocalDev) {
        console.error("Falta URL (o DEPLOY_PRIME_URL / DEPLOY_URL) en el entorno");
        return jsonResponse(500, { error: "Configuración del servidor incompleta." });
    }

    const baseUrl = (envBaseUrl || "http://localhost:3000").replace(/\/$/, "");

    // SUCCESS_URL base (desde variables de entorno)
    let successUrl = process.env.SUCCESS_URL || "success.html";
    if (!successUrl.startsWith('http')) {
        successUrl = `${baseUrl}/${successUrl.replace(/^\//, '')}`;
    }

        // SEGURIDAD: NO se coloca PII (email/name/product/audio) en la URL de éxito.
    // Stripe añade {CHECKOUT_SESSION_ID}; success.html verifica el pago server-side
    // y entrega la bienvenida. Nada sensible viaja en la URL.

        // CANCEL_URL: usamos el slug mapeado (búsqueda tolerante a acentos/mayúsculas)
    // o generamos uno limpio como fallback
    const productSlug = SLUG_BY_NORMALIZED[normalizedProduct] || canonicalProductName
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/ /g, "-")
        .replace(/[^a-z0-9-]/g, "");

    const cancelUrl = `${baseUrl}/${productSlug}.html?estado=cancelado`;

    // =========================================================================
    // CREACIÓN DE SESIÓN DE STRIPE
    // =========================================================================
    try {
        const metadata = {
            customerName: String(customerName),
                        customerEmail: String(customerEmail),
            customerWhatsapp: String(customerWhatsapp),
            productName: String(canonicalProductName),
        };

        const session = await stripe.checkout.sessions.create({
            customer_email: customerEmail,
            payment_method_types: ["card"],
            line_items: [{ price: priceId, quantity: 1 }],
            mode: "payment",
            success_url: `${successUrl}?session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: cancelUrl,
            metadata,
            payment_intent_data: {
                metadata,
            },
        });

        return jsonResponse(200, { url: session.url });
    } catch (err) {
        console.error("Error al crear la sesión de Stripe:", err);
        return jsonResponse(500, {
            error: "No se pudo iniciar el pago. Intenta de nuevo más tarde.",
        });
    }
};