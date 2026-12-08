import type { CatalogDatabase, PublicationStore } from './catalog/types.js';
import type { BarrierBinding } from './catalog/head.js';
import type { PublicCatalog, PublicProperty } from '../../../../packages/contracts/src/models.js';
import { ApiFailure } from './catalog/errors.js';
import { readPublicCatalog } from './catalog/public-snapshot.js';
import { publishedProperties } from './properties/repository.js';
import { costaRicaDay } from '../../../../packages/contracts/src/public.js';
import { parseServiceRequest } from './requests/validate.js';
import { priceItems } from './requests/pricing.js';
import { renderRequestPdf } from './requests/pdf.js';
import { guestEmail, internalEmail, resendSender, type EmailSender } from './requests/email.js';
import type { StoredRequest } from './requests/types.js';

// Public, write-only intake for service requests (spec 024). Separate from the read-only catalog Worker.
// No payment, no booking: it stores the request in D1 and notifies Kuwago by email.
export interface RequestsEnvironment {
  APP_ENV:string; DB:CatalogDatabase; PUBLICATION?:PublicationStore; CATALOG_BARRIER?:BarrierBinding;
  ALLOWED_ORIGINS?:string; REQUEST_RECIPIENTS?:string; MAIL_FROM?:string; MAIL_REPLY_TO?:string;
  TURNSTILE_SECRET?:string; RESEND_API_KEY?:string; HASH_KEY?:string; GUEST_EMAIL_DAILY_LIMIT?:string;
}
export type RequestsDependencies = {
  now:()=>Date;
  verifyTurnstile:(token:string,ip:string|null,env:RequestsEnvironment)=>Promise<{success:boolean;hostname?:string}>;
  loadCatalog:(env:RequestsEnvironment,now:Date)=>Promise<PublicCatalog>;
  loadProperties:(env:RequestsEnvironment)=>Promise<PublicProperty[]>;
  sender:(env:RequestsEnvironment)=>EmailSender;
};
const MAX_BODY=16_384;const IP_LIMIT=5;const IP_WINDOW_MIN=10;const GUEST_PER_ADDRESS=2;const MAX_ATTEMPTS=5;const RETENTION_DAYS=365;
const list=(value?:string)=>(value??'').split(',').map(v=>v.trim()).filter(Boolean);
const iso=(date:Date)=>date.toISOString();

async function hmac(key:string,value:string):Promise<string>{
  const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(key),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC',k,new TextEncoder().encode(value)))].map(b=>b.toString(16).padStart(2,'0')).join('');
}
const ALPHABET='ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function requestCode(now:Date):string{
  const bytes=crypto.getRandomValues(new Uint8Array(5));
  return `KW-${costaRicaDay(now).replace(/-/g,'')}-${[...bytes].map(b=>ALPHABET[b%ALPHABET.length]).join('')}`;
}
export const defaultDependencies:RequestsDependencies={
  now:()=>new Date(),
  async verifyTurnstile(token,ip,env){
    const form=new FormData();form.append('secret',env.TURNSTILE_SECRET??'');form.append('response',token);if(ip)form.append('remoteip',ip);
    const response=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',body:form});
    if(!response.ok)return {success:false};
    const body=await response.json() as {success?:boolean;hostname?:string};
    return {success:body.success===true,...(body.hostname?{hostname:body.hostname}:{})};
  },
  loadCatalog:async(env,now)=>(await readPublicCatalog(env,now)).catalog,
  loadProperties:async env=>(await publishedProperties(env.DB)).properties,
  sender:env=>resendSender(env.RESEND_API_KEY??''),
};

