import type { MeetingReport } from './meeting-report';

const W=1600,H=900;
const bg='#101216',fg='#f6f6f3',muted='#c2c9d4',accent='#ff963f',gold='#ffd481';
const statusText={late:'חריגה',open:'פתוחות',approval:'לאישור'};
const paginate=<T>(a:T[], size:number)=>Array.from({length:Math.ceil(a.length/size)},(_,i)=>a.slice(i*size,(i+1)*size));
function dateLabel(iso:string|null) {
  return iso ? iso.slice(0,10).split('-').reverse().join('.') : 'ללא תג״ב';
}

export async function createMeetingPdf(report:MeetingReport):Promise<Blob> {
  const canvas=document.createElement('canvas');
  canvas.width=W;canvas.height=H;
  const context=canvas.getContext('2d'); if (!context) throw Error('לא ניתן ליצור PDF במכשיר הזה');
  const ctx=context;
  const bitmaps:Uint8Array<ArrayBuffer>[]=[];
  const date=new Intl.DateTimeFormat('he-IL',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Jerusalem'}).format(new Date(report.generatedAt));
  function text(x:number,y:number,s:string,size=30, color=fg,bold=false,align:CanvasTextAlign='right',max?:number) {
    ctx.direction='rtl';ctx.textBaseline='top';ctx.textAlign=align;
    ctx.fillStyle=color;ctx.font=`${bold?700:400} ${size}px Arial, sans-serif`;
    if(max) ctx.fillText(s,x,y,max); else ctx.fillText(s,x,y);
  }
  function rect(x:number,y:number,w:number,h:number,color:string) {ctx.fillStyle=color;ctx.fillRect(x,y,w,h);}
  function start(title:string,sub:string) {
    rect(0,0,W,H,bg);rect(0,0,W,8,accent);
    text(1518,50,'סמג״ד המחץ',29,accent,true);text(1518,106,title,62,fg,true);
    text(1518,193,sub,27,muted);rect(82,251,1436,2,'#444b54');
    rect(82,820,1436,2,'#444b54');
    text(1518,848,date,23,muted);text(82,848,`שקף ${bitmaps.length+1}`,23,muted,false,'left');
  }
  async function save() {
    const jpeg=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('יצירת השקף נכשלה')),'image/jpeg',0.93));
    bitmaps.push(new Uint8Array(await jpeg.arrayBuffer()));
  }
  const roles=[...report.roles].sort((a,b)=>b.late-a.late||b.approval-a.approval||a.role.localeCompare(b.role,'he'));
  start('סטטוס משימות לישיבת סגנים','תמונת מצב לפי אחראי');
  const cards=[['late','בחריגה מהתג״ב',accent],['approval','ממתינות לאישור',gold],['open','פתוחות ללא חריגה',fg]] as const;
  cards.forEach(([key,label,color],i)=>{
    const x=1518-488*i;
    rect(x-444,277,444,147,'#1b2028');
    text(x-28,288,String(report.totals[key]),69,color,true);
    text(x-28,375,label,29,fg,true,'right',392);
  });
  text(1518,465,'חלוקה לפי אחראי',38,fg,true);
  if(!roles.length) text(1518,555,'אין משימות פתוחות לתצוגה',30,muted);
  else {
    const headings=[{s:'אחראי',x:1492},{s:'בחריגה',x:1000},{s:'פתוחות ללא חריגה',x:610},{s:'ממתינות לאישור',x:255}];
    headings.forEach(h=>text(h.x,529,h.s,25,accent,true));
    roles.slice(0,4).forEach((r,i)=>{
      const y=575+i*47;
      if(i%2===0) rect(82,y-4,1436,44,'#1b2028');
      text(1492,y,r.role,28,fg,true);
      text(1000,y,String(r.late),28,accent,true);
      text(610,y,String(r.open),28);
      text(255,y,String(r.approval),28,gold);
    });
    if(roles.length>4) text(1518,778,'המשך החלוקה לפי אחראי בשקף הבא',23,muted);
  }
  await save();

  function tabular(headers:{s:string;x:number;align?:CanvasTextAlign}[],rows:{s:string;x:number;color?:string;align?:CanvasTextAlign;max?:number}[][]){
    headers.forEach(h=>text(h.x,295,h.s,25,accent,true,h.align));
    rows.forEach((cells,i)=>{
      const y=343+i*56;
      if(i%2===0)rect(82,y-6,1436,53,'#1b2028');
      cells.forEach(c=>text(c.x,y,c.s,27,c.color??fg,false,c.align,c.max));
    });
  }
  for(const page of paginate(roles.slice(4),8)){
    start('סטטוס לפי אחראי','המשך החלוקה לפי אחראי');
    const headers=[{s:'אחראי',x:1492},{s:'בחריגה',x:1000},{s:'פתוחות ללא חריגה',x:610},{s:'ממתינות לאישור',x:255}];
    tabular(headers,page.map(r=>[
      {s:r.role,x:1492},{s:String(r.late),x:1000,color:accent},{s:String(r.open),x:610},{s:String(r.approval),x:255,color:gold},
    ]));
    await save();
  }
  const lateRows=report.rows.filter(r=>r.action==='late').sort((a,b)=>b.lateDays-a.lateDays||(a.due??'9999').localeCompare(b.due??'9999')||a.title.localeCompare(b.title,'he'));
  start('משך החריגות','התפלגות ימי איחור מהתג״ב בכלל המשימות');
  text(1518,285,String(report.totals.late),94,accent,true);
  text(1518,390,'משימות באיחור',32,fg,true);
  const bands=report.lateBands ?? {week1:0,week2:0,week3:0,longer:0,unknown:report.totals.late};
  const bandCards=[['week1','1–7 ימים'],['week2','8–14 ימים'],['week3','15–21 ימים'],['longer','22 ימים ומעלה']] as const;
  bandCards.forEach(([key,label],i)=>{
    const right=1518-364*i;
    rect(right-340,475,340,190,'#1b2028');
    text(right-26,493,String(bands[key]),62,accent,true);
    text(right-26,585,label,29,fg,true,'right',290);
  });
  if(bands.unknown)text(1518,699,`ל־${bands.unknown} משימות אין תאריך יעד תקין לחישוב`,26,muted);
  text(1518,761,`פירוט מנהלתי מזוהה: ${lateRows.length} מתוך ${report.totals.late} משימות בחריגה`,25,muted);
  await save();
  for(const page of paginate(lateRows,8)){
    start('משימות באיחור','פירוט חריגות מנהלתיות לפי ימי איחור מהתג״ב');
    tabular([{s:'משימה',x:1492},{s:'אחראים',x:825},{s:'תג״ב',x:440},{s:'ימי איחור',x:220}],page.map(r=>[
      {s:r.title,x:1492,max:635},{s:r.roles.join(' · ')||'ללא שיוך',x:825,max:355},
      {s:dateLabel(r.due),x:440,max:175},{s:r.due&&r.lateDays>0?String(r.lateDays):'—',x:220,color:accent,max:138},
    ]));
    if(lateRows.length<report.totals.late) text(1518,794,'הפירוט כולל משימות מנהלתיות מזוהות בלבד; הסיכום כולל את כלל המשימות.',22,muted);
    await save();
  }
  for(const action of ['open','approval'] as const) for(const page of paginate(report.rows.filter(r=>r.action===action),8)){
    start(action==='approval'?'משימות שממתינות לאישור':'משימות פתוחות','לפי תאריך היעד באפליקציה');
    tabular([{s:'משימה',x:1492},{s:'אחראים',x:935},{s:'תג״ב',x:555},{s:'ימים מיצירה',x:365},{s:'סטטוס',x:187}],
      page.map(r=>[{s:r.title,x:1492,max:527},{s:r.roles.join(' · ')||'ללא שיוך',x:935,max:358},
        {s:dateLabel(r.due),x:555,max:168},{s:r.ageDays===null?'—':String(r.ageDays),x:365},{s:r.blocked?'חסומה':statusText[r.action],x:188,color:gold,max:110}]));
    text(1518,794,'ימים מיצירה: לפי תאריך פתיחת המשימה, לא לפי מועד השיוך לאחראי.',21,muted);
    await save();
  }
  return jpegSlidesPdf(bitmaps);
}

