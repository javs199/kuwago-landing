import { ApiFailure } from '../catalog/errors.js';
import { discountedMinor } from '../../../../../packages/contracts/src/public.js';
import type { PublicCatalog } from '../../../../../packages/contracts/src/models.js';
import type { PricedLine, RequestItemInput, RequestTotals } from './types.js';

// Same rules as the landing cart (spec 019): person x travelers; group/service/dinner x1; quote and missing prices are not summed.
// Prices always come from the published catalog, never from the browser.
export function priceItems(items:RequestItemInput[],catalog:PublicCatalog):{lines:PricedLine[];totals:RequestTotals}{
  const lines=items.map((item):PricedLine=>{
    const service=catalog.services.find(row=>row.id===item.id);
    const option=service?.options.find(row=>row.id===item.optionId);
    if(!service||!option||service.revisionId!==item.revisionId||service.source!=='published')throw new ApiFailure(409,'cart_changed');
    const base={serviceId:service.id,revisionId:service.revisionId,optionId:option.id,slug:service.slug,
      title:{es:service.translations.es.title,en:service.translations.en.title},
      option:{es:option.translations.es.name,en:option.translations.en.name},
      date:item.date,travelers:item.travelers,venue:option.venue};
    const price=option.price;
    if(!price||price.kind==='quote')return {...base,status:'quote',kind:'quote',unit:price?.unit??null,currency:price?.currency??null,discountPercent:null,unitMinor:null,quantity:1,totalMinor:null};
    const quantity=price.unit==='person'?item.travelers:1;
    const percent=service.discount?.percent??null;
    const unitMinor=percent?discountedMinor(price.amountMinor,percent):price.amountMinor;
    return {...base,status:'priced',kind:price.kind,unit:price.unit,currency:price.currency,discountPercent:percent,unitMinor,quantity,totalMinor:unitMinor*quantity};
  });
  const priced=lines.filter(line=>line.status==='priced');
  const currencies=new Set(priced.map(line=>line.currency));
  const unpriced=lines.length-priced.length;
  if(!priced.length||currencies.size>1)return {lines,totals:{status:'pending',currency:null,subtotalMinor:null,isMinimum:false,unpriced}};
  return {lines,totals:{status:unpriced?'partial':'priced',currency:priced[0]!.currency,subtotalMinor:priced.reduce((sum,line)=>sum+(line.totalMinor??0),0),isMinimum:priced.some(line=>line.kind==='from'),unpriced}};
}
