import {and,eq,gte,inArray,like,lte} from "drizzle-orm";
import {getDb} from "./db";
import {documentScope,getDocumentFolders} from "./documents";
import {documentEntries as docs} from "./schema";
import type {Principal} from "./policy";
import {isSafetyWeek,safetyWeekStart,priorSafetyWeek,safetyWeekLabel,parseSafetySheet,summarizeSafetyMisses,type SafetySummary,type SafetyGroup} from "../lib/safety-week-summary";
import type {TrackingSheet} from "../lib/tracking-sheet";

export async function getSafetyWeekSummary(principal:Principal,id:string):Promise<SafetySummary>{
  const db=await getDb();
  const scope=and(documentScope(principal),eq(docs.archived,false));
  const [selected]=await db.select({folderId:docs.folderId,title:docs.title,createdAt:docs.createdAt,body:docs.body})
    .from(docs).where(and(scope,eq(docs.id,id))).limit(1);
  if(!selected)return {state:"unavailable"};
  const folders=await getDocumentFolders(principal);
  const folder=folders.find(f=>f.id===selected.folderId);
  if(!folder||folder.parent!=="trackers"||!isSafetyWeek(folder.name,selected.title))return {state:"unavailable"};
  const start=safetyWeekStart(selected.title,selected.createdAt);
  const current=parseSafetySheet(selected.body);
  if(start===null||!current)return {state:"unavailable"};
  const {year}=safetyWeekLabel(start);
  const prior=priorSafetyWeek(start);
  const sameFolder=and(scope,eq(docs.folderId,selected.folderId));
  const metadata=await db.select({id:docs.id,title:docs.title,createdAt:docs.createdAt,version:docs.version})
    .from(docs).where(and(sameFolder,like(docs.title,"מעקב בטיחות שבוע%"),
      gte(docs.createdAt,new Date(Date.UTC(year-1,5,1))),lte(docs.createdAt,new Date(Date.UTC(year+1,6,1)))));
  const dates=new Map<string,number>();
  for(const doc of metadata){
    const date=safetyWeekStart(doc.title,doc.createdAt);
    if(date!==null&&date<start&&(date===prior||safetyWeekLabel(date).year===year))dates.set(doc.id,date);
  }
  const rows=dates.size?await db.select({id:docs.id,body:docs.body,version:docs.version}).from(docs)
    .where(and(sameFolder,inArray(docs.id,[...dates.keys()]))):[];
  const originals=new Map(metadata.map(doc=>[doc.id,doc.version]));
  const changed=new Set(dates.values());
  const seen=new Map<number,TrackingSheet[]>();
  const inconsistencies=new Set<number>();
  for(const row of rows){
    const date=dates.get(row.id)!;
    if(row.version!==originals.get(row.id)){inconsistencies.add(date);continue;}
    const sheet=parseSafetySheet(row.body);
    if(sheet){const group=seen.get(date)??[];group.push(sheet);seen.set(date,group);}
  }
  const rowIds=new Set(rows.map(row=>row.id));
  for(const [id,date] of dates)if(!rowIds.has(id))inconsistencies.add(date);
  const history=new Map<number,TrackingSheet>();
  let ambiguousWeeks=0;
  for(const date of changed){
    const sheets=seen.get(date)??[];
    const ambiguous=inconsistencies.has(date)||sheets.length>1;
    if(!ambiguous&&sheets.length===1)history.set(date,sheets[0]);
    if(ambiguous&&safetyWeekLabel(date).year===year)ambiguousWeeks++;
  }
  // For the displayed week, use the exact open table. Do not fold duplicate
  // copies of it into either statistic.
  const weeks=[current,...[...history].filter(([date])=>safetyWeekLabel(date).year===year).map(([,sheet])=>sheet)];
  const last=history.get(prior);
  const consecutive: {groups:SafetyGroup[]}|{missingWeek:ReturnType<typeof safetyWeekLabel>} = last?
    {groups:summarizeSafetyMisses(current,[current,last],2,true)}:{missingWeek:safetyWeekLabel(prior)};
  return {state:"ready",consecutive,cumulative:{groups:summarizeSafetyMisses(current,weeks,3),weekCount:weeks.length,ambiguousWeeks,year}};
}
