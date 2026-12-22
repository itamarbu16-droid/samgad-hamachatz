import {api} from "@/server/http";
import {getDocumentFileMetadata,readDocumentBytes} from "@/server/documents";
import {documentByteRange} from "@/lib/document-byte-range";
export async function GET(request:Request,context:{params:Promise<{id:string}>}){
 return api(request,async(p)=>{
  const id=(await context.params).id;
  const file=await getDocumentFileMetadata(p,id);
  const preview=new URL(request.url).searchParams.get("preview")==="1"&&["application/pdf","image/png","image/jpeg"].includes(file.contentType);
  const headers:Record<string,string>={
   "Content-Type":file.contentType,
   "Content-Disposition":`${preview?"inline":"attachment"}; filename="document"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
   "Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","X-Frame-Options":"SAMEORIGIN",
   "Content-Security-Policy":"default-src 'none'; sandbox; frame-ancestors 'self'","Referrer-Policy":"no-referrer",
   "Accept-Ranges":"bytes",
  };
  const range=documentByteRange(request.headers.get("range"),file.byteSize);
  if(range==="invalid")return new Response(null,{status:416,headers:{...headers,"Content-Range":`bytes */${file.byteSize}`}});
  const start=range?.start??0,end=range?.end??file.byteSize;
  headers["Content-Length"]=String(end-start);
  if(range)headers["Content-Range"]=`bytes ${start}-${end-1}/${file.byteSize}`;
  // Range responses of up to one MiB are small enough to finish before headers
  // are sent. A read error becomes an ordinary API error instead of a stalled
  // body, and PDF viewers never depend on a full streaming request.
  if(range&&end-start<=1024*1024){
   const bytes=await readDocumentBytes(p,id,start,end);
   return new Response(new Uint8Array(bytes),{status:206,headers});
  }
  let offset=start,cancelled=false;
  const stream=new ReadableStream<Uint8Array>({
   async pull(controller){
    if(cancelled)return;
    if(offset>=end){controller.close();return;}
    const next=Math.min(end,offset+1024*1024);
    try{
      const bytes=await readDocumentBytes(p,id,offset,next);
      if(cancelled)return;
      offset=next;controller.enqueue(new Uint8Array(bytes));
    }catch(error){if(!cancelled)controller.error(error);}
   },
   cancel(){cancelled=true;}
  },{highWaterMark:0});
  return new Response(stream,{status:range?206:200,headers});
 });
}
