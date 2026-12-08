import type { Locale } from '../../../../../packages/contracts/src/models.js';

export type RequestItemInput = { id:string; revisionId:string; optionId:string; date:string; travelers:number };
export type ServiceRequestInput = {
  locale:Locale;
  guest:{ name:string; email:string; phone:string };
  stayingWithUs:boolean;
  propertySlug:string|null; stayFrom:string|null; stayTo:string|null;
  serviceFrom:string|null; serviceTo:string|null; address:string|null;
  notes:string; turnstileToken:string; honeypot:string; privacyVersion:string;
  items:RequestItemInput[];
};
export type PricedLine = {
  serviceId:string; revisionId:string; optionId:string; slug:string;
  title:Record<Locale,string>; option:Record<Locale,string>;
  date:string; travelers:number; venue:'in_property'|'off_property'|null;
  status:'priced'|'quote';
  kind:'fixed'|'from'|'quote'; unit:'person'|'group'|'service'|'dinner'|null; currency:string|null;
  discountPercent:number|null; unitMinor:number|null; quantity:number; totalMinor:number|null;
};
export type RequestTotals = { status:'priced'|'partial'|'pending'; currency:string|null; subtotalMinor:number|null; isMinimum:boolean; unpriced:number };
// What is stored in D1 and what the PDF and emails are rendered from (no live catalog needed on retry).
export type StoredRequest = {
  id:string; code:string; createdAt:string; locale:Locale;
  guest:{ name:string; email:string; phone:string };
  stayingWithUs:boolean; property:{ slug:string; name:string }|null;
  stayFrom:string|null; stayTo:string|null; serviceFrom:string|null; serviceTo:string|null; address:string|null;
  notes:string; lines:PricedLine[]; totals:RequestTotals;
  privacyVersion:string;
};
