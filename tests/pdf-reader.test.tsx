// @vitest-environment happy-dom
import React,{act} from "react";
import {createRoot} from "react-dom/client";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {PdfReader} from "../src/components/pdf-reader";
const mock=vi.hoisted(()=>({getDocument:vi.fn(),getPage:vi.fn(),render:vi.fn(),destroy:vi.fn(),worker:{workerSrc:""}}));
vi.mock("pdfjs-dist/legacy/build/pdf.mjs",()=>({getDocument:mock.getDocument,GlobalWorkerOptions:mock.worker}));
Object.assign(globalThis,{React,IS_REACT_ACT_ENVIRONMENT:true});
let host:HTMLDivElement;let root:ReturnType<typeof createRoot>;
beforeEach(()=>{
 host=document.createElement("div");document.body.append(host);root=createRoot(host);
 vi.spyOn(HTMLElement.prototype,"clientWidth","get").mockReturnValue(360);
 mock.getDocument.mockReset();mock.getPage.mockReset();mock.render.mockReset();mock.destroy.mockReset();
 mock.destroy.mockResolvedValue(undefined);
 mock.render.mockReturnValue({promise:Promise.resolve(),cancel:vi.fn()});
 mock.getPage.mockResolvedValue({getViewport:({scale}:{scale:number})=>({width:600*scale,height:800*scale}),render:mock.render});
 mock.getDocument.mockReturnValue({promise:Promise.resolve({numPages:2,getPage:mock.getPage}),destroy:mock.destroy});
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.restoreAllMocks()});
it("loads a single authenticated PDF, renders one page and advances without opening a new window",async()=>{
 await act(async()=>root.render(<PdfReader source="/api/documents/files/fixture?preview=1" filename="fixture.pdf"/>));
 await act(async()=>{await new Promise(r=>setTimeout(r,10));});
 expect(mock.getDocument).toHaveBeenCalledWith(expect.objectContaining({url:"/api/documents/files/fixture?preview=1",disableStream:true,disableAutoFetch:true,withCredentials:true}));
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
