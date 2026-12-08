import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequestsWorker, retryAndPurge } from '../.wrangler/build/requests.js';
import { localDatabase } from './auth-fixtures.mjs';
import { PDFDocument } from 'pdf-lib';

const site='https://landing.test.invalid';
const NOW=new Date('2026-12-08T20:00:00Z'); // 14:00 in Costa Rica
const opt=(id,price,venue='in_property',name='Opción')=>({id,translations:{es:{name},en:{name:'Option'}},durationMinutes:60,experienceType:'private',venue,price});
const catalog={schemaVersion:1,source:'api',categories:[{id:'cat1',slug:'spa',translations:{es:{name:'Spa'},en:{name:'Spa'}}}],services:[
  {id:'svc-spa',revisionId:'rev-spa',slug:'masaje',categoryId:'cat1',source:'published',translations:{es:{title:'Masaje relajante',description:'x'},en:{title:'Relaxing massage',description:'x'}},
    options:[opt('o60',{kind:'fixed',currency:'USD',unit:'person',amountMinor:9000},'in_property','60 minutos · ñandú'),opt('oq',{kind:'quote',currency:null,unit:'service'})],media:[],referencePrice:null,discount:{percent:15,startsOn:null,endsOn:null}},
  {id:'svc-tour',revisionId:'rev-tour',slug:'canyoning',categoryId:'cat1',source:'published',translations:{es:{title:'Canyoning',description:'x'},en:{title:'Canyoning',description:'x'}},
    options:[opt('ot',{kind:'from',currency:'USD',unit:'group',amountMinor:12000},'off_property','Medio día')],media:[],referencePrice:null},
]};
const properties=[{slug:'villa-maya',kind:'managed',sortOrder:1,location:null,maxGuests:null,bedrooms:null,bathrooms:null,airbnbUrl:null,translations:{es:{name:'Villa Maya',tagline:'',description:''},en:{name:'Villa Maya',tagline:'',description:''}}}];
const staying=(patch={})=>({locale:'es',guest:{name:'Ana Pérez',email:'Ana@Example.com',phone:'+506 8888 0000'},stayingWithUs:true,propertySlug:'villa-maya',stayFrom:'2026-12-20',stayTo:'2026-12-27',
  notes:'Aniversario',privacyAccepted:true,privacyVersion:'2026-12-08',turnstileToken:'ok',website:'',items:[{id:'svc-spa',revisionId:'rev-spa',optionId:'o60',date:'2026-12-22',travelers:2},{id:'svc-tour',revisionId:'rev-tour',optionId:'ot',date:'',travelers:4}],...patch});
const visitor=(patch={})=>({locale:'en',guest:{name:'John Doe',email:'john@example.com',phone:'+1 415 555 0100'},stayingWithUs:false,serviceFrom:'2026-12-10',serviceTo:'2026-12-12',address:'Uvita, Casa Azul',
  notes:'',privacyAccepted:true,privacyVersion:'2026-12-08',turnstileToken:'ok',website:'',items:[{id:'svc-spa',revisionId:'rev-spa',optionId:'o60',date:'2026-12-11',travelers:1}],...patch});

function setup(db,{failSend=false,turnstile=true}={}){
  const sent=[];let fail=failSend;
  const deps={now:()=>NOW,verifyTurnstile:async()=>({success:turnstile,hostname:'landing.test.invalid'}),loadCatalog:async()=>catalog,loadProperties:async()=>properties,
    sender:()=>async email=>{if(fail)throw new Error('resend_500: down');sent.push(email);}};
  const env={APP_ENV:'development',DB:db,ALLOWED_ORIGINS:site,REQUEST_RECIPIENTS:'jv@example.test, nahomy@example.test',MAIL_FROM:'Kuwago Concierge <solicitudes@send.example.test>',TURNSTILE_SECRET:'s',HASH_KEY:'k'};
  const worker=createRequestsWorker(deps);
  const post=async(body,{origin=site,ip='203.0.113.1',type='application/json'}={})=>{
    const r=await worker.fetch(new Request('https://requests.test.invalid/v1/service-requests',{method:'POST',headers:{Origin:origin,'Content-Type':type,'CF-Connecting-IP':ip},body:typeof body==='string'?body:JSON.stringify(body)}),env);
    return {status:r.status,body:await r.json(),headers:r.headers};
  };
  return {sent,post,env,deps,setFail:v=>{fail=v;}};
}
const rows=db=>db.prepare('SELECT * FROM service_requests ORDER BY created_at').all().then(r=>r.results);

