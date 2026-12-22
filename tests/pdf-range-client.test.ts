import {afterEach,expect,it,vi} from "vitest";
import {fetchPdfRange} from "../src/lib/pdf-range-client";
afterEach(()=>vi.unstubAllGlobals());
it("clamps an initial range at the end of a small PDF",async()=>{
 vi.stubGlobal("fetch",vi.fn(async()=>new Response(new Uint8Array(9),{status:206,headers:{"Content-Range":"bytes 0-8/9","Content-Type":"application/pdf"}})));
 const r=await fetchPdfRange("/fixture",0,1024,new AbortController().signal);
 expect(r.length).toBe(9);expect(r.data.length).toBe(9);
});
it.each(["bytes 2-8/9","bytes 0-7/9","bytes 0-8/10"])("rejects an inconsistent range header %s",async header=>{
 vi.stubGlobal("fetch",vi.fn(async()=>new Response(new Uint8Array(9),{status:206,headers:{"Content-Range":header,"Content-Type":"application/pdf"}})));
 await expect(fetchPdfRange("/fixture",0,1024,new AbortController().signal,9)).rejects.toThrow();
});
it("rejects a truncated body",async()=>{
 vi.stubGlobal("fetch",vi.fn(async()=>new Response(new Uint8Array(8),{status:206,headers:{"Content-Range":"bytes 0-8/9","Content-Type":"application/pdf"}})));
 await expect(fetchPdfRange("/fixture",0,1024,new AbortController().signal,9)).rejects.toThrow();
});
