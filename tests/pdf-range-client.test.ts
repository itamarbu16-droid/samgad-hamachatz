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

it("limits a burst of 63 PDF reads to three concurrent HTTP calls",async()=>{
 const {createPdfRangeLoader,PDF_RANGE_CONCURRENCY}=await import("../src/lib/pdf-range-client");
 let active=0,peak=0;
 const length=63*128;
 const fetchMock=vi.fn(async (_source:unknown,init?:RequestInit)=>{
  active++;peak=Math.max(peak,active);
  const [,a,b]=/^bytes=(\d+)-(\d+)$/.exec((init?.headers as Record<string,string>).Range)!;
  await new Promise(r=>setTimeout(r,2));
  active--;
  return new Response(new Uint8Array(+b-+a+1),{status:206,headers:{"Content-Range":`bytes ${a}-${b}/${length}`,"Content-Type":"application/pdf"}});
 });
 vi.stubGlobal("fetch",fetchMock);
 const load=createPdfRangeLoader(new AbortController().signal);
 const results=await Promise.all(Array.from({length:63},(_,i)=>load("/fixture",i*128,(i+1)*128,length)));
 expect(results).toHaveLength(63);expect(peak).toBe(PDF_RANGE_CONCURRENCY);expect(fetchMock).toHaveBeenCalledTimes(63);
});
it("retries transient server errors but not permission failures",async()=>{
 const {createPdfRangeLoader}=await import("../src/lib/pdf-range-client");
 const fetchMock=vi.fn().mockResolvedValueOnce(new Response(null,{status:503})).mockResolvedValueOnce(new Response(new Uint8Array(9),{status:206,headers:{"Content-Range":"bytes 0-8/9","Content-Type":"application/pdf"}})).mockResolvedValueOnce(new Response(null,{status:403}));
 vi.stubGlobal("fetch",fetchMock);
 const load=createPdfRangeLoader(new AbortController().signal);
 await expect(load("/fixture",0,9,9)).resolves.toMatchObject({length:9});
 await expect(load("/fixture",0,9,9)).rejects.toThrow();
 expect(fetchMock).toHaveBeenCalledTimes(3);
});
it("cancels queued and active requests without further reads when closing the reader",async()=>{
 const {createPdfRangeLoader}=await import("../src/lib/pdf-range-client");
 const fetchMock=vi.fn((_source:unknown,init?:RequestInit)=>new Promise<Response>((_resolve,reject)=>init?.signal?.addEventListener("abort",()=>reject(new DOMException("aborted","AbortError")),{once:true})));
 vi.stubGlobal("fetch",fetchMock);
 const control=new AbortController(),load=createPdfRangeLoader(control.signal);
 const outcomes=Promise.allSettled(Array.from({length:10},()=>load("/fixture",0,9,9)));
 control.abort();
 expect((await outcomes).every(r=>r.status==="rejected")).toBe(true);
 expect(fetchMock).toHaveBeenCalledTimes(3);
});
