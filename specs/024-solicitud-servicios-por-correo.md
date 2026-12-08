# Spec 024 — Solicitud de servicios por correo (sin pago)

- **Estado:** lista (JV respondió las decisiones el 2026-12-08)
- **Ejecuta:** Claude Code (Worker, D1, correo, secretos) · Codex o Antigravity (formulario de la landing, si JV lo prefiere)
- **Revisa:** Antigravity (`/revisar-diff`); si ejecutó Antigravity, revisa Codex
- **Diseño:** n/a. Se reutiliza el diálogo existente del marketplace (`#mp-dialog`, `.mp-panel`, `.mp-button`). Sin pantalla en `design/`: JV decidió el 2026-12-08 hacer primero la función y ajustar el diseño después.
- **Rama:** `claude/project-thread-qe7f3o` (rama asignada a esta sesión en lugar de `spec/024-…`)

## Contexto
- El pago (ONVO) queda congelado por temas legales en Costa Rica hasta tener los registros. En el código no hay nada de pago que quitar: el carrito de la spec 019 solo calcula totales y termina en el botón "Contactar al concierge" (`concierge-marketplace.html:82`), que lleva a `index.html#contact`. [Cierto]
- Hoy el carrito vive solo en memoria: se pierde al recargar la página. [Cierto]
- En el catálogo público hay 2 servicios publicados (`faciales-unas-y-extras-de-spa`, `canyoning`) de 41 cargados; el resto sigue en borrador. Sin publicar más servicios, la solicitud apenas tendrá uso. [Cierto, leído de `/v1/catalog` el 2026-12-08]
- Una página estática no puede enviar correo ni guardar secretos: hace falta un endpoint en Cloudflare. [Cierto]

## Objetivo
El huésped arma su carrito en `concierge-marketplace.html`, pulsa **"Solicitar estos servicios"**, llena un formulario corto y envía. Kuwago (JV y Nahomy, o quien se configure) recibe un correo con el resumen y un **PDF adjunto** con los servicios pedidos, para contactar a los proveedores y confirmar con el huésped. El huésped ve en pantalla un número de solicitud y recibe un correo de confirmación con el mismo número; ambos dicen que **no es una reserva ni un cobro**. La solicitud queda guardada en D1 aunque el correo falle.

## Flujo
1. Carrito con al menos un servicio disponible → botón "Solicitar estos servicios" (reemplaza "Contactar al concierge"; el enlace al contacto queda como texto secundario).
2. Diálogo con el formulario (dos variantes, ver "Formulario") + resumen del carrito + widget Turnstile.
3. `POST {REQUESTS_API}/v1/service-requests` con JSON: datos del huésped + líneas `{serviceId, revisionId, optionId, date, travelers}`.
4. El Worker valida, **recalcula precios con el catálogo publicado** (no confía en los importes del navegador), guarda en D1, genera el PDF y envía dos correos: el interno (con PDF) y la confirmación al huésped.
5. Respuesta `201 {requestId: "KW-20261208-7Q3F"}` → pantalla de confirmación con el número, el carrito se vacía.
6. Si D1 guardó pero un correo falló: igual `201` al huésped; la fila queda con el estado del correo en `failed` y un cron reintenta (D5).

## Formulario
Pregunta obligatoria: **"¿Te hospedas con nosotros?"** (Sí / No).
- **Comunes (obligatorios):** nombre completo, correo, WhatsApp con código de país, aceptación del aviso de privacidad. **Opcional:** notas.
- **Sí, me hospedo con Kuwago:** propiedad (lista de `/v1/properties`), llegada y salida (salida > llegada).
- **No:** sin propiedad. Pide **rango de fechas** en que quiere los servicios (desde / hasta) y **dirección** donde se prestan. La dirección es obligatoria solo si el carrito tiene un servicio que se presta en el lugar del cliente (p. ej. mobile spa); si no, es opcional.
- Cómo se sabe si un servicio "va a domicilio": cada opción publicada ya trae `venue` (`in_property` = se presta en el alojamiento; `off_property` = fuera, p. ej. tours). Si el huésped **no** se hospeda con Kuwago y alguna opción del carrito es `in_property`, la dirección es obligatoria. [Cierto, `packages/contracts/src/public.ts:67`]
- Por servicio se mantienen fecha preferida y viajeros; si hay fechas de estadía o rango, la fecha de cada servicio debe caer dentro.

