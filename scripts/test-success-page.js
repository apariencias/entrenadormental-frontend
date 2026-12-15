#!/usr/bin/env node

/**
 * Test de validación del Success Page (flujo SEGURO actual).
 *
 * Ya NO valida que success.html lea name/email/product de la URL
 * (eso era el agujero de seguridad). Ahora verifica que:
 *   - success.html consume SOLO session_id y llama a verify-session
 *   - NO reenvía datos personales desde el navegador
 *
 * La prueba de la lógica server-side (Stripe + idempotencia) vive en
 * scripts/test-security-fix.js — ejecútala también.
 */

const fs = require('fs');

const successContent = fs.readFileSync('success.html', 'utf-8');

const checks = [
    {
        name: 'Meta charset UTF-8',
        test: () => successContent.includes('<meta charset="UTF-8">')
    },
    {
        name: 'SUCCESS_CONFIG contiene "La Calma de Mamá"',
        test: () => successContent.includes('"La Calma de Mamá"')
    },
    {
        name: 'SUCCESS_CONFIG contiene "Sintoniza a tu Pareja Ideal"',
        test: () => successContent.includes('"Sintoniza a tu Pareja Ideal"')
    },
    {
        name: 'Lee session_id de la URL',
        test: () => successContent.includes('params.get("session_id")')
    },
    {
        name: 'Llama a verify-session (endpoint seguro)',
        test: () => successContent.includes('/.netlify/functions/verify-session')
    },
    {
        name: 'Valida formato de session_id (cs_)',
        test: () => successContent.includes('sessionId.startsWith("cs_")')
    },
    {
        name: 'Maneja respuesta paid del servidor',
        test: () => successContent.includes('data.paid')
    },
    {
        name: 'HTML element #title para título',
        test: () => successContent.includes('document.getElementById("title")')
    },
    {
        name: 'HTML element #text para contenido',
        test: () => successContent.includes('document.getElementById("text")')
    },
    // ---- SEGURIDAD: el navegador NO debe enviar datos personales ----
    {
        name: '[SEGURIDAD] NO envía name/email/product desde el navegador',
        test: () => !successContent.includes('JSON.stringify({ name, email, product')
    },
    {
        name: '[SEGURIDAD] NO lee params.get("email")',
        test: () => !successContent.includes('params.get("email")')
    },
    {
        name: '[SEGURIDAD] NO lee params.get("name")',
        test: () => !successContent.includes('params.get("name")')
    },
    {
        name: '[SEGURIDAD] NO llama al viejo send-welcome público',
        test: () => !successContent.includes('/.netlify/functions/send-welcome')
    }
];

console.log('🧪 Ejecutando pruebas de Success Page (flujo seguro)...\n');

let passed = 0;
let failed = 0;

checks.forEach((check) => {
    const result = check.test();
    console.log(`${result ? '✅' : '❌'} ${check.name}`);
    result ? passed++ : failed++;
});
console.log(`\n📊 Resultados: ${passed} pasadas, ${failed} fallidas\n`);

if (failed === 0) {
    console.log('✨ Success.html implementa el flujo seguro (session_id -> verify-session).');
    console.log('   Tip: ejecuta también  node scripts/test-security-fix.js');
    process.exit(0);
} else {
    console.log('⚠️  Hay pruebas que fallaron. Revisa success.html.');
    process.exit(1);
}