// PDF 1.4, one JPEG per 16:9 page. ASCII structure and byte-counted xref;
// no image or task metadata, remote renderer, or additional font downloads.
export function jpegSlidesPdf(images:Uint8Array<ArrayBuffer>[]):Blob {
  if(!images.length)throw Error('אין שקפים ליצירה');
  const parts:BlobPart[]=[];const offsets=[0];let offset=0; const encode=new TextEncoder();
  const raw=(data:Uint8Array<ArrayBuffer>)=>{parts.push(data);offset+=data.byteLength;};
  const ascii=(s:string)=>raw(encode.encode(s));
  function object(n:number,write:()=>void){
    offsets[n]=offset;ascii(`${n} 0 obj\n`);write();ascii('\nendobj\n');
  }
  ascii('%PDF-1.4\n');
  object(1,()=>ascii('<< /Type /Catalog /Pages 2 0 R >>'));
  object(2,()=>ascii(`<< /Type /Pages /Count ${images.length} /Kids [${images.map((_,i)=>`${3+i*3} 0 R`).join(' ')}] >>`));
  images.forEach((image,i)=>{
    const page=3+i*3;
    object(page,()=>ascii(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 960 540] /Resources << /XObject << /Im ${page+2} 0 R >> >> /Contents ${page+1} 0 R >>`));
    const stream='q\n960 0 0 540 0 0 cm\n/Im Do\nQ\n';
    object(page+1,()=>ascii(`<< /Length ${stream.length} >>\nstream\n${stream}endstream`));
    object(page+2,()=>{ascii(`<< /Type /XObject /Subtype /Image /Width ${W} /Height ${H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>\nstream\n`);raw(image);ascii('\nendstream');});
  });
  const xref=offset;
  ascii(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for(const byte of offsets.slice(1))ascii(`${String(byte).padStart(10,'0')} 00000 n \n`);
  ascii(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts,{type:'application/pdf'});
}
