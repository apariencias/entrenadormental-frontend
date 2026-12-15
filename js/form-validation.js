/**
 * form-validation.js — Validación de formulario (Opción C, sin dependencias)
 * ---------------------------------------------------------------------------
 * Fuente única de verdad para la validación del formulario de inscripción.
 * NO depende de intl-tel-input ni de ningún CDN. Sin shims, sin parches.
 *
 * Campos:
 *   #name      → solo letras y espacios (3–50)
 *   #email     → formato de correo
 *   #whatsapp  → teléfono con código de país (+52 por defecto), se normaliza
 *                a E.164 (+521XXXXXXXXXX) antes de enviar a Stripe/CRM.
 *
 * Expone:
 *   window.getNormalizedWhatsapp() → número E.164 listo para enviar
 */
(function () {
  'use strict';

  // =========================================================================
  // CONFIGURACIÓN
  // =========================================================================
  var CONFIG = {
    nameMinLength: 3,
    nameMaxLength: 50,
    nameRegex: /^[a-zA-ZáéíóúÁÉÍÓÚüÜñÑ\s]*$/,
    dialMin: 10,
    dialMax: 15,
    defaultPrefix: '+52 ',
    errorColor: '#e53e3e'
  };

  // =========================================================================
  // INICIALIZACIÓN
  // =========================================================================
  function initializeFormValidation() {
    // Soporta varios formularios: inscripción (con email) y aplicación (sin email).
    // El criterio es que existan #name y #whatsapp dentro del form.
    var forms = [
      document.getElementById('inscription-form'),
      document.getElementById('mentoria-application-form')
    ].filter(Boolean);

    if (!forms.length) return;

    forms.forEach(setupForm);
  }

  function setupForm(form) {
    var nameInput     = form.querySelector('#name');
    var emailInput    = form.querySelector('#email'); // opcional (mentoría no lo tiene)
    var whatsappInput = form.querySelector('#whatsapp');

    if (!nameInput || !whatsappInput) return;

    // Prefijo por defecto +52 si el campo está vacío
    if (!whatsappInput.value.trim()) {
      whatsappInput.value = CONFIG.defaultPrefix;
    }

    // ---- Nombre ----
    nameInput.addEventListener('input', function () {
      sanitizeName(nameInput);
      validateName(nameInput, true); // modo "suave": no molesta mientras escribe
    });
    nameInput.addEventListener('blur', function () {
      validateName(nameInput, false);
    });

    // ---- Email (si existe) ----
    if (emailInput) {
      emailInput.addEventListener('blur', function () {
        validateEmail(emailInput);
      });
    }

    // ---- WhatsApp ----
    whatsappInput.addEventListener('input', function () {
      sanitizePhone(whatsappInput);
      validatePhone(whatsappInput, true);
    });
    whatsappInput.addEventListener('blur', function () {
      validatePhone(whatsappInput, false);
    });

    // ---- Submit (validación final, corre ANTES del handler de pago) ----
    form.addEventListener('submit', function (e) {
      var ok =
        validateName(nameInput, false) &&
        validatePhone(whatsappInput, false) &&
        (emailInput ? validateEmail(emailInput) : true);

      if (!ok) {
        e.preventDefault();
        e.stopImmediatePropagation(); // evita que otro listener envíe con data sucia
        var firstBad = form.querySelector('[aria-invalid="true"]');
        if (firstBad) {
          firstBad.scrollIntoView({ behavior: 'smooth', block: 'center' });
          firstBad.focus();
        }
        return false;
      }

      // Normalizar a E.164 justo antes de que el handler de pago lea el valor
      whatsappInput.value = toE164(whatsappInput.value);
      return true;
    }, true); // capture: true para correr antes del listener de pago
  }

  // =========================================================================
  // NOMBRE
  // =========================================================================
  function sanitizeName(input) {
    var v = input.value
      .replace(/[^a-zA-ZáéíóúÁÉÍÓÚüÜñÑ\s]/g, '') // solo letras/espacios (sin números)
      .replace(/\s+/g, ' ');                     // colapsa espacios múltiples
    if (v.length > CONFIG.nameMaxLength) v = v.substring(0, CONFIG.nameMaxLength);
    input.value = v;
  }

  function validateName(input, soft) {
    var v = input.value.trim();
    if (!v) return fail(input, 'El nombre es requerido', soft);
    if (v.length < CONFIG.nameMinLength) {
      return fail(input, 'Mínimo ' + CONFIG.nameMinLength + ' caracteres', soft);
    }
    if (v.length > CONFIG.nameMaxLength) {
      return fail(input, 'Máximo ' + CONFIG.nameMaxLength + ' caracteres', soft);
    }
    if (!CONFIG.nameRegex.test(v)) {
      return fail(input, 'Solo se permiten letras y espacios', soft);
    }
    clearError(input);
    return true;
  }

  // =========================================================================
  // EMAIL
  // =========================================================================
  function validateEmail(input) {
    var re = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/; // requiere algo@algo.dominio(2+)
    var v = input.value.trim();
    if (!v) return fail(input, 'El correo es requerido', false);
    if (!re.test(v)) return fail(input, 'Ingresa un correo válido', false);
    clearError(input);
    return true;
  }

  // =========================================================================
  // WHATSAPP
  // =========================================================================
  // Permite: dígitos, espacios, guiones, paréntesis y un + inicial.
  function sanitizePhone(input) {
    var v = input.value.replace(/[^\d+\s\-()]/g, '');
    v = v.replace(/(?!^)\+/g, ''); // solo un + y únicamente al inicio
    input.value = v;
  }

  function digitCount(v) {
    return v.replace(/\D/g, '').length;
  }

  function validatePhone(input, soft) {
    var v = input.value.trim();
    if (!v || v === '+2' || v === '+52') {
      return fail(input, 'El teléfono es requerido', soft);
    }
    if (v.charAt(0) !== '+') {
      return fail(input, 'Incluye el código de país (ej. +52)', soft);
    }
    var d = digitCount(v);
    if (d < CONFIG.dialMin) {
      return fail(input, 'Número demasiado corto (' + d + '/' + CONFIG.dialMin + ' dígitos)', soft);
    }
    if (d > CONFIG.dialMax) {
      return fail(input, 'Número demasiado largo (máx ' + CONFIG.dialMax + ' dígitos)', soft);
    }
    clearError(input);
    return true;
  }

  // Convierte "+52 55 1234 5678" → "+525512345678" (solo + y dígitos)
  function toE164(v) {
    return '+' + v.replace(/\D/g, '');
  }

  // =========================================================================
  // ESTADO VISUAL / ACCESIBILIDAD
  // =========================================================================
  function getErrorEl(input) {
    var id = (input.id || 'field') + '-error';
    var el = document.getElementById(id);
    if (!el) {
      el = document.createElement('div');
      el.id = id;
      el.className = 'form-error';
      el.setAttribute('role', 'alert');
      el.style.cssText =
        'display:none;font-size:0.75rem;color:' + CONFIG.errorColor +
        ';margin-top:4px;font-weight:500;letter-spacing:0.02em;';
      var anchor = input.closest('.form-group') || input.parentElement;
      anchor.appendChild(el);
    }
    return el;
  }

  // soft=true → solo marca aria; no pinta ni muestra mensaje mientras escribe
  function fail(input, message, soft) {
    var el = getErrorEl(input);
    if (soft) {
      input.setAttribute('aria-invalid', 'true');
      return false;
    }
    el.textContent = message;
    el.style.display = 'block';
    input.style.borderColor = CONFIG.errorColor;
    input.style.backgroundColor = 'rgba(229, 62, 62, 0.04)';
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', el.id);
    return false;
  }

  function clearError(input) {
    var id = (input.id || 'field') + '-error';
    var el = document.getElementById(id);
    if (el) {
      el.style.display = 'none';
      el.textContent = '';
    }
    input.style.borderColor = '';
    input.style.backgroundColor = '';
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
  }

  // =========================================================================
  // API PÚBLICA
  // =========================================================================
  window.getNormalizedWhatsapp = function () {
    var input = document.getElementById('whatsapp');
    return input ? toE164(input.value) : '';
  };

  // =========================================================================
  // ARRANQUE
  // =========================================================================
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeFormValidation);
  } else {
    initializeFormValidation();
  }

})();
