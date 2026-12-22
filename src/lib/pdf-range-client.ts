// Fetch a bounded, authenticated slice without opening a full-file GET first.
// Read sparse PDF structures in 128KiB chunks; retain the one-MiB cap for contiguous reads.
export const PDF_READ_CHUNK_BYTES=128*1024;
export const PDF_RANGE_BYTES=1024*1024;
export async function fetchPdfRange(source:string,begin:number,end:number,signal:AbortSignal,expectedLength?:number){
 const controller=new AbortController();
 const cancel=()=>controller.abort();
 signal.addEventListener("abort",cancel,{once:true});
 if(signal.aborted)cancel();
 const timeout=setTimeout(cancel,20_000);
 try{
  const response=await fetch(source,{credentials:"same-origin",cache:"no-store",headers:{Range:`bytes=${begin}-${end-1}`},signal:controller.signal});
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
 }finally{
  clearTimeout(timeout);
  signal.removeEventListener("abort",cancel);
 }
}
