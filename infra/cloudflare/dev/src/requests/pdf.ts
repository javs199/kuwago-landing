import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { StoredRequest } from './types.js';
import { CONTROLLER, NOT_BOOKING, PRICE_NOTE, dateText, linePrice, totalText } from './format.js';

const PURPLE=rgb(0x20/255,0,0x37/255);const GOLD=rgb(0xD1/255,0xAD/255,0x66/255);const DARK_GOLD=rgb(0x8F/255,0x69/255,0x1F/255);
const INK=rgb(0.13,0.1,0.16);const MUTED=rgb(0.38,0.34,0.42);const LINE=rgb(0.86,0.83,0.89);const BAND=rgb(0xF8/255,0xF6/255,0xFA/255);
const W=595.28,H=841.89,M=48;

// Internal document for the Kuwago team, always in Spanish. Standard fonts only (WinAnsi): unsupported characters become "?".
export async function renderRequestPdf(request:StoredRequest):Promise<Uint8Array>{
  const doc=await PDFDocument.create();
  doc.setTitle(`Solicitud ${request.code}`);doc.setAuthor('Grupo Kuwago');doc.setCreator('Kuwago Concierge');doc.setProducer('Kuwago');
  doc.setCreationDate(new Date(request.createdAt));doc.setModificationDate(new Date(request.createdAt));
  const regular=await doc.embedFont(StandardFonts.Helvetica);const bold=await doc.embedFont(StandardFonts.HelveticaBold);const brand=await doc.embedFont(StandardFonts.TimesRomanBold);
  const supported=new Set(regular.getCharacterSet());
  const safe=(text:string)=>[...text.normalize('NFC')].map(c=>c==='\n'?c:supported.has(c.codePointAt(0)!)?c:c===' '||c===' '?' ':'?').join('');
  const wrap=(text:string,font:PDFFont,size:number,width:number):string[]=>{
    const out:string[]=[];
    for(const paragraph of safe(text).split('\n')){
      let line='';
      for(const word of paragraph.split(' ')){
        const candidate=line?`${line} ${word}`:word;
        if(font.widthOfTextAtSize(candidate,size)<=width){line=candidate;continue;}
        if(line)out.push(line);
        let rest=word;
        while(font.widthOfTextAtSize(rest,size)>width){let cut=rest.length-1;while(cut>1&&font.widthOfTextAtSize(rest.slice(0,cut),size)>width)cut--;out.push(rest.slice(0,cut));rest=rest.slice(cut);}
        line=rest;
      }
      out.push(line);
    }
    return out;
  };
  let page:PDFPage=doc.addPage([W,H]);let y=H;
  const header=(first:boolean)=>{
    page.drawRectangle({x:0,y:H-(first?96:44),width:W,height:first?96:44,color:PURPLE});
    page.drawText('KUWAGO',{x:M,y:H-(first?52:28),size:first?26:14,font:brand,color:GOLD});
    page.drawText(safe(first?'Solicitud de servicios':`Solicitud ${request.code} (continuación)`),{x:first?M:M+80,y:H-(first?76:28),size:first?11:9,font:regular,color:rgb(1,1,1)});
    if(first){const code=safe(request.code);page.drawText(code,{x:W-M-bold.widthOfTextAtSize(code,14),y:H-52,size:14,font:bold,color:GOLD});
      const when=safe(new Intl.DateTimeFormat('es-CR',{dateStyle:'medium',timeStyle:'short',timeZone:'America/Costa_Rica'}).format(new Date(request.createdAt)));
      page.drawText(when,{x:W-M-regular.widthOfTextAtSize(when,9),y:H-74,size:9,font:regular,color:rgb(1,1,1)});}
    y=H-(first?96:44)-28;
  };
  const ensure=(needed:number)=>{if(y-needed<60){page=doc.addPage([W,H]);header(false);}};
  const text=(value:string,x:number,size=10,font=regular,color=INK)=>page.drawText(value,{x,y,size,font,color});
  const section=(title:string)=>{ensure(40);y-=6;text(safe(title.toUpperCase()),M,8.5,bold,DARK_GOLD);y-=6;page.drawLine({start:{x:M,y},end:{x:W-M,y},thickness:0.6,color:LINE});y-=16;};
  const field=(label:string,value:string)=>{const lines=wrap(value||'—',regular,10,W-2*M-120);ensure(lines.length*14+4);text(safe(label),M,9,bold,MUTED);for(const l of lines){text(l,M+120);y-=14;}y-=2;};
  header(true);
  text(safe(NOT_BOOKING.es),M,9,regular,MUTED);y-=22;
  section('Cliente');
  field('Nombre',request.guest.name);field('Correo',request.guest.email);field('WhatsApp',request.guest.phone);field('Idioma',request.locale==='es'?'Español':'Inglés');
  section(request.stayingWithUs?'Estadía con Kuwago':'No se hospeda con Kuwago');
  if(request.stayingWithUs){field('Propiedad',request.property?.name??request.property?.slug??'—');field('Llegada',dateText(request.stayFrom,'es'));field('Salida',dateText(request.stayTo,'es'));}
  else{field('Fechas deseadas',`${dateText(request.serviceFrom,'es')} – ${dateText(request.serviceTo,'es')}`);field('Dirección',request.address??'—');}
  if(request.notes)field('Notas',request.notes);
  section(`Servicios (${request.lines.length})`);
  const cols={service:M,date:M+238,people:M+316,price:M+356};const priceW=W-M-cols.price;
  ensure(30);page.drawRectangle({x:M-6,y:y-5,width:W-2*M+12,height:18,color:BAND});
  for(const [label,x] of [['Servicio / opción',cols.service],['Fecha',cols.date],['Pers.',cols.people],['Precio · importe',cols.price]] as const)text(label,x,8.5,bold,MUTED);
  y-=22;
  for(const line of request.lines){
    const price=linePrice(line,'es');
    const titleLines=wrap(line.title.es,bold,10,228);const optionLines=wrap(line.option.es+(line.venue==='in_property'?' · en la propiedad':line.venue==='off_property'?' · fuera de la propiedad':''),regular,9,228);
    const priceLines=line.status==='quote'?wrap(price.total,bold,9.5,priceW):[...wrap(price.unit,regular,9,priceW),...wrap(`= ${price.total}`,bold,9.5,priceW)];
    const rows=Math.max(titleLines.length+optionLines.length,priceLines.length);ensure(rows*13+12);
    const top=y;
    for(const l of titleLines){text(l,cols.service,10,bold);y-=13;}for(const l of optionLines){text(l,cols.service,9,regular,MUTED);y-=13;}
    const bottom=y;y=top;text(safe(line.date?dateText(line.date,'es'):'Sin fecha'),cols.date,9);text(String(line.travelers),cols.people+8,9);
    priceLines.forEach((l,i)=>{text(l,cols.price,i===priceLines.length-1?9.5:9,i===priceLines.length-1?bold:regular);y-=13;});
    y=Math.min(bottom,y)-6;page.drawLine({start:{x:M,y:y+4},end:{x:W-M,y:y+4},thickness:0.4,color:LINE});y-=8;
  }
  ensure(60);y-=4;
  const total=safe(totalText(request.totals,'es'));
  text('Total estimado',M,11,bold);page.drawText(total,{x:W-M-bold.widthOfTextAtSize(total,12),y,size:12,font:bold,color:PURPLE});y-=24;
  for(const l of wrap(PRICE_NOTE.es,regular,8.5,W-2*M)){ensure(12);text(l,M,8.5,regular,MUTED);y-=12;}
  y-=6;
  for(const l of wrap(`Documento confidencial con datos personales (Ley 8968). Uso exclusivo para gestionar esta solicitud con los proveedores de los servicios pedidos. Consentimiento aceptado el ${request.createdAt.slice(0,10)} (aviso ${request.privacyVersion}). Responsable: ${CONTROLLER}.`,regular,8,W-2*M)){ensure(12);text(l,M,8,regular,DARK_GOLD);y-=11;}
  const pages=doc.getPages();
  pages.forEach((p,i)=>{const label=`Grupo Kuwago · ${request.code} · ${i+1}/${pages.length}`;p.drawText(safe(label),{x:W/2-regular.widthOfTextAtSize(safe(label),7.5)/2,y:28,size:7.5,font:regular,color:MUTED});});
  return doc.save({useObjectStreams:false});
}
