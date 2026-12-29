import {openTrackingSheet, type TrackingSheet} from "./tracking-sheet";

const day = 86400000;
const week = 7 * day;
export const safetyFolderName = "מעקבי בטיחות";

function clean(value:string){
  return value.normalize("NFC").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,"").trim().replace(/\s+/g," ");
}

function firstMonday(year:number){
  const jan4=new Date(Date.UTC(year,0,4));
  return jan4.getTime()-((jan4.getUTCDay()+6)%7)*day;
}

export function isSafetyWeek(folderName:string,title:string){
  return clean(folderName)===safetyFolderName && weekNumber(title)!==null;
}

function weekNumber(title:string){
  const m=clean(title).match(/^מעקב בטיחות שבוע\s+(0?[1-9]|[1-4]\d|5[0-3])\s*\.*$/);
  return m?Number(m[1]):null;
}

// The existing titles contain an ISO week number, not a year. Anchor them
// to insertion time, never to the mutable last-edited time or today's date.
export function safetyWeekStart(title:string,createdAt:Date){
  const n=weekNumber(title);
  const reference=createdAt.getTime();
  if(n===null||!Number.isFinite(reference))return null;
  const year=createdAt.getUTCFullYear();
  const possible=[year-1,year,year+1].flatMap(y=>{
    const start=firstMonday(y)+(n-1)*week;
    return start<firstMonday(y+1)?[start]:[];
  }).sort((a,b)=>Math.abs(a-reference)-Math.abs(b-reference));
  return possible.length&&Math.abs(possible[0]-reference)<=183*day?possible[0]:null;
}

export function priorSafetyWeek(start:number){
  return start-week;
}

export function safetyWeekLabel(start:number){
  const thursday=new Date(start+3*day);
  const year=thursday.getUTCFullYear();
  return {year,week:1+(start-firstMonday(year))/week};
}

export function parseSafetySheet(body:string):TrackingSheet|null{
  try{
    const x=JSON.parse(body);
    if(x?.kind!=="tracking-table-v1"||!Array.isArray(x.columns)||!Array.isArray(x.rows)||
      x.columns.some((c:unknown)=>!c||typeof c!=="object"||!("id" in c)||typeof c.id!=="string")||
      x.rows.some((r:unknown)=>!r||typeof r!=="object"||Array.isArray(r)))return null;
    return openTrackingSheet(x);
  }catch{return null;}
}

export type SafetyGroup={company:string;columnId:string;people:{name:string;misses:number}[]};
export type SafetySummary={state:"unavailable"}|{state:"ready";
  consecutive:{groups:SafetyGroup[]}|{missingWeek:ReturnType<typeof safetyWeekLabel>};
  cumulative:{groups:SafetyGroup[];weekCount:number;ambiguousWeeks:number;year:number};
};

// A name must occur exactly once per company. Row position isn't identity,
// and an empty or duplicated cell isn't evidence of a missed session.
function marks(sheet:TrackingSheet,columnId:string){
  const found=new Map<string,{name:string;missed:boolean;unique:boolean}>();
  if(!sheet.columns.some(c=>c.id===columnId))return found;
  for(const row of sheet.rows){
    const value=row[columnId];
    if(typeof value!=="string")continue;
    const name=clean(value);
    if(!name)continue;
    const key=name.toLocaleLowerCase("he");
    const unique=!found.has(key);
    found.set(key,{name,unique,missed:unique&&row[columnId+":status"]==="x"});
  }
  return found;
}

// Display only people on the selected week's roster. Count only explicit
// misses recorded against the matching name and company in a distinct week.
export function summarizeSafetyMisses(current:TrackingSheet,weeks:readonly TrackingSheet[],minimum:number,allWeeks=false):SafetyGroup[]{
  if(!weeks.length)return [];
  return current.columns.flatMap(col=>{
    const rosters=weeks.map(sheet=>marks(sheet,col.id));
    const people=[...marks(current,col.id)].flatMap(([key,value])=>{
      if(!value.unique)return [];
      const misses=rosters.filter(rows=>rows.get(key)?.missed).length;
      return misses>=minimum&&(!allWeeks||misses===weeks.length)?[{name:value.name,misses}]:[];
    }).sort((a,b)=>b.misses-a.misses||a.name.localeCompare(b.name,"he"));
    return people.length?[{company:col.name,columnId:col.id,people}]:[];
  });
}
