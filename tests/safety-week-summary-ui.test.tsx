// @vitest-environment happy-dom
import React,{act,createElement as h} from "react";
import {createRoot} from "react-dom/client";
import {expect,it,vi} from "vitest";
import TrackingTables from "../src/components/tracking-tables";
import {initialTrackingColumns} from "../src/lib/tracking-sheet";
vi.mock("@/lib/offline",()=>({apiFetch:(...args:Parameters<typeof fetch>)=>fetch(...args)}));
Object.assign(globalThis,{React,IS_REACT_ACT_ENVIRONMENT:true});

it("puts both summaries below the saved weekly table for readers and reloads on a new selection",async()=>{
 const host=document.createElement("div");document.body.append(host);const root=createRoot(host);
 const entries=[47,46].map(n=>({id:`week-${n}`,title:`מעקב בטיחות שבוע ${n}`,folderId:"safety-test",version:1,creatorId:"test"}));
 const group={company:"א׳",columnId:"company-a",people:[{name:"שם סינתטי",misses:4}]};
 const body=JSON.stringify({kind:"tracking-table-v1",columns:initialTrackingColumns,rows:[]});
 const fetcher=vi.spyOn(globalThis,"fetch").mockImplementation(async input=>{
  const path=String(input);
  if(path.endsWith("/safety-summary"))return Response.json({state:"ready",
   consecutive:path.includes("week-47")?{groups:[group]}:{missingWeek:{week:45,year:2026}},
   cumulative:{groups:[group],weekCount:5,ambiguousWeeks:0,year:2026}});
  if(path==="/api/documents")return Response.json({entries});
  return Response.json({entry:{...entries.find(e=>path.endsWith(e.id)),body}});
 });
 try{
  await act(async()=>root.render(h(TrackingTables,{userId:"test",role:"viewer",back:vi.fn(),addFile:vi.fn(),openFile:vi.fn(),
   refreshKey:0,folderId:"safety-test",folders:[{id:"safety-test",name:"מעקבי בטיחות",parent:"trackers",section:"library"}],
   navigate:vi.fn(),foldersChanged:vi.fn()})));
  const cards=host.querySelectorAll<HTMLButtonElement>(".tracker-draggable");
  await act(async()=>cards[0].click());
  let summary=host.querySelector<HTMLElement>(".safety-week-summary")!;
  expect(host.querySelector(".tracking-scroll")!.compareDocumentPosition(summary)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(summary.querySelector('[aria-label="שבועיים ברצף"]')?.textContent).toContain("שם סינתטי");
  expect(summary.querySelector('[aria-label="החמצות מצטברות"]')?.textContent).toContain("4 החמצות");
  await act(async()=>cards[1].click());
  summary=host.querySelector<HTMLElement>(".safety-week-summary")!;
  expect(summary.querySelector('[aria-label="שבועיים ברצף"]')?.textContent).toContain("45/2026");
 }finally{await act(async()=>root.unmount());host.remove();fetcher.mockRestore();}
});
