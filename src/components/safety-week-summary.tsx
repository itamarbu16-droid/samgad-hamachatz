"use client";
import {useEffect,useState} from "react";
import {apiFetch} from "@/lib/offline";
import type {SafetyGroup,SafetySummary} from "@/lib/safety-week-summary";

function Groups({groups,counts=false}:{groups:SafetyGroup[];counts?:boolean}){
  return <div className="safety-week-groups">{groups.map(group=><div key={group.columnId}>
    <h4>{group.company} <span>({group.people.length})</span></h4>
    <ul>{group.people.map(person=><li key={person.name}>{person.name}{counts&&<> · {person.misses} החמצות</>}</li>)}</ul>
  </div>)}</div>;
}

export default function SafetyWeekSummary({id,revision}:{id:string;revision:string}){
  const [attempt,setAttempt]=useState(0);
  const key=JSON.stringify([id,revision,attempt]);
  const [result,setResult]=useState<{key:string;data:SafetySummary|"error"}>();
  useEffect(()=>{
    let active=true;
    apiFetch(`/api/documents/${encodeURIComponent(id)}/safety-summary`,{cache:"no-store"})
      .then(async response=>{
        if(!response.ok)throw Error("summary");
        const data:SafetySummary=await response.json();
        if(active)setResult({key,data});
      }).catch(()=>{if(active)setResult({key,data:"error"});});
    return ()=>{active=false;};
  },[id,key]);
  const data=result?.key===key?result.data:undefined;
  return <section className="safety-week-summary" aria-label="סיכום חריגות שעת בטיחות">
    <h3>סיכום שעת בטיחות לפי פלוגה</h3>
    {!data?<p role="status">טוען סיכום…</p>
      :data==="error"?<p>הסיכום לא נטען. <button className="button secondary" type="button" onClick={()=>setAttempt(n=>n+1)}>טעינה מחדש</button></p>
      :data.state==="unavailable"?<p>לא ניתן לזהות את השבוע של הטבלה הזאת.</p>
      :<>
        <section aria-label="שבועיים ברצף">
          <h4>שבועיים ברצף</h4>
          {"missingWeek" in data.consecutive?
            <p>אין טבלה אחת ברורה לשבוע {data.consecutive.missingWeek.week}/{data.consecutive.missingWeek.year}. אי אפשר לקבוע רצף.</p>:
            data.consecutive.groups.length?<Groups groups={data.consecutive.groups}/>:<p>אין שמות שסומנו ✗ בשני השבועות.</p>}
        </section>
        <section aria-label="החמצות מצטברות">
          <h4>3 החמצות ומעלה ב־{data.cumulative.year}</h4>
          {data.cumulative.groups.length?<Groups groups={data.cumulative.groups} counts/>:
            <p>{data.cumulative.weekCount<3?"יש פחות מ־3 שבועות זמינים לסיכום.":"לא נמצאו חריגים בשבועות שנכללו."}</p>}
          <small>נבדקו {data.cumulative.weekCount} טבלאות שמורות עד השבוע הזה{data.cumulative.ambiguousWeeks>0?`; ${data.cumulative.ambiguousWeeks} שבועות לא נכללו בגלל עותקים או שינויים.`:"."}</small>
        </section>
        <small>לפי רשימת השבוע והסימונים שנשמרו. תא ריק לא נספר.</small>
      </>}
  </section>;
}
