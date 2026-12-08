# DEV-SOLICITUDES — Solicitud de servicios por correo (spec 024)

## Alcance
- El carrito del marketplace ya no termina solo en "Contactar al concierge": el botón **"Solicitar estos servicios"** abre un formulario y envía la solicitud a un Worker nuevo, `kuwago-requests-development`.
- El Worker valida, recalcula los precios con el catálogo publicado, guarda la solicitud en D1 (`service_requests`, migración 0010), envía a Kuwago un correo con PDF adjunto y al cliente una confirmación sin PDF, ambos por Resend.
- No hay pago ni reserva en ningún punto.
- Mientras `KUWAGO_REQUESTS_API` siga vacío en `assets/js/config.js`, la landing se comporta igual que hoy: el botón nuevo no aparece y queda "Contactar al concierge".

## Piezas
| Pieza | Archivo |
|---|---|
| Worker | `infra/cloudflare/dev/src/requests.ts` (+ `src/requests/`: validación, precios, PDF, correos) |
| Config del Worker | `infra/cloudflare/dev/wrangler.requests.development.json` (sin secretos) |
| Lectura del catálogo compartida | `infra/cloudflare/dev/src/catalog/public-snapshot.ts` (`public.ts` la usa, sin cambio de comportamiento) |
| Migración | `packages/database/migrations/0010_service_requests.sql` |
| Landing | `concierge-marketplace.html`, `assets/js/marketplace.js`, `assets/js/service-request.js`, `assets/js/marketplace-data.js`, `assets/js/config.js`, `assets/css/marketplace.css` |

## Seguridad y anti-spam
- CORS y `Origin` obligatorios con `ALLOWED_ORIGINS`. Cuerpo JSON ≤ 16 KB, claves desconocidas → 422.
- Turnstile verificado en servidor (y el `hostname` debe ser del sitio). Campo trampa oculto: si viene lleno, responde 201 y no guarda ni envía.
- Máximo 5 solicitudes por IP cada 10 minutos (IP guardada solo como HMAC con `HASH_KEY`).
- Confirmación al cliente: máximo 2 por dirección cada 24 h y 50 por día en total (`GUEST_EMAIL_DAILY_LIMIT`). El nombre se recorta y se le quitan enlaces; las notas nunca se copian al cliente.
- Destinatarios y Reply-To son **secretos**, no variables: el repositorio es público.
- Reintentos: cron cada 5 min, hasta 5 intentos por correo, con `Idempotency-Key` de Resend para no duplicar. Borrado automático de filas con más de 12 meses.

## Evidencia (2026-12-08, en el contenedor)
- Backend: `typecheck`, `lint` y `build` pasan. `test/requests.test.mjs`: 8/8. Suite completa: 249 pasan, 84 fallan; los 84 son exactamente los mismos que fallaban antes del cambio (scripts de respaldo que requieren Windows/DPAPI y `safe-d1/policy.mjs` desactualizado).
- `validate:requests` (dry-run de wrangler) arma el Worker: 896 KiB, 233 KiB gzip.
- Landing: `build`, `check`, `test:catalog` (14/14), `test:assets`, `test:pwa`, `lint:catalog` pasan.
- Prueba de punta a punta con Playwright (landing real servida desde `dist/` + Worker real con D1 local, Turnstile y Resend simulados): variante "me hospedo" y variante "no me hospedo"; dirección obligatoria con servicio en la villa; carrito conservado tras recargar; 390 px sin scroll horizontal; ES/EN; claro/oscuro; dos correos por solicitud y PDF válido.

## GO / NO-GO
- **Código: GO** para revisión.
- **Deploy: NO-GO** hasta completar los pasos de abajo, cada uno con permiso explícito de JV.

## Pasos de despliegue (cada uno con permiso de JV)
1. **Resend:** agregar el dominio de envío (propuesto `send.grupokuwago.com`), copiar sus registros DNS (SPF/DKIM/MX de rebote) en el DNS de Hostinger y esperar "Verified". Crear una API key con permiso solo de envío y limitada a ese dominio. Si el dominio es otro, cambiar `MAIL_FROM` en `wrangler.requests.development.json`.
2. **Turnstile:** crear un widget en Cloudflare (modo Managed) con hostnames `grupokuwago.com` y `www.grupokuwago.com`. Guardar la site key (pública) y la secret key.
3. **D1:** respaldo (`wrangler d1 export` + marcador Time Travel) y luego `migrations apply` de la 0010 a `c5cfbe44-…`.
4. **Secretos del Worker** (desde `infra/cloudflare/dev`, con `--config wrangler.requests.development.json`): `RESEND_API_KEY`, `TURNSTILE_SECRET`, `HASH_KEY` (32 bytes aleatorios), `REQUEST_RECIPIENTS` (los dos Gmail separados por coma) y `MAIL_REPLY_TO` (buzón que recibe las respuestas de los clientes).
5. **Deploy del Worker:** `node node_modules/wrangler/bin/wrangler.js deploy --config wrangler.requests.development.json`. Prueba: una solicitud real desde la landing local (`npm run dev`, con `config.js` apuntando al Worker) debe llegar a los dos correos y crear una fila en D1.
6. **Landing:** completar `KUWAGO_REQUESTS_API.baseUrl` y `turnstileSiteKey` en `assets/js/config.js`, `npm run build` y `npm run check`, respaldar las copias de producción y subir por el conector, uno por uno, los archivos que cambian: `concierge-marketplace.html` y `assets/js/{config,marketplace,marketplace-data,service-request}.js` + `assets/css/marketplace.css`. No tocar `menu/`, `villa-maya/` ni `.htaccess`.

El Worker público del catálogo no necesita redeploy: la extracción de `public-snapshot.ts` no cambia su comportamiento y entra con su próximo deploy.

## Límites
- Ver las solicitudes en el admin queda fuera (hoy se consultan en D1). Configurar destinatarios desde el admin, también.
- El PDF usa Helvetica estándar: tildes y ñ funcionan; los emojis se reemplazan por "?".
- Resend gratis: 3 000 correos/mes y 100/día. Cada solicitud usa 2.
- Hay 2 servicios publicados en el catálogo: hay que publicar más para que la función se use.
- Ley 8968: el aviso, el consentimiento y su registro están en el código (ver spec 024, D8). Quedan fuera del código: el procedimiento de borrado a pedido (fila en D1, los dos Gmail y el log de Resend) en 5 días hábiles, la cláusula de confidencialidad con proveedores y la confirmación del abogado sobre PRODHAB. Si cambia el texto del aviso, subir `PRIVACY_VERSION` en `assets/js/service-request.js` y en `src/requests/format.ts` a la vez.
