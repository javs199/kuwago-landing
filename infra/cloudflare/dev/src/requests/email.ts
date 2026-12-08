import type { Locale } from '../../../../../packages/contracts/src/models.js';
import type { StoredRequest } from './types.js';
import { NOT_BOOKING, PRICE_NOTE, PRIVACY_FOOTER, RESPONSE_TIME, dateText, escapeHtml as e, linePrice, stayText, totalText, unlinked } from './format.js';

export type OutgoingEmail = {
  from:string; to:string[]; replyTo:string; subject:string; html:string; text:string;
  attachments?:{filename:string;content:string}[]; idempotencyKey:string;
};
export type EmailSender=(email:OutgoingEmail)=>Promise<void>;

export function resendSender(apiKey:string,fetcher:typeof fetch=fetch):EmailSender{
  return async email=>{
    const response=await fetcher('https://api.resend.com/emails',{method:'POST',
      headers:{'Authorization':`Bearer ${apiKey}`,'Content-Type':'application/json','Idempotency-Key':email.idempotencyKey},
      body:JSON.stringify({from:email.from,to:email.to,reply_to:email.replyTo,subject:email.subject,html:email.html,text:email.text,...(email.attachments?{attachments:email.attachments}:{})})});
    if(!response.ok){const detail=(await response.text()).slice(0,300);throw new Error(`resend_${response.status}: ${detail}`);}
  };
}
const base64=(bytes:Uint8Array)=>{let s='';for(let i=0;i<bytes.length;i+=0x8000)s+=String.fromCharCode(...bytes.subarray(i,i+0x8000));return btoa(s);};

function rows(request:StoredRequest,locale:Locale,{safe}:{safe:boolean}){
  return request.lines.map(line=>{const p=linePrice(line,locale);const title=line.title[locale];const option=line.option[locale];
    return {title,option,date:line.date?dateText(line.date,locale):(locale==='es'?'Sin fecha':'No date'),travelers:line.travelers,unit:p.unit,total:p.total,safe};});
}
const shell=(body:string)=>`<!doctype html><html><body style="margin:0;background:#F8F6FA;font-family:Helvetica,Arial,sans-serif;color:#24172C"><div style="max-width:640px;margin:0 auto;background:#fff"><div style="background:#200037;padding:20px 28px"><span style="font-family:Georgia,'Times New Roman',serif;font-weight:bold;font-size:22px;letter-spacing:2px;color:#D1AD66">KUWAGO</span></div><div style="padding:24px 28px">${body}</div></div></body></html>`;
const table=(items:ReturnType<typeof rows>,locale:Locale)=>`<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:14px">${items.map(r=>`<tr><td style="padding:10px 0;border-bottom:1px solid #E6E0EB"><strong>${e(r.title)}</strong><br><span style="color:#5F5668">${e(r.option)} · ${e(r.date)} · ${r.travelers} ${locale==='es'?'pers.':'ppl.'}</span></td><td style="padding:10px 0 10px 12px;border-bottom:1px solid #E6E0EB;text-align:right;white-space:nowrap">${e(r.unit)}<br><strong>${e(r.total)}</strong></td></tr>`).join('')}</table>`;

