import {afterAll,beforeAll,expect,it} from "vitest";
import {randomUUID} from "node:crypto";
import {seedDemo} from "../src/server/seed";
import {closeDb,getDb} from "../src/server/db";
import {principalFor} from "../src/server/service";
import {createDocumentFolder} from "../src/server/documents";
import {getSafetyWeekSummary} from "../src/server/safety-week-summary";
import {initialTrackingColumns} from "../src/lib/tracking-sheet";
import type {Principal} from "../src/server/policy";
import * as s from "../src/server/schema";

let owner:Principal;
beforeAll(async()=>{
 process.env.DEMO_MODE="true";process.env.PGLITE_DATA_DIR="memory://";delete process.env.DATABASE_URL;delete process.env.VERCEL;
 process.env.BETTER_AUTH_URL="http://localhost:3000";process.env.BETTER_AUTH_SECRET="safe-summary-isolated-test-only-123456789";process.env.DEMO_PASSWORD="isolated-password-12345";process.env.DEMO_EMAIL="demo@samgad.example";
 await seedDemo();const users=await(await getDb()).select().from(s.user);
 const user=users.find(u=>u.email==="demo@samgad.example")!;
 owner=await principalFor(user.id,user.name);
},60000);
afterAll(closeDb);

it("uses the selected week and exact predecessor, counts distinct saved weeks, and obeys document scope",async()=>{
 const folder=await createDocumentFolder(owner,{name:"מעקבי בטיחות",parent:"trackers",section:"library",clientRequestId:randomUUID()});
 const db=await getDb();
 async function add(num:number,date:string,status:string,{folderId=folder.id,archived=false,suffix="",body}:{
   folderId?:string;archived?:boolean;suffix?:string;body?:string
 }={}){
  const id=randomUUID();
  await db.insert(s.documentEntries).values({
   id,folderId,archived,organizationId:owner.organizationId,creatorId:owner.userId,
   title:`מעקב בטיחות שבוע ${num}${suffix}`,createdAt:new Date(date),
   body:body??JSON.stringify({kind:"tracking-table-v1",columns:initialTrackingColumns,rows:[{"company-a":"שם סינתטי","company-a:status":status}]})
  });
  return id;
 }
 await add(43,"2026-10-22","x");
 await add(44,"2026-10-29","x");
 await add(45,"2026-11-05","v");
 await add(46,"2026-11-12","x");
 await add(46,"2026-11-12","x",{body:"מסמך לא קשור"});
 await add(46,"2026-11-12","x",{archived:true});
 await add(46,"2026-11-12","x",{folderId:"trackers"});
 await add(46,"2025-11-13","x");
 const selected=await add(47,"2026-11-19","x");
 await add(47,"2026-11-20","x",{suffix:" ."});
 await add(48,"2026-11-26","x");
 const groups=(misses:number)=>[{columnId:"company-a",company:"א׳",people:[{name:"שם סינתטי",misses}]}];
 expect(await getSafetyWeekSummary(owner,selected)).toEqual({state:"ready",consecutive:{groups:groups(2)},
   cumulative:{groups:groups(4),weekCount:5,ambiguousWeeks:0,year:2026}});
 expect(await getSafetyWeekSummary({...owner,organizationId:"other-org"},selected)).toEqual({state:"unavailable"});
 expect(await getSafetyWeekSummary({...owner,role:"admin"},selected)).toEqual({state:"unavailable"});
 await add(46,"2026-11-13","v",{suffix:" ."});
 expect(await getSafetyWeekSummary(owner,selected)).toEqual({state:"ready",consecutive:{missingWeek:{week:46,year:2026}},
   cumulative:{groups:groups(3),weekCount:4,ambiguousWeeks:1,year:2026}});
});