## Backend
- **Worker nuevo** `kuwago-requests-development` (`src/requests.ts`, `wrangler.requests.development.json`), separado del Worker público de catálogo, que sigue siendo de solo lectura (`read_only_api`). Motivo: el público no debe ganar escritura ni secretos.
- Bindings: `DB` (D1 `c5cfbe44-…`, solo la tabla nueva), `PUBLICATION` (R2, lectura) + `CATALOG_BARRIER` para leer el mismo snapshot que `/v1/catalog`, `RATE_LIMITER` (Workers Rate Limiting), variables `ALLOWED_ORIGINS`, `REQUEST_RECIPIENTS`, `MAIL_FROM`, secretos `TURNSTILE_SECRET`, `RESEND_API_KEY` (según D1).
- La lectura verificada del snapshot que hoy está dentro de `public.ts` se extrae a una función compartida (`src/catalog/public-snapshot.ts`) y la usan los dos Workers. `public.ts` no cambia de comportamiento.
- **Validación:** origen en `ALLOWED_ORIGINS`; `Content-Type: application/json`; cuerpo ≤ 16 KB; 1–20 líneas; cada línea debe existir en el catálogo publicado con la misma `revisionId` y `optionId` (si no: `409 cart_changed`, la landing pide revisar el carrito); fechas `YYYY-MM-DD` no pasadas y ≤ 18 meses; viajeros 1–99; textos recortados y con largo máximo; correo con formato válido.
- **Anti-spam:** Turnstile verificado en servidor (obligatorio), campo trampa oculto, límite de 5 solicitudes por IP cada 10 min y tope diario global de correos (p. ej. 80, por debajo del límite del proveedor). Pasado el tope se guarda en D1 sin correo.
- **Correo interno:** a `REQUEST_RECIPIENTS` (lista fija del entorno), con PDF adjunto. `Reply-To` = correo del huésped, para responderle con un clic.
- **Confirmación al huésped** (pedida por JV): plantilla fija ES/EN según el idioma de la página, con número de solicitud, lista de servicios y fechas, "tiempo estimado de respuesta" y aviso de que no es reserva ni cobro. Sin PDF. `Reply-To` = buzón de Kuwago. Como el destino lo escribe un desconocido, se blinda contra uso como relé de spam: Turnstile obligatorio; el nombre se recorta a 80 caracteres y se le quitan enlaces; **las notas nunca se copian** en el correo al huésped; máximo 2 confirmaciones por dirección cada 24 h (las siguientes se guardan y llegan a Kuwago, sin correo al huésped).
- **PDF:** generado en el Worker con `pdf-lib` (MIT, JS puro, funciona en Workers). Una página A4/Carta: logo Kuwago, número y fecha de la solicitud, datos del huésped, propiedad y fechas de estadía, tabla de servicios (servicio, opción, fecha, viajeros, precio unitario, importe, "Desde"/"Por cotizar"), subtotal estimado "+ impuestos", nota "Precios estimados; no es una reserva". Fuente Helvetica estándar (cubre tildes y ñ); caracteres fuera de WinAnsi se reemplazan.
- **Cuerpo del correo:** HTML simple con el mismo resumen (sirve si el PDF no abre en el móvil) + texto plano.

## Datos (D1)
- **Migración nueva `0010_service_requests.sql`** con tabla `service_requests`: `id`, `public_code`, `created_at`, `locale`, `guest_name`, `guest_email`, `guest_phone`, `property_slug`, `stay_from`, `stay_to`, `notes`, `staying_with_us` (0/1), `service_from`, `service_to`, `service_address`, `lines_json` (líneas + precios recalculados), `totals_json`, `email_status` y `guest_email_status` (`pending|sent|failed|skipped`), `email_attempts`, `email_error`, `ip_hash` (SHA-256 con sal, nunca la IP en claro).
- Aplicar en remoto **solo** con respaldo vigente y permiso explícito de JV por operación (AGENTS.md regla 10), ruta simple usada en 0007–0009: `wrangler d1 export` + marcador Time Travel + `migrations apply`.
- Retención: borrar filas de más de 12 meses en el cron (D8).
- Ver solicitudes en el admin queda **fuera** de esta spec (spec posterior).

## Landing
- `concierge-marketplace.html`: botón "Solicitar estos servicios", diálogo `#mp-request` con el formulario, pantalla de confirmación; textos del aviso de vista previa y `mp.cartNote` cambian de "no se envía a Kuwago" a "se envía como solicitud; no es reserva ni pago".
- `assets/js/marketplace.js`: abrir/validar/enviar el formulario, estados (enviando, error de red, `409 cart_changed`, `429`), vaciar el carrito al confirmar. El select de propiedad se llena con `/v1/properties`.
- `assets/js/marketplace-data.js`: textos ES/EN.
- `assets/js/config.js`: `KUWAGO_REQUESTS_API.baseUrl` y `turnstileSiteKey` (la site key es pública).
- `assets/css/marketplace.css`: estilos del formulario y la confirmación.
- Turnstile se carga solo al abrir el formulario (no en cada visita).
- Recomendado (pequeño): guardar el carrito en `sessionStorage` para que no se pierda al recargar.

