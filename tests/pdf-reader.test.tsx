// @vitest-environment happy-dom
import React,{act} from "react";
import {createRoot} from "react-dom/client";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {PdfReader} from "../src/components/pdf-reader";
const mock=vi.hoisted(()=>({getDocument:vi.fn(),getPage:vi.fn(),render:vi.fn(),destroy:vi.fn(),worker:{workerSrc:""}}));
vi.mock("pdfjs-dist/legacy/build/pdf.mjs",()=>({getDocument:mock.getDocument,GlobalWorkerOptions:mock.worker,PDFDataRangeTransport:class {constructor(public length:number,public initialData:Uint8Array,public progressiveDone:boolean){} onDataRange(){} }}));
Object.assign(globalThis,{React,IS_REACT_ACT_ENVIRONMENT:true});
let host:HTMLDivElement;let root:ReturnType<typeof createRoot>;
beforeEach(()=>{
 host=document.createElement("div");document.body.append(host);root=createRoot(host);
 vi.spyOn(HTMLElement.prototype,"clientWidth","get").mockReturnValue(360);
 vi.stubGlobal("fetch",vi.fn(async()=>new Response(new Uint8Array(16),{status:206,headers:{"Content-Range":"bytes 0-15/16","Content-Type":"application/pdf"}})));
 mock.getDocument.mockReset();mock.getPage.mockReset();mock.render.mockReset();mock.destroy.mockReset();
 mock.destroy.mockResolvedValue(undefined);
 mock.render.mockReturnValue({promise:Promise.resolve(),cancel:vi.fn()});
 mock.getPage.mockResolvedValue({getViewport:({scale}:{scale:number})=>({width:600*scale,height:800*scale}),render:mock.render});
 mock.getDocument.mockReturnValue({promise:Promise.resolve({numPages:2,getPage:mock.getPage}),destroy:mock.destroy});
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.restoreAllMocks();vi.unstubAllGlobals()});
it("loads a single authenticated PDF, renders one page and advances without opening a new window",async()=>{
 await act(async()=>root.render(<PdfReader source="/api/documents/files/fixture?preview=1" filename="fixture.pdf"/>));
 await act(async()=>{await new Promise(r=>setTimeout(r,10));});
 expect(mock.getDocument).toHaveBeenCalledWith(expect.objectContaining({range:expect.objectContaining({length:16,initialData:new Uint8Array(16)}),disableStream:true,disableAutoFetch:true,rangeChunkSize:131072}));
 expect(fetch).toHaveBeenCalledWith("/api/documents/files/fixture?preview=1",expect.objectContaining({headers:{Range:"bytes=0-131071"},credentials:"same-origin"}));
 expect(mock.getPage).toHaveBeenCalledWith(1);
 expect(host.textContent).toContain("עמוד 1 מתוך 2");
 expect(host.querySelector("canvas")?.style.display).toBe("block");
 const btn=Array.from(host.querySelectorAll("button")).find(b=>b.textContent==="הבא")!;
 await act(async()=>btn.click());
 expect(mock.getPage).toHaveBeenLastCalledWith(2);
 expect(host.textContent).toContain("עמוד 2 מתוך 2");
 expect(host.querySelector("iframe")).toBeNull();
});
it("shows a useful failure and supports retry",async()=>{
 mock.getDocument.mockReturnValueOnce({promise:Promise.reject(Error("synthetic")),destroy:mock.destroy});
 await act(async()=>root.render(<PdfReader source="/api/documents/files/fixture?preview=1" filename="fixture.pdf"/>));
 await act(async()=>{await new Promise(r=>setTimeout(r,10));});
 expect(host.querySelector("[role=alert]")?.textContent).toContain("לא ניתן לפתוח");
 const btn=Array.from(host.querySelectorAll("button")).find(b=>b.textContent==="נסה שוב")!;
 await act(async()=>btn.click());
 expect(mock.getDocument).toHaveBeenCalledTimes(2);
 expect(host.textContent).toContain("עמוד 1 מתוך 2");
});

it("fails visibly rather than downloading the full response when byte ranges are unavailable",async()=>{
 vi.mocked(fetch).mockResolvedValueOnce(new Response(new Uint8Array(32),{status:200,headers:{"Content-Type":"application/pdf"}}));
 await act(async()=>root.render(<PdfReader source="/api/documents/files/fixture?preview=1" filename="fixture.pdf"/>));
 await act(async()=>{await new Promise(r=>setTimeout(r,10));});
 expect(mock.getDocument).not.toHaveBeenCalled();
 expect(host.querySelector("[role=alert]")?.textContent).toContain("לא ניתן לפתוח");
});
it("ends an unresolved loading attempt and offers retry",async()=>{
 vi.useFakeTimers();
 try{
  vi.mocked(fetch).mockImplementationOnce(()=>new Promise(()=>{}));
  await act(async()=>root.render(<PdfReader source="/api/documents/files/fixture?preview=1" filename="fixture.pdf"/>));
  await act(async()=>{await vi.advanceTimersByTimeAsync(45_001);});
  expect(host.querySelector("[role=alert]")?.textContent).toContain("לא ניתן לפתוח");
 }finally{vi.useRealTimers();}
});
