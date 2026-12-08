import type { Locale } from '../../../../../packages/contracts/src/models.js';
import type { PricedLine, RequestTotals, StoredRequest } from './types.js';

// Law 8968: identity of the data controller and how to exercise rights. PRIVACY_VERSION must match the landing's notice.
export const PRIVACY_VERSION='2026-12-08';
export const CONTROLLER='GRUPO KUWAGO DE UVITA SRL, cédula jurídica 3-102-798991, San Josecito, Uvita, Osa, Puntarenas, Costa Rica';
export const PRIVACY_EMAIL='carabaovilla@gmail.com';
export const PRIVACY_FOOTER:Record<Locale,string>={
  es:`Responsable de tus datos: ${CONTROLLER}. Puedes acceder, corregir o borrar tus datos, o retirar tu consentimiento, sin costo, escribiendo a ${PRIVACY_EMAIL}; respondemos en 5 días hábiles (Ley 8968).`,
  en:`Data controller: ${CONTROLLER}. You can access, correct or delete your data, or withdraw your consent, free of charge, by writing to ${PRIVACY_EMAIL}; we answer within 5 business days (Costa Rica Law 8968).`,
};
export const RESPONSE_TIME:Record<Locale,string>={es:'Tiempo estimado de respuesta: 24 a 48 horas hábiles.',en:'Estimated response time: 24 to 48 business hours.'};
export const PRICE_NOTE:Record<Locale,string>={
  es:'Precios estimados en USD, sujetos a disponibilidad del proveedor. Impuestos por confirmar. Kuwago te contactará para confirmar antes de cualquier pago.',
  en:'Estimated prices in USD, subject to provider availability. Taxes to be confirmed. Kuwago will contact you to confirm before any payment.',
};
export const NOT_BOOKING:Record<Locale,string>={es:'Esto es una solicitud: no es una reserva ni un cobro.',en:'This is a request: it is not a booking or a charge.'};
const UNIT:Record<Locale,Record<string,string>>={es:{person:'persona',group:'grupo',service:'servicio',dinner:'cena'},en:{person:'person',group:'group',service:'service',dinner:'dinner'}};

export function money(minor:number,currency:string,locale:Locale):string{
  return new Intl.NumberFormat(locale==='es'?'es-CR':'en-US',{style:'currency',currency,currencyDisplay:'code'}).format(minor/100);
}
export function dateText(value:string|null,locale:Locale):string{
  if(!value)return locale==='es'?'Sin fecha':'No date';
  return new Intl.DateTimeFormat(locale==='es'?'es-CR':'en-US',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(`${value}T00:00:00Z`));
}
export function linePrice(line:PricedLine,locale:Locale):{unit:string;total:string}{
  if(line.status==='quote'||line.unitMinor===null||!line.currency)return {unit:locale==='es'?'Por cotizar':'To be quoted',total:locale==='es'?'Por cotizar':'To be quoted'};
  const from=line.kind==='from'?(locale==='es'?'Desde ':'From '):'';
  const discount=line.discountPercent?` (-${line.discountPercent} %)`:'';
  return {unit:`${from}${money(line.unitMinor,line.currency,locale)} / ${UNIT[locale][line.unit??'service']}${discount}`,total:`${from}${money(line.totalMinor??0,line.currency,locale)}`};
}
export function totalText(totals:RequestTotals,locale:Locale):string{
  if(totals.subtotalMinor===null||!totals.currency)return locale==='es'?'Por confirmar':'To be confirmed';
  const from=totals.isMinimum?(locale==='es'?'Desde ':'From '):'';
  const quote=totals.unpriced?(locale==='es'?' + por cotizar':' + to be quoted'):'';
  return `${from}${money(totals.subtotalMinor,totals.currency,locale)}${quote} + ${locale==='es'?'impuestos':'taxes'}`;
}
export function stayText(request:StoredRequest,locale:Locale):string{
  if(request.stayingWithUs)return `${request.property?.name??request.property?.slug??''} · ${dateText(request.stayFrom,locale)} – ${dateText(request.stayTo,locale)}`;
  return `${dateText(request.serviceFrom,locale)} – ${dateText(request.serviceTo,locale)}`;
}
export function escapeHtml(value:string):string{
  return value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
}
// Plain text that cannot carry a clickable link when echoed back to an untrusted address.
export function unlinked(value:string):string{
  return value.replace(/https?:\/\/\S+/gi,'').replace(/\bwww\.\S+/gi,'').replace(/\b[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|info|io|ru|cn|xyz|top|link|click|me|co|biz|app|site|online)\b\S*/gi,'').replace(/\s+/g,' ').trim();
}