## Archivos que toca
- (Nuevo) `infra/cloudflare/dev/src/requests.ts` — endpoint de solicitudes.
- (Nuevo) `infra/cloudflare/dev/src/requests/pdf.ts`, `email.ts`, `validate.ts` — PDF, envío, validación.
- (Nuevo) `infra/cloudflare/dev/src/catalog/public-snapshot.ts` — lectura verificada del snapshot, extraída de `public.ts`.
- `infra/cloudflare/dev/src/public.ts` — usa la función extraída, sin cambio de comportamiento.
- (Nuevo) `infra/cloudflare/dev/wrangler.requests.development.json` — sin secretos (los secretos van con `wrangler secret put`).
- `infra/cloudflare/dev/package.json` + lockfile — `pdf-lib`; scripts `dev:requests`, `validate:requests`.
- (Nuevo) `infra/cloudflare/dev/test/requests.test.mjs` — pruebas.
- (Nuevo) `packages/database/migrations/0010_service_requests.sql` + `migrations.sha256.json`.
- `packages/contracts/src/public.ts` — esquema `ServiceRequestInput` / respuesta (y su copia generada en `assets/js/contracts/`).
- `concierge-marketplace.html`, `assets/js/marketplace.js`, `assets/js/marketplace-data.js`, `assets/js/config.js`, `assets/css/marketplace.css`, `scripts/test-catalog.mjs`.
- `docs/DEV-SOLICITUDES.md` — informe (alcance, evidencia, GO/NO-GO, pruebas, límites).

## Restricciones
- No tocar admin, `wrangler.development.json`, migraciones 0001–0009 ni sus hashes.
- No hay cobro ni enlace de pago en ningún punto.
- Dependencias nuevas: solo `pdf-lib` en `infra/cloudflare/dev`. Ninguna en la landing.
- Secretos solo con `wrangler secret put`; nunca en el repo (el repo es **público**).
- ES/EN, claro/oscuro, 390 px sin scroll horizontal, accesible con teclado y lector de pantalla.
- **Sin deploy, sin migración remota y sin subir a Hostinger sin permiso explícito de JV, cada uno por separado.** Nunca `deploy-static-site-archive`.
- Orden de despliegue cuando JV lo autorice: respaldo D1 → 0010 → Worker de solicitudes → prueba con correo real → landing (archivos sueltos por el conector, con respaldo previo).

## Criterio de verificación
- [ ] Backend: `typecheck`, `lint`, `build` y `test` de `infra/cloudflare/dev` pasan (salvo los 59 fallos ya conocidos por `policy.mjs`, que se reportan aparte).
- [ ] Pruebas: solicitud válida (variante Sí y variante No) → 201, fila en D1, correo interno con PDF y confirmación al huésped; variante Sí sin propiedad o con salida ≤ llegada → 422; variante No con propiedad → se ignora; 3ª confirmación a la misma dirección en 24 h → no se envía; precio manipulado en el navegador → se ignora y se usa el del catálogo; `revisionId` vieja → 409; sin Turnstile o token inválido → 403; trampa llena → 201 falso sin correo; 6ª solicitud desde la misma IP → 429; correo caído → 201 y `email_status='failed'`; cron reintenta.
- [ ] PDF abre en Chrome, Acrobat y el visor de Gmail móvil; tildes y ñ correctas.
- [ ] Landing: `npm run build`, `check`, `test:catalog`, `test:assets`, `lint:catalog` pasan.
- [ ] Manual en local: enviar una solicitud de 2 servicios llega a los destinatarios; ES/EN, claro/oscuro, 390 px.
- [ ] `verify:isolation` del admin sigue pasando.

## Decisiones de JV (2026-12-08)
- **D1 · Proveedor:** Resend. JV ya tiene la cuenta. Falta verificar el dominio de envío (registros DNS en Hostinger) y crear la API key.
- **D2 · Remitente:** `solicitudes@send.grupokuwago.com`, nombre "Kuwago Concierge" (propuesto, se ajusta al dominio que JV verifique en Resend).
- **D3 · Formulario:** dos variantes según "¿Te hospedas con nosotros?" (ver "Formulario").
- **D4 · Destinatarios:** variable `REQUEST_RECIPIENTS` con los dos Gmail (JV y `nahomysoraca@gmail.com`). Configurarlos desde el admin queda para una spec posterior.
- **D5 · Reintentos:** cron cada 5 min, hasta 5 intentos por correo (propuesto; JV no objetó).
- **D6 · Copia al huésped:** sí, correo de confirmación sin PDF, con los límites de "Confirmación al huésped".
- **D7 · Textos:** sin garantía de 24 h. Se usa "Tiempo estimado de respuesta: 24 a 48 horas hábiles" (texto editable en `marketplace-data.js` y en la plantilla). "Precios estimados en USD, sujetos a disponibilidad del proveedor. Impuestos por confirmar. Kuwago te contactará para confirmar antes de cualquier pago."
- **D8 · Privacidad:** casilla obligatoria + aviso breve (qué se guarda, para qué, 12 meses, cómo pedir borrado). El texto final lo valida el cliente.
- **D9 · Diseño:** primero la función con los componentes actuales; los cambios visuales después.
- **D10 · Servicios publicados:** siguen 2 publicados; publicar al menos la fase 1 antes del deploy es tarea de JV/Nahomy.

## Decisiones
<!-- El agente anota aquí lo que interpretó o eligió, con una línea de motivo. -->
- Worker separado del catálogo público para que este siga siendo de solo lectura y sin secretos.
- Precios recalculados en servidor: el PDF no puede depender de lo que mande el navegador.
- Guardar en D1 antes de enviar el correo: el correo es la notificación, D1 es el registro.

## Resultado de la revisión
<!-- La herramienta revisora pega aquí su veredicto. -->
