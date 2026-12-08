import { ApiFailure } from '../catalog/errors.js';
import { costaRicaDay } from '../../../../../packages/contracts/src/public.js';
import type { RequestItemInput, ServiceRequestInput } from './types.js';
import { PRIVACY_VERSION } from './format.js';

const MAX_DAYS_AHEAD=548; // about 18 months
const MAX_RANGE_DAYS=90;
const keys=['locale','guest','stayingWithUs','propertySlug','stayFrom','stayTo','serviceFrom','serviceTo','address','notes','privacyAccepted','privacyVersion','turnstileToken','website','items'];
const fail=(code='invalid_request'):never=>{throw new ApiFailure(422,code);};
const isObject=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
// Removes control characters (keeps line breaks only where allowed) and trims.
export function clean(value:unknown,max:number,{required=true,multiline=false,min=1}={}):string{
  if(value===undefined||value===null||value===''){if(required)fail();return '';}
  if(typeof value!=='string')fail();
  // Control characters (and line breaks unless multiline) become spaces.
  const text=[...(value as string).normalize('NFC')].map(c=>{const code=c.codePointAt(0)!;return (code<32&&!(multiline&&code===10))||code===127||code===0x2028||code===0x2029?' ':c;}).join('').replace(/[ \t]+/g,' ').trim();
  if(required&&text.length<min)fail();
  if(text.length>max)fail();
  return text;
}
const day=(value:unknown):string=>{
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))fail('invalid_date');
  const parsed=new Date(`${value as string}T00:00:00Z`);
  if(!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==value)fail('invalid_date');
  return value as string;
};
const addDays=(value:string,days:number)=>new Date(Date.parse(`${value}T00:00:00Z`)+days*86400000).toISOString().slice(0,10);
function futureDay(value:unknown,today:string):string{
  const d=day(value);if(d<today||d>addDays(today,MAX_DAYS_AHEAD))fail('date_out_of_range');return d;
}
function item(value:unknown):RequestItemInput{
  if(!isObject(value)||Object.keys(value).some(k=>!['id','revisionId','optionId','date','travelers'].includes(k)))fail();
  const row=value as Record<string,unknown>;
  for(const k of ['id','revisionId','optionId'])if(typeof row[k]!=='string'||!/^[A-Za-z0-9_-]{1,96}$/.test(row[k] as string))fail();
  if(!Number.isInteger(row.travelers)||(row.travelers as number)<1||(row.travelers as number)>99)fail();
  if(row.date!==''&&row.date!==undefined&&typeof row.date!=='string')fail();
  return {id:row.id as string,revisionId:row.revisionId as string,optionId:row.optionId as string,date:(row.date as string|undefined)??'',travelers:row.travelers as number};
}
export function parseServiceRequest(value:unknown,now:Date=new Date()):ServiceRequestInput{
  if(!isObject(value)||Object.keys(value).some(k=>!keys.includes(k)))fail();
  const v=value as Record<string,unknown>;
  if(v.locale!=='es'&&v.locale!=='en')fail();
  if(v.privacyAccepted!==true)fail('privacy_required');
  // Consent is only valid for the notice the person actually saw.
  if(v.privacyVersion!==PRIVACY_VERSION)throw new ApiFailure(409,'privacy_outdated');
  if(typeof v.stayingWithUs!=='boolean')fail();
  if(!isObject(v.guest)||Object.keys(v.guest).some(k=>!['name','email','phone'].includes(k)))fail();
  const g=v.guest as Record<string,unknown>;
  const name=clean(g.name,80,{min:2});
  const email=clean(g.email,254).toLowerCase();
  if(!/^[^\s@<>()",;:\\[\]]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(email))fail('invalid_email');
  const phone=clean(g.phone,24);
  if(!/^\+?[0-9 ()-]+$/.test(phone)||phone.replace(/\D/g,'').length<7||phone.replace(/\D/g,'').length>15)fail('invalid_phone');
  const today=costaRicaDay(now);
  let propertySlug:string|null=null,stayFrom:string|null=null,stayTo:string|null=null,serviceFrom:string|null=null,serviceTo:string|null=null,address:string|null=null;
  if(v.stayingWithUs){
    if(typeof v.propertySlug!=='string'||!/^[a-z0-9-]{2,60}$/.test(v.propertySlug))fail('property_required');
    propertySlug=v.propertySlug as string;
    stayFrom=futureDay(v.stayFrom,addDays(today,-60));stayTo=day(v.stayTo);
    if(stayTo<=stayFrom||stayTo<today||stayTo>addDays(stayFrom,MAX_RANGE_DAYS))fail('invalid_stay');
  }else{
    serviceFrom=futureDay(v.serviceFrom,today);serviceTo=futureDay(v.serviceTo,today);
    if(serviceTo<serviceFrom||serviceTo>addDays(serviceFrom,MAX_RANGE_DAYS))fail('invalid_range');
    address=clean(v.address,300,{required:false,multiline:true,min:5})||null;
  }
  const notes=clean(v.notes,1000,{required:false,multiline:true});
  const turnstileToken=typeof v.turnstileToken==='string'&&v.turnstileToken.length>0&&v.turnstileToken.length<=2048?v.turnstileToken:fail('turnstile_required');
  const honeypot=typeof v.website==='string'?v.website:'';
  if(!Array.isArray(v.items)||v.items.length<1||v.items.length>20)fail('invalid_items');
  const from=stayFrom??serviceFrom!,to=stayTo??serviceTo!;
  const items=(v.items as unknown[]).map(item);
  for(const row of items)if(row.date!==''){const d=day(row.date);if(d<today||d<from||d>to)fail('item_date_out_of_range');}
  return {locale:v.locale as 'es'|'en',guest:{name,email,phone},stayingWithUs:v.stayingWithUs as boolean,propertySlug,stayFrom,stayTo,serviceFrom,serviceTo,address,notes,turnstileToken,honeypot,privacyVersion:PRIVACY_VERSION,items};
}
