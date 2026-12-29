import {afterAll, beforeAll, expect, it, vi} from "vitest";
import {and, eq, inArray} from "drizzle-orm";
import {closeDb, getDb} from "@/server/db";
import {seedDemo} from "@/server/seed";
import {principalFor} from "@/server/service";
import {completeRhythm, getRhythm} from "@/server/rhythm";
import {localDate, type Principal} from "@/server/policy";
import {addDays} from "@/lib/rhythm";
import * as schema from "@/server/schema";

let owner:Principal, recipient:string;
beforeAll(async()=>{
  process.env.DEMO_MODE="true";
  process.env.PGLITE_DATA_DIR="memory://";
  process.env.BETTER_AUTH_URL="http://localhost:3000";
  process.env.BETTER_AUTH_SECRET="isolated-test-secret-for-large-refresh-123456789";
  process.env.DEMO_PASSWORD="isolated-test-password-123456";
  process.env.DEMO_EMAIL="demo@samgad.example";
  delete process.env.DATABASE_URL;
  delete process.env.VERCEL;
  delete process.env.RESEND_API_KEY;
  await seedDemo();
  const users=await (await getDb()).select().from(schema.user);
  const manager=users.find(u=>u.email==="demo@samgad.example")!;
  owner=await principalFor(manager.id,manager.name);
  recipient=users.find(u=>u.email==="company.a@samgad.example")!.id;
},60000);
afterAll(async()=>closeDb());

it("bounds read round trips on a warm 75-item list after approving a recurring task",async()=>{
  const db=await getDb();
  const today=localDate();
  const yesterday=addDays(today,-1);
  const stamp=today+"T08:00:00.000Z";
  const ids=Array.from({length:75},(_,i)=>"batch-test-"+i);
  const occurrenceIds=ids.map(id=>"row-"+id);
  await db.insert(schema.rhythmItems).values(ids.map(id=>({
    id,organizationId:owner.organizationId,creatorId:owner.userId,title:"משימת דוגמה",
    frequency:"daily",completionMode:"individual",startDate:today,endDate:today,assigneeIds:[recipient],
  })));
  await db.insert(schema.rhythmOccurrences).values(ids.map((itemId,i)=>({
    id:occurrenceIds[i],itemId,dueDate:today,scheduledDate:today,
    reports:i<2?{[recipient]:stamp}:{},urgent:i!==1,
  })));
  await db.insert(schema.rhythmMail).values(occurrenceIds.map((occurrenceId,i)=>({
    id:"assigned-"+occurrenceId,occurrenceId,recipientId:recipient,kind:"assigned",
    sentAt:new Date((i<2?yesterday:today)+"T09:00:00.000Z"),
  })));
  await getRhythm(owner); // Warm scheduler/template and make the eligible reminder.
  const started=performance.now();
  const first=await completeRhythm(owner,occurrenceIds[0],{version:1,recipientId:recipient,done:true,review:"approve"});
  const patchDone=performance.now();
  expect(first.completions[recipient]).toBe(stamp);
  expect(first.version).toBe(2);
  const select=vi.spyOn(db,"select");
  let data:Awaited<ReturnType<typeof getRhythm>>;
  let selects:number;
  try {
    data=await getRhythm(owner);
    selects=select.mock.calls.length;
  } finally { select.mockRestore(); }
  const listDone=performance.now();
  if(process.env.MEASURE_SYNTHETIC_RHYTHM==="1") console.log({selects,patchMs:Math.round(patchDone-started),refreshMs:Math.round(listDone-patchDone)});
  const ownRows=data.occurrences.filter(row=>occurrenceIds.includes(row.id));
  expect(ownRows).toHaveLength(75);
  expect(ownRows.find(row=>row.id===occurrenceIds[0])).toMatchObject({done:true,urgent:false,version:2});
  expect(ownRows.find(row=>row.id===occurrenceIds[1])).toMatchObject({done:false,urgent:true,reports:{[recipient]:stamp}});
  await completeRhythm(owner,occurrenceIds[1],{version:1,recipientId:recipient,done:true,review:"approve"});
  const reminders=await db.select().from(schema.rhythmMail).where(and(
    eq(schema.rhythmMail.kind,"deadline"),inArray(schema.rhythmMail.occurrenceId,occurrenceIds),
  ));
  expect(reminders.map(m=>m.occurrenceId).sort()).toEqual(occurrenceIds.slice(0,2).sort());
  expect(selects).toBeLessThanOrEqual(32);
},30000);
