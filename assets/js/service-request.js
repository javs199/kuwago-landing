// Service request form helpers (spec 024). Pure functions: no DOM, no network.
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const validDay = value => DAY.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0,10) === value;
export const costaRicaToday = (now = new Date()) => new Date(now.getTime() - 6 * 3600000).toISOString().slice(0,10);
export const CART_KEY = 'kuwago.cart.v1';
// Version of the privacy notice shown in the form (Law 8968). Change it together with the Worker's PRIVACY_VERSION.
export const PRIVACY_VERSION = '2026-12-08';

/** Restores a cart saved in sessionStorage, keeping only well-formed lines. */
export function restoreCart(text) {
  try {
    const value = JSON.parse(text || '[]');
    if (!Array.isArray(value)) return [];
    return value.filter(item => item && typeof item === 'object' && ['id','revisionId','optionId'].every(k => typeof item[k] === 'string' && /^[A-Za-z0-9_-]{1,96}$/.test(item[k]))
      && typeof item.date === 'string' && (item.date === '' || validDay(item.date)) && Number.isInteger(item.travelers) && item.travelers >= 1 && item.travelers <= 99)
      .slice(0,20).map(({id,revisionId,optionId,date,travelers}) => ({id,revisionId,optionId,date,travelers}));
  } catch { return []; }
}

/** True when a published option of the cart is delivered at the guest's place (e.g. mobile spa). */
export function needsAddress(cart, catalog) {
  return cart.some(item => catalog?.services?.find(s => s.id === item.id)?.options?.find(o => o.id === item.optionId)?.venue === 'in_property');
}

/**
 * Validates the form values and returns { errors, field, payload }.
 * errors are i18n keys (mp.*); field is the id of the first input to focus.
 */
export function buildRequest(form, cart, catalog, { locale, turnstileToken = '', now = new Date() } = {}) {
  const today = costaRicaToday(now);
  const fail = (error, field) => ({ error, field, payload:null });
  if (!cart.length) return fail('errChanged', null);
  if (!['yes','no'].includes(form.staying)) return fail('errRequired', 'mp-staying');
  const staying = form.staying === 'yes';
  const name = (form.name || '').trim(), email = (form.email || '').trim(), phone = (form.phone || '').trim();
  if (staying) {
    if (!form.property) return fail('errRequired', 'mp-req-property');
    if (!validDay(form.stayFrom || '')) return fail('errRequired', 'mp-req-stay-from');
    if (!validDay(form.stayTo || '')) return fail('errRequired', 'mp-req-stay-to');
    if (form.stayTo <= form.stayFrom) return fail('errStay', 'mp-req-stay-to');
    if (form.stayTo < today) return fail('errPast', 'mp-req-stay-to');
  } else {
    if (!validDay(form.from || '')) return fail('errRequired', 'mp-req-from');
    if (!validDay(form.to || '')) return fail('errRequired', 'mp-req-to');
    if (form.from < today) return fail('errPast', 'mp-req-from');
    if (form.to < form.from) return fail('errRange', 'mp-req-to');
    if (needsAddress(cart, catalog) && (form.address || '').trim().length < 5) return fail('errAddress', 'mp-req-address');
  }
  if (name.length < 2) return fail('errRequired', 'mp-req-name');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('errRequired', 'mp-req-email');
  const digits = phone.replace(/\D/g,'').length;
  if (!/^\+?[0-9 ()-]+$/.test(phone) || digits < 7 || digits > 15) return fail('errPhone', 'mp-req-phone');
  if (!form.privacy) return fail('errRequired', 'mp-req-privacy');
  const from = staying ? form.stayFrom : form.from, to = staying ? form.stayTo : form.to;
  if (cart.some(item => item.date && (item.date < today || item.date < from || item.date > to))) return fail('errItemDate', staying ? 'mp-req-stay-from' : 'mp-req-from');
  if (!turnstileToken) return fail('errTurnstile', 'mp-turnstile');
  const payload = {
    locale: locale === 'es' ? 'es' : 'en', guest:{ name, email, phone }, stayingWithUs: staying,
    ...(staying ? { propertySlug: form.property, stayFrom: form.stayFrom, stayTo: form.stayTo } : { serviceFrom: form.from, serviceTo: form.to, address: (form.address || '').trim() }),
    notes: (form.notes || '').trim(), privacyAccepted: true, privacyVersion: PRIVACY_VERSION, turnstileToken, website: form.website || '',
    items: cart.map(({id,revisionId,optionId,date,travelers}) => ({id,revisionId,optionId,date,travelers})),
  };
  return { error:null, field:null, payload };
}

/** Maps an API answer to an i18n key. */
export function requestErrorKey(status, code) {
  if (status === 409 && code === 'privacy_outdated') return 'errPrivacy';
  if (status === 409) return 'errChanged';
  if (status === 429) return 'errTooMany';
  if (status === 403 && code === 'turnstile_failed') return 'errTurnstile';
  if (status === 422 && code === 'address_required') return 'errAddress';
  if (status === 422 && code === 'item_date_out_of_range') return 'errItemDate';
  if (status === 422 && ['date_out_of_range','invalid_stay','invalid_range'].includes(code)) return 'errPast';
  if (status === 422 && code === 'invalid_phone') return 'errPhone';
  if (status === 422 || status === 413) return 'errInvalid';
  return 'errServer';
}