type Row={id:string;public_code:string;payload_json:string;email_status:string;guest_email_status:string;email_attempts:number;guest_email_attempts:number};
// Sends whatever is still pending for one stored request. Each email is tracked separately, so a retry never duplicates a sent one
// (Resend idempotency keys cover the case where the send worked but the status update did not).
export async function deliver(env:RequestsEnvironment,row:Row,sender:EmailSender):Promise<void>{
  const request=JSON.parse(row.payload_json) as StoredRequest;
  const from=env.MAIL_FROM??'';const recipients=list(env.REQUEST_RECIPIENTS);
  if(['pending','failed'].includes(row.email_status)&&row.email_attempts<MAX_ATTEMPTS){
    await env.DB.prepare('UPDATE service_requests SET email_attempts=email_attempts+1 WHERE id=?').bind(row.id).run();
    try{
      if(!from||!recipients.length)throw new Error('mail_not_configured');
      await sender(internalEmail(request,await renderRequestPdf(request),from,recipients));
      await env.DB.prepare("UPDATE service_requests SET email_status='sent',email_error=NULL WHERE id=?").bind(row.id).run();
    }catch(error){await env.DB.prepare("UPDATE service_requests SET email_status='failed',email_error=? WHERE id=?").bind(String((error as Error).message??error).slice(0,300),row.id).run();}
  }
  if(['pending','failed'].includes(row.guest_email_status)&&row.guest_email_attempts<MAX_ATTEMPTS){
    await env.DB.prepare('UPDATE service_requests SET guest_email_attempts=guest_email_attempts+1 WHERE id=?').bind(row.id).run();
    try{
      if(!from)throw new Error('mail_not_configured');
      await sender(guestEmail(request,from,env.MAIL_REPLY_TO||recipients[0]||from));
      await env.DB.prepare("UPDATE service_requests SET guest_email_status='sent',email_error=NULL WHERE id=?").bind(row.id).run();
    }catch(error){await env.DB.prepare("UPDATE service_requests SET guest_email_status='failed',email_error=? WHERE id=?").bind(String((error as Error).message??error).slice(0,300),row.id).run();}
  }
}

