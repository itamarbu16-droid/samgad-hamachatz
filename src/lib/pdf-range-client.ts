// Fetch a bounded, authenticated slice without opening a full-file GET first.
// Read sparse PDF structures in 128KiB chunks; retain the one-MiB cap for contiguous reads.
export const PDF_READ_CHUNK_BYTES=128*1024;
export const PDF_RANGE_BYTES=1024*1024;
const retryableStatuses=new Set([429,502,503,504]);
class RetryablePdfRangeError extends Error {}
export async function fetchPdfRange(source:string,begin:number,end:number,signal:AbortSignal,expectedLength?:number){
 const controller=new AbortController();
 const cancel=()=>controller.abort();
 signal.addEventListener("abort",cancel,{once:true});
 if(signal.aborted)cancel();
 const timeout=setTimeout(cancel,20_000);
 try{
  const response=await fetch(source,{credentials:"same-origin",cache:"no-store",headers:{Range:`bytes=${begin}-${end-1}`},signal:controller.signal});
  if(retryableStatuses.has(response.status)){
    void response.body?.cancel().catch(()=>{});
    throw new RetryablePdfRangeError("Temporary PDF service failure");
  }
  const match=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get("Content-Range")??"");
  if(response.status!==206||!match||!response.headers.get("Content-Type")?.toLowerCase().startsWith("application/pdf")){
    void response.body?.cancel().catch(()=>{});
    throw new Error("PDF range unavailable");
  }
  const start=Number(match[1]),last=Number(match[2]),length=Number(match[3]);
  if(!Number.isSafeInteger(length)||length<=0||(expectedLength!==undefined&&expectedLength!==length)||start!==begin||last!==Math.min(end,length)-1||last<start){
    void response.body?.cancel().catch(()=>{});
    throw new Error("Invalid PDF range");
  }
  const data=new Uint8Array(await response.arrayBuffer());
  if(data.byteLength!==last-start+1)throw new Error("Incomplete PDF range");
  return {data,length};
 }catch(error){
  if(!signal.aborted&&(error instanceof TypeError||controller.signal.aborted))throw new RetryablePdfRangeError("Temporary PDF connection failure");
  throw error;
 }finally{
  clearTimeout(timeout);
  signal.removeEventListener("abort",cancel);
 }
}


// PDF.js may request a whole page tree in one burst. Bound the combined
// requests per reader, including retries and large ranges split into slices.
export const PDF_RANGE_CONCURRENCY=3;
type Slice={data:Uint8Array;length:number};
const aborted=()=>new DOMException("PDF reader closed","AbortError");
function pause(ms:number,signal:AbortSignal){
 return new Promise<void>((resolve,reject)=>{
  if(signal.aborted){reject(aborted());return;}
  const onAbort=()=>{clearTimeout(timer);reject(aborted());};
  const timer=setTimeout(()=>{signal.removeEventListener("abort",onAbort);resolve();},ms);
  signal.addEventListener("abort",onAbort,{once:true});
 });
}
export function createPdfRangeLoader(signal:AbortSignal){
 let active=0;
 const queue:{run:()=>Promise<void>;reject:(reason:unknown)=>void}[]=[];
 signal.addEventListener("abort",()=>{for(const entry of queue.splice(0))entry.reject(aborted());},{once:true});
 function pump(){
  while(!signal.aborted&&active<PDF_RANGE_CONCURRENCY&&queue.length){
   const next=queue.shift()!;active++;
   void next.run().finally(()=>{active--;pump();});
  }
 }
 return (source:string,begin:number,end:number,expectedLength?:number)=>new Promise<Slice>((resolve,reject)=>{
  if(signal.aborted){reject(aborted());return;}
  queue.push({reject,run:async()=>{
   try{
    for(let attempt=0;;attempt++){
     if(signal.aborted)throw aborted();
     try{resolve(await fetchPdfRange(source,begin,end,signal,expectedLength));return;}
     catch(error){
      if(signal.aborted||!(error instanceof RetryablePdfRangeError)||attempt>=2)throw error;
      await pause(350*2**attempt+Math.floor(Math.random()*100),signal);
     }
    }
   }catch(error){reject(error);}
  }});
  pump();
 });
}
