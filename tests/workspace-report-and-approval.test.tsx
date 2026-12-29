// @vitest-environment happy-dom
import React, {act} from "react";
import {createRoot, type Root} from "react-dom/client";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import Workspace from "@/components/workspace";
import type {Item, Occurrence} from "@/components/task-composer";

vi.mock("@/lib/offline",()=>({apiFetch:(...args:Parameters<typeof fetch>)=>fetch(...args),clearOffline:()=>Promise.resolve(),offlineStatus:async()=>[]}));
vi.mock("@/lib/manual-device-client",()=>({getManualDeviceState:async()=>({state:"ready",context:"synthetic"}),enableManualDevice:vi.fn(),disableManualDevice:vi.fn()}));
vi.mock("@/components/push-settings",()=>({PushAutoRestore:()=>null,PushSettings:()=>null}));

Object.assign(globalThis,{React,IS_REACT_ACT_ENVIRONMENT:true});
const today="2026-12-04";
const user={id:"owner-test",workspaceOwnerId:"owner-test",name:"מנהל לבדיקה",role:"deputy",organizationId:"fixture",permissions:{editAll:true,manageAccess:true,guest:false}};
const item:Item={id:"routine",title:"משימה לדוגמה",description:"",creatorId:user.id,assigneeIds:["recipient"],category:"task",hasDeadline:true,frequency:"daily",startDate:today,endDate:null,completionMode:"individual",important:false,manualUrgent:false,archived:false,version:1};
const report="2026-12-04T06:00:00.000Z";
const occurrence:Occurrence={id:"occurrence-test",itemId:item.id,dueDate:today,done:false,urgent:false,version:1,completions:{},reports:{recipient:report},completedAt:null,completedBy:null};
let host:HTMLDivElement,root:Root;
beforeEach(()=>{host=document.createElement("div");document.body.append(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();history.replaceState({},"","/");});
const buttons=(label:string,scope:ParentNode=host)=>Array.from(scope.querySelectorAll("button")).filter(el=>el.textContent?.trim()===label);
const click=async (button:HTMLElement)=>{await act(async()=>button.click());};

function fixture(approval=false, options:{queued?:boolean; refreshGate?:Promise<void>; second?:boolean}={}) {
  let row=occurrence;
  let patches=0;
  const fetch=vi.fn(async (url:string,init?:RequestInit)=>{
    if(init?.method==="PATCH"){
      expect(approval).toBe(true);
      expect(url).toBe("/api/rhythm/occurrences/occurrence-test");
      expect(JSON.parse(String(init.body))).toMatchObject({version:row.version,recipientId:"recipient",done:true,review:"approve"});
      patches++;
      row={...row,version:2,done:true,completions:{recipient:report},completedAt:report,completedBy:user.id};
      if(options.queued) {
        row={...row,approvalPendingSync:true};
        return Response.json({queued:true},{headers:{"X-Samgad-Queued":"1"}});
      }
      return Response.json({occurrence:row});
    }
    const path=url.split("?")[0];
    if(path==="/api/workspace")return Response.json({user,tasks:[],decisions:[],domains:[],users:[user],companies:[],activity:[],demo:true,today});
    if(path==="/api/rhythm"){
      if(patches && options.refreshGate) await options.refreshGate;
      const occurrences=approval?[row]:[];
      if(options.second) occurrences.push({...occurrence,id:"next-occurrence",dueDate:"2026-12-05"});
      return Response.json({today,month:"2026-12",items:approval?[item]:[],occurrences,groups:[],people:[user,{id:"recipient",name:"אחראי לדוגמה"}]});
    }
    if(path==="/api/deadline-requests")return Response.json([]);
    if(path==="/api/documents")return Response.json({entries:[],folders:[]});
    return Response.json({});
  });
  vi.stubGlobal("fetch",fetch);
  return {fetch,patches:()=>patches};
}

it("never leaves a report button in Library after repeated mobile navigation",async()=>{
  fixture();
  history.replaceState({},"","/?view=library");
  await act(async()=>root.render(<Workspace/>));
  const reportButtons=()=>buttons("הפק דו״ח לישיבת סגנים").length;
  expect(reportButtons()).toBe(0);
  for(let i=0;i<3;i++){
    await click(buttons("משימות כפופים",host.querySelector(".mobile-nav")!)[0]);
    expect(reportButtons()).toBe(1);
    await click(buttons("ספרייה",host.querySelector(".mobile-nav")!)[0]);
    expect(reportButtons()).toBe(0);
  }
});

it("approves a recurring report and reloads the list once without skipping the dashboard refresh",async()=>{
  const test=fixture(true);
  history.replaceState({},"","/?view=tasks&tab=all");
  await act(async()=>root.render(<Workspace/>));
  expect(buttons("אשר")).toHaveLength(1);
  test.fetch.mockClear();
  await click(buttons("אשר")[0]);
  expect(test.patches()).toBe(1);
  expect(buttons("אשר")).toHaveLength(0);
  expect(host.querySelector(".rhythm-notice")?.textContent).toContain("השינוי נשמר");
  expect(test.fetch.mock.calls.filter(([url,init])=>url.startsWith("/api/rhythm?")&&!init?.method)).toHaveLength(1);
  expect(test.fetch.mock.calls.filter(([url])=>url==="/api/workspace")).toHaveLength(1);
});


it("shows a local-only recurring approval as queued rather than confirmed",async()=>{
  const test=fixture(true,{queued:true});
  history.replaceState({},"","/?view=tasks&tab=all");
  await act(async()=>root.render(<Workspace/>));
  await click(buttons("אשר")[0]);
  expect(test.patches()).toBe(1);
  expect(host.querySelector(".rhythm-notice")?.textContent).toContain("נשמר במכשיר ונוסף לתור הסנכרון");
  await click(buttons("ארכיון משימות שבוצעו")[0]);
  expect(host.textContent).toContain("אישור ממתין לסנכרון");
});

it("acknowledges a confirmed approval before a delayed refresh finishes and protects the next tap",async()=>{
  let release!:()=>void;
  const refreshGate=new Promise<void>(resolve=>{release=resolve;});
  const test=fixture(true,{refreshGate,second:true});
  history.replaceState({},"","/?view=tasks&tab=all");
  await act(async()=>root.render(<Workspace/>));
  expect(buttons("אשר")).toHaveLength(2);
  await click(buttons("אשר")[0]);
  expect(host.querySelector(".rhythm-notice")?.textContent).toContain("השינוי נשמר");
  expect(buttons("אשר").every(btn=>btn.disabled)).toBe(true);
  expect(test.patches()).toBe(1);
  await act(async()=>release());
  expect(buttons("אשר")).toHaveLength(1);
  expect(buttons("אשר")[0].disabled).toBe(false);
});

it("renders neutral branding in the title, nav and footer even when the data source carries the demo flag",async()=>{
  fixture();
  await act(async()=>root.render(<Workspace/>));
  expect(host.querySelector(".workspace-masthead h1")?.textContent).toBe("סמג״ד המחץ");
  expect(host.querySelector(".workspace-label")?.textContent).toContain("מרחב העבודה");
  expect(host.querySelector(".page-footer")?.textContent).toContain("מרחב ניהול מנהלתי");
  expect(host.textContent).not.toMatch(/הדגמה|ניסיוני|סינתטי/);
  expect(host.querySelector(".safe-note")?.textContent).toContain("ניהול מנהלתי בלבד");
});

it("keeps exactly one manual reminder prompt through repeated Home, Tasks and Library navigation",async()=>{
 fixture();history.replaceState({},"","/");
 await act(async()=>root.render(<Workspace/>));
 const count=()=>host.querySelectorAll('[aria-label="תזכורות ידניות במכשיר"]').length;
 expect(count()).toBe(1);
 for(let i=0;i<4;i++){
   for(const label of ["משימות כפופים","ספרייה","ראשי"]){
     await click(buttons(label,host.querySelector(".mobile-nav")!)[0]);expect(count()).toBe(1);
   }
 }
});