export function createRequestsWorker(deps:RequestsDependencies=defaultDependencies){
  return {
    async fetch(request:Request,env:RequestsEnvironment):Promise<Response>{
      const headers:Record<string,string>={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Vary':'Origin'};
      const origin=request.headers.get('Origin');const allowed=list(env.ALLOWED_ORIGINS);
      if(origin&&allowed.includes(origin)){headers['Access-Control-Allow-Origin']=origin;}
      try{
        if(env.APP_ENV!=='development'||!env.DB)throw new ApiFailure(503,'requests_unavailable');
        const url=new URL(request.url);
        if(url.pathname!=='/v1/service-requests'||url.search)throw new ApiFailure(404,'not_found');
        if(!origin||!allowed.includes(origin))throw new ApiFailure(403,'origin_forbidden');
        if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Content-Type','Access-Control-Max-Age':'600'}});
        if(request.method!=='POST')throw new ApiFailure(405,'method_not_allowed');
        if(!(request.headers.get('Content-Type')??'').toLowerCase().startsWith('application/json'))throw new ApiFailure(415,'json_required');
        if(Number(request.headers.get('Content-Length')??0)>MAX_BODY)throw new ApiFailure(413,'too_large');
        const raw=await request.text();if(new TextEncoder().encode(raw).length>MAX_BODY)throw new ApiFailure(413,'too_large');
        let json:unknown;try{json=JSON.parse(raw);}catch{throw new ApiFailure(422,'invalid_request');}
        const now=deps.now();const input=parseServiceRequest(json,now);
        if(!env.HASH_KEY||!env.TURNSTILE_SECRET)throw new ApiFailure(503,'requests_unavailable');
        // Bots that fill the hidden field get a normal-looking answer and nothing is stored or sent.
        if(input.honeypot)return Response.json({requestId:requestCode(now)},{status:201,headers});
        const ip=request.headers.get('CF-Connecting-IP');
        const ipHash=await hmac(env.HASH_KEY,'ip:'+(ip??'unknown'));
        const recent=await env.DB.prepare('SELECT COUNT(*) AS n FROM service_requests WHERE ip_hash=? AND created_at>=?').bind(ipHash,iso(new Date(now.getTime()-IP_WINDOW_MIN*60000))).all<{n:number}>();
        if((recent.results[0]?.n??0)>=IP_LIMIT)throw new ApiFailure(429,'too_many_requests');
        const check=await deps.verifyTurnstile(input.turnstileToken,ip,env);
        const hostnames=allowed.map(o=>{try{return new URL(o).hostname;}catch{return '';}});
        if(!check.success||(check.hostname&&!hostnames.includes(check.hostname)))throw new ApiFailure(403,'turnstile_failed');
        const catalog=await deps.loadCatalog(env,now);
        const {lines,totals}=priceItems(input.items,catalog);
        let property:StoredRequest['property']=null;
        if(input.stayingWithUs){
          const found=(await deps.loadProperties(env)).find(p=>p.slug===input.propertySlug);
          if(!found)throw new ApiFailure(422,'property_unknown');
          property={slug:found.slug,name:found.translations.es.name};
        }else if(!input.address&&lines.some(line=>line.venue==='in_property'))throw new ApiFailure(422,'address_required');
        const guestHash=await hmac(env.HASH_KEY,'email:'+input.guest.email);
        const dayAgo=iso(new Date(now.getTime()-86_400_000));
        const sentToGuest=await env.DB.prepare("SELECT COUNT(*) AS n FROM service_requests WHERE guest_email_hash=? AND created_at>=? AND guest_email_status IN ('pending','sent')").bind(guestHash,dayAgo).all<{n:number}>();
        const sentToday=await env.DB.prepare("SELECT COUNT(*) AS n FROM service_requests WHERE created_at>=? AND guest_email_status IN ('pending','sent','failed')").bind(dayAgo).all<{n:number}>();
        const dailyLimit=Number(env.GUEST_EMAIL_DAILY_LIMIT??'50');
        const guestStatus=(sentToGuest.results[0]?.n??0)>=GUEST_PER_ADDRESS||(sentToday.results[0]?.n??0)>=dailyLimit?'skipped':'pending';
        const id=crypto.randomUUID();
        let stored:StoredRequest|undefined;
        for(let attempt=0;attempt<3&&!stored;attempt++){
          const candidate:StoredRequest={id,code:requestCode(now),createdAt:iso(now),locale:input.locale,guest:input.guest,stayingWithUs:input.stayingWithUs,property,
            stayFrom:input.stayFrom,stayTo:input.stayTo,serviceFrom:input.serviceFrom,serviceTo:input.serviceTo,address:input.address,notes:input.notes,lines,totals,privacyVersion:input.privacyVersion};
          try{
            await env.DB.prepare(`INSERT INTO service_requests(id,public_code,created_at,locale,guest_name,guest_email,guest_phone,staying_with_us,property_slug,stay_from,stay_to,service_from,service_to,service_address,notes,lines_json,totals_json,payload_json,privacy_version,consent_at,email_status,guest_email_status,ip_hash,guest_email_hash)
              VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',?,?,?)`).bind(id,candidate.code,candidate.createdAt,candidate.locale,input.guest.name,input.guest.email,input.guest.phone,input.stayingWithUs?1:0,input.propertySlug,input.stayFrom,input.stayTo,input.serviceFrom,input.serviceTo,input.address,input.notes,JSON.stringify(lines),JSON.stringify(totals),JSON.stringify(candidate),input.privacyVersion,candidate.createdAt,guestStatus,ipHash,guestHash).run();
            stored=candidate;
          }catch(error){if(!/UNIQUE/i.test(String((error as Error).message)))throw error;}
        }
        if(!stored)throw new ApiFailure(503,'requests_unavailable');
        // The request is safely stored; email failures are retried by the cron and never fail the guest's submission.
        try{await deliver(env,{id,public_code:stored.code,payload_json:JSON.stringify(stored),email_status:'pending',guest_email_status:guestStatus,email_attempts:0,guest_email_attempts:0},deps.sender(env));}catch{/* retried by cron */}
        return Response.json({requestId:stored.code},{status:201,headers});
      }catch(error){
        const failure=error instanceof ApiFailure?error:new ApiFailure(503,'requests_unavailable');
        return Response.json({error:failure.code},{status:failure.status,headers});
      }
    },
    async scheduled(_controller:{scheduledTime:number},env:RequestsEnvironment,ctx:{waitUntil(task:Promise<unknown>):void}){
      ctx.waitUntil(retryAndPurge(env,deps));
    },
  };
}
export async function retryAndPurge(env:RequestsEnvironment,deps:RequestsDependencies=defaultDependencies):Promise<void>{
  if(env.APP_ENV!=='development'||!env.DB)return;
  const now=deps.now();
  await env.DB.prepare('DELETE FROM service_requests WHERE created_at<?').bind(iso(new Date(now.getTime()-RETENTION_DAYS*86_400_000))).run();
  const stale=iso(new Date(now.getTime()-2*60_000));const window=iso(new Date(now.getTime()-3*86_400_000));
  const rows=await env.DB.prepare(`SELECT id,public_code,payload_json,email_status,guest_email_status,email_attempts,guest_email_attempts FROM service_requests
    WHERE created_at>=? AND ((email_status='failed' AND email_attempts<${MAX_ATTEMPTS}) OR (guest_email_status='failed' AND guest_email_attempts<${MAX_ATTEMPTS})
    OR ((email_status='pending' OR guest_email_status='pending') AND created_at<?)) ORDER BY created_at LIMIT 20`).bind(window,stale).all<Row>();
  const sender=deps.sender(env);
  for(const row of rows.results)await deliver(env,row,sender);
}
export default createRequestsWorker();