export function internalEmail(request:StoredRequest,pdf:Uint8Array,from:string,to:string[]):OutgoingEmail{
  const items=rows(request,'es',{safe:false});
  const where=request.stayingWithUs?`Se hospeda en ${request.property?.name??request.property?.slug} (${dateText(request.stayFrom,'es')} – ${dateText(request.stayTo,'es')})`:`No se hospeda con Kuwago. Fechas: ${dateText(request.serviceFrom,'es')} – ${dateText(request.serviceTo,'es')}${request.address?`. Dirección: ${request.address}`:''}`;
  const html=shell(`<p style="margin:0 0 4px;color:#8F691F;font-size:12px;letter-spacing:1px">NUEVA SOLICITUD · ${e(request.code)}</p><h1 style="margin:0 0 16px;font-size:20px">${e(request.guest.name)}</h1>
<p style="margin:0 0 4px">Correo: <a href="mailto:${e(request.guest.email)}">${e(request.guest.email)}</a></p><p style="margin:0 0 4px">WhatsApp: ${e(request.guest.phone)}</p><p style="margin:0 0 4px">Idioma: ${request.locale==='es'?'español':'inglés'}</p><p style="margin:0 0 16px">${e(where)}</p>
${request.notes?`<p style="margin:0 0 16px;padding:12px;background:#F8F6FA;white-space:pre-wrap">${e(request.notes)}</p>`:''}${table(items,'es')}
<p style="margin:16px 0 4px;font-size:16px"><strong>Total estimado: ${e(totalText(request.totals,'es'))}</strong></p><p style="margin:0 0 8px;color:#5F5668;font-size:12px">El PDF adjunto tiene el detalle. Responder a este correo escribe al cliente.</p><p style="margin:0;color:#8F691F;font-size:12px">Datos personales protegidos por la Ley 8968: uso confidencial y solo para esta solicitud. Consentimiento aceptado (aviso ${e(request.privacyVersion)}). Si las notas traen datos de salud, bórralos y coordínalo por teléfono.</p>`);
  const text=[`Nueva solicitud ${request.code}`,`Cliente: ${request.guest.name}`,`Correo: ${request.guest.email}`,`WhatsApp: ${request.guest.phone}`,where,request.notes?`Notas: ${request.notes}`:'','',
    ...items.map(r=>`- ${r.title} (${r.option}) · ${r.date} · ${r.travelers} pers. · ${r.unit} = ${r.total}`),'',`Total estimado: ${totalText(request.totals,'es')}`].filter(v=>v!==undefined).join('\n');
  return {from,to,replyTo:request.guest.email,subject:`Solicitud ${request.code} · ${request.guest.name} · ${request.lines.length} servicio${request.lines.length===1?'':'s'}`,html,text,
    attachments:[{filename:`solicitud-${request.code}.pdf`,content:base64(pdf)}],idempotencyKey:`${request.code}-internal`};
}

// Sent to an address typed by an anonymous visitor: fixed template, no notes, no links from user input.
export function guestEmail(request:StoredRequest,from:string,replyTo:string):OutgoingEmail{
  const l=request.locale;const name=unlinked(request.guest.name).slice(0,80)||(l==='es'?'hola':'hello');
  const items=rows(request,l,{safe:true});
  const t=l==='es'?{subject:`Recibimos tu solicitud ${request.code}`,hi:`Hola, ${name}:`,intro:'Recibimos tu solicitud de servicios. Revisaremos la disponibilidad con los proveedores y te contactaremos por WhatsApp o correo.',code:'Número de solicitud',when:'Fechas',total:'Total estimado',foot:'Si no hiciste esta solicitud, ignora este correo.'}
    :{subject:`We received your request ${request.code}`,hi:`Hello ${name},`,intro:'We received your service request. We will check availability with our providers and contact you by WhatsApp or email.',code:'Request number',when:'Dates',total:'Estimated total',foot:'If you did not make this request, please ignore this email.'};
  const html=shell(`<p style="margin:0 0 12px">${e(t.hi)}</p><p style="margin:0 0 16px">${e(t.intro)}</p>
<p style="margin:0 0 4px;color:#5F5668;font-size:12px">${e(t.code)}</p><p style="margin:0 0 16px;font-size:20px;font-weight:bold;color:#200037">${e(request.code)}</p>
<p style="margin:0 0 16px">${e(t.when)}: ${e(stayText({...request,property:request.property?{...request.property,name:unlinked(request.property.name)}:null},l))}</p>${table(items,l)}
<p style="margin:16px 0 8px;font-size:16px"><strong>${e(t.total)}: ${e(totalText(request.totals,l))}</strong></p>
<p style="margin:0 0 8px;font-weight:bold">${e(NOT_BOOKING[l])}</p><p style="margin:0 0 8px;color:#5F5668;font-size:13px">${e(PRICE_NOTE[l])}</p><p style="margin:0 0 16px;color:#5F5668;font-size:13px">${e(RESPONSE_TIME[l])}</p>
<p style="margin:0 0 8px;color:#8A8192;font-size:12px">${e(t.foot)}</p><p style="margin:0;color:#8A8192;font-size:11px">${e(PRIVACY_FOOTER[l])}</p>`);
  const text=[t.hi,'',t.intro,'',`${t.code}: ${request.code}`,`${t.when}: ${stayText(request,l)}`,'',...items.map(r=>`- ${r.title} (${r.option}) · ${r.date} · ${r.unit} = ${r.total}`),'',`${t.total}: ${totalText(request.totals,l)}`,'',NOT_BOOKING[l],PRICE_NOTE[l],RESPONSE_TIME[l],'',t.foot,'',PRIVACY_FOOTER[l]].join('\n');
  return {from,to:[request.guest.email],replyTo,subject:t.subject,html,text,idempotencyKey:`${request.code}-guest`};
}