test('service requests: storage, server pricing, PDF and both emails',async t=>{
  const {mf,db}=await localDatabase();
  try{
    await t.test('staying guest: 201, D1 row, internal email with PDF and guest confirmation',async()=>{
      const s=setup(db);const r=await s.post(staying());
      assert.equal(r.status,201,JSON.stringify(r.body));assert.match(r.body.requestId,/^KW-20261208-[A-Z2-9]{5}$/);
      assert.equal(r.headers.get('Access-Control-Allow-Origin'),site);
      const [row]=await rows(db);assert.equal(row.public_code,r.body.requestId);assert.equal(row.email_status,'sent');assert.equal(row.guest_email_status,'sent');
      assert.equal(row.guest_email,'ana@example.com');assert.equal(row.property_slug,'villa-maya');assert.equal(row.ip_hash.length,64);assert.doesNotMatch(JSON.stringify(row),/203\.0\.113\.1/);
      const totals=JSON.parse(row.totals_json);assert.equal(totals.subtotalMinor,7650*2+12000);assert.equal(totals.isMinimum,true);
      assert.equal(s.sent.length,2);const [internal,guest]=s.sent;
      assert.deepEqual(internal.to,['jv@example.test','nahomy@example.test']);assert.equal(internal.replyTo,'ana@example.com');assert.match(internal.subject,/Ana Pérez/);
      assert.equal(internal.attachments.length,1);assert.equal(internal.idempotencyKey,`${r.body.requestId}-internal`);
      const pdf=await PDFDocument.load(Buffer.from(internal.attachments[0].content,'base64'));assert.equal(pdf.getPageCount(),1);assert.equal(pdf.getTitle(),`Solicitud ${r.body.requestId}`);
      assert.deepEqual(guest.to,['ana@example.com']);assert.equal(guest.attachments,undefined);assert.match(guest.subject,/Recibimos tu solicitud/);
      assert.match(guest.html,/no es una reserva ni un cobro/);assert.doesNotMatch(guest.html,/Aniversario/,'notes never echoed to guest');
      assert.match(guest.html,/24 a 48 horas/);
      assert.match(guest.html,/GRUPO KUWAGO DE UVITA SRL/);assert.match(guest.text,/carabaovilla@gmail\.com/);
      assert.equal(row.privacy_version,'2026-12-08');assert.equal(row.consent_at,row.created_at);
      assert.match(internal.html,/Ley 8968/);
    });
    await t.test('visitor: English confirmation, address kept, in-property service requires address',async()=>{
      const s=setup(db);
      assert.equal((await s.post(visitor({address:''}))).status,422);
      const r=await s.post(visitor({guest:{name:'Spam www.evil.example now https://x.example/a',email:'john@example.com',phone:'+1 415 555 0100'}}));assert.equal(r.status,201);
      const guest=s.sent.find(m=>m.to[0]==='john@example.com');assert.match(guest.subject,/We received your request/);
      assert.doesNotMatch(guest.html+guest.text,/evil|x\.example/);
      const tourOnly=await s.post(visitor({address:'',guest:{name:'Tour Only',email:'t@example.com',phone:'+50688880000'},items:[{id:'svc-tour',revisionId:'rev-tour',optionId:'ot',date:'',travelers:3}]},{ip:'203.0.113.9'}));
      assert.equal(tourOnly.status,201);
    });
    await t.test('validation: dates, fields, privacy, unknown keys, property, stale cart',async()=>{
      const s=setup(db);const ip={ip:'198.51.100.7'};
      for(const body of [staying({stayTo:'2026-12-20'}),staying({propertySlug:undefined}),staying({privacyAccepted:false}),staying({extra:1}),staying({guest:{name:'A',email:'a@b.co',phone:'+50688880000'}}),
        staying({guest:{name:'Ana',email:'not-an-email',phone:'+50688880000'}}),staying({guest:{name:'Ana',email:'a@b.co',phone:'abc'}}),staying({items:[]}),
        staying({items:[{id:'svc-spa',revisionId:'rev-spa',optionId:'o60',date:'2027-01-05',travelers:2}]}),staying({items:[{id:'svc-spa',revisionId:'rev-spa',optionId:'o60',date:'',travelers:0}]}),
        visitor({serviceFrom:'2026-12-01',serviceTo:'2026-12-03'}),visitor({serviceTo:'2026-12-09'})])
        assert.equal((await s.post(body,ip)).status,422,JSON.stringify(body).slice(0,120));
      assert.equal((await s.post(staying({propertySlug:'casa-inexistente'}),ip)).status,422);
      const old=await s.post(staying({privacyVersion:'2025-01-01'}),ip);assert.equal(old.status,409);assert.equal(old.body.error,'privacy_outdated');
      assert.equal((await s.post(staying({privacyVersion:undefined}),ip)).status,409);
      assert.equal((await s.post(staying({items:[{id:'svc-spa',revisionId:'old-rev',optionId:'o60',date:'',travelers:2}]}),ip)).status,409);
      assert.equal((await s.post(staying({items:[{id:'svc-spa',revisionId:'rev-spa',optionId:'missing',date:'',travelers:2}]}),ip)).status,409);
      assert.equal((await s.post('{bad',ip)).status,422);
      assert.equal((await s.post(staying(),{...ip,type:'text/plain'})).status,415);
      assert.equal((await s.post(staying({notes:'x'.repeat(20000)}),ip)).status,413);
    });
    await t.test('origin, method, turnstile and honeypot',async()=>{
      const s=setup(db);
      assert.equal((await s.post(staying(),{origin:'https://evil.invalid'})).status,403);
      const opts=await createRequestsWorker(s.deps).fetch(new Request('https://r.test/v1/service-requests',{method:'OPTIONS',headers:{Origin:site}}),s.env);
      assert.equal(opts.status,204);assert.equal(opts.headers.get('Access-Control-Allow-Methods'),'POST');
      const get=await createRequestsWorker(s.deps).fetch(new Request('https://r.test/v1/service-requests',{headers:{Origin:site}}),s.env);assert.equal(get.status,405);
      const bad=setup(db,{turnstile:false});assert.equal((await bad.post(staying(),{ip:'192.0.2.50'})).status,403);
      const before=(await rows(db)).length;const trap=await s.post(staying({website:'http://spam'}),{ip:'192.0.2.51'});
      assert.equal(trap.status,201);assert.equal((await rows(db)).length,before);assert.equal(s.sent.length,0);
    });
    await t.test('limits: 5 per IP per 10 minutes, 2 guest confirmations per address per day',async()=>{
      const s=setup(db);const ip={ip:'192.0.2.77'};
      for(let i=0;i<5;i++)assert.equal((await s.post(staying({guest:{name:'Lim Test',email:'same@example.com',phone:'+50688880000'}}),ip)).status,201);
      assert.equal((await s.post(staying(),ip)).status,429);
      const toGuest=s.sent.filter(m=>m.to[0]==='same@example.com');assert.equal(toGuest.length,2);
      assert.equal(s.sent.filter(m=>m.to.includes('jv@example.test')).length,5,'Kuwago still receives every request');
    });
    await t.test('email failure: still 201, stored as failed, cron retries without duplicates',async()=>{
      const s=setup(db,{failSend:true});const r=await s.post(staying({guest:{name:'Retry Test',email:'retry@example.com',phone:'+50688880000'}}),{ip:'192.0.2.90'});
      assert.equal(r.status,201);
      let row=(await rows(db)).find(x=>x.public_code===r.body.requestId);assert.equal(row.email_status,'failed');assert.equal(row.guest_email_status,'failed');assert.match(row.email_error,/resend_500/);
      s.setFail(false);await retryAndPurge(s.env,s.deps);await retryAndPurge(s.env,s.deps);
      row=(await rows(db)).find(x=>x.public_code===r.body.requestId);assert.equal(row.email_status,'sent');assert.equal(row.guest_email_status,'sent');assert.equal(row.email_attempts,2);
      assert.equal(s.sent.filter(m=>m.idempotencyKey.startsWith(r.body.requestId)).length,2);
    });
    await t.test('missing secrets fail closed; old rows purged after 12 months',async()=>{
      const s=setup(db);const env={...s.env,HASH_KEY:undefined};
      const r=await createRequestsWorker(s.deps).fetch(new Request('https://r.test/v1/service-requests',{method:'POST',headers:{Origin:site,'Content-Type':'application/json'},body:JSON.stringify(staying())}),env);
      assert.equal(r.status,503);
      await db.prepare("UPDATE service_requests SET created_at='2025-11-01T00:00:00.000Z' WHERE guest_email='ana@example.com'").run();
      await retryAndPurge(s.env,s.deps);assert.equal((await rows(db)).some(x=>x.guest_email==='ana@example.com'),false);
    });
  }finally{await mf.dispose();}
});
