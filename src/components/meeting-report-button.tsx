'use client';

import {useEffect, useRef, useState} from 'react';
import {FileDown} from 'lucide-react';
import type {MeetingReport} from '@/lib/meeting-report';

export function MeetingReportButton() {
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [file,setFile]=useState<{url:string;name:string}>();
  const pending=useRef<AbortController|null>(null);
  const saved=useRef<string|null>(null);
  useEffect(()=>()=>{pending.current?.abort();if(saved.current)URL.revokeObjectURL(saved.current);},[]);
  async function download(){
    if(pending.current)return;
    const request=new AbortController();pending.current=request;
    setError('');setBusy(true);
    if(saved.current){URL.revokeObjectURL(saved.current);saved.current=null;setFile(undefined);}
    try {
      const response=await fetch('/api/meeting-report',{cache:'no-store',signal:request.signal});
      if(!response.ok)throw Error(response.status===401?'יש להתחבר מחדש כדי להפיק את הדו״ח':response.status===403?'הדו״ח זמין לבעל סביבת העבודה בלבד':'לא ניתן להפיק את הדו״ח כרגע');
      const report=await response.json() as MeetingReport;
      const {createMeetingPdf}=await import('@/lib/meeting-report-pdf');
      const blob=await createMeetingPdf(report);
      if(request.signal.aborted)return;
      const url=URL.createObjectURL(blob);
      const name=`דו״ח-משימות-${report.today}.pdf`;
      saved.current=url;setFile({url,name});
      const link=document.createElement('a');link.href=url;link.download=name;
      document.body.append(link);link.click();link.remove();
    } catch (cause) {
      if(!request.signal.aborted)setError(cause instanceof Error && cause.message.startsWith('יש להתחבר')?cause.message:'לא ניתן להפיק את הדו״ח. בדקו חיבור לאינטרנט ונסו שוב.');
    } finally {
      if(!request.signal.aborted){pending.current=null;setBusy(false);}
    }
  }
  return <section className="panel" aria-label="דו״ח משימות לישיבת סגנים">
    <button className="button secondary" type="button" disabled={busy} onClick={()=>void download()}>
      <FileDown size={17} aria-hidden="true"/>{busy?'מכין PDF…':'הפק דו״ח לישיבת סגנים'}
    </button>
    {file&&<p role="status"><a href={file.url} download={file.name}>הורד שוב את ה־PDF</a></p>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
