"use client";
import {useEffect,useRef,useState} from "react";
import type {PDFDocumentProxy, PDFPageProxy} from "pdfjs-dist";
import {createPdfRangeLoader, PDF_RANGE_BYTES, PDF_READ_CHUNK_BYTES} from "@/lib/pdf-range-client";
const assets="/pdfjs-5.7.284/";
export function PdfReader({source,filename}:{source:string;filename:string}){
 const [document,setDocument]=useState<PDFDocumentProxy|null>(null);
 const [page,setPage]=useState(1);
 const [status,setStatus]=useState("טוען את המסמך…");
 const [error,setError]=useState("");
 const [attempt,setAttempt]=useState(0);
 const [width,setWidth]=useState(0);
 const [zoom,setZoom]=useState(1);
 const canvas=useRef<HTMLCanvasElement>(null);
 const container=useRef<HTMLDivElement>(null);
 useEffect(()=>{
   const node=container.current;if(!node)return;
   const measure=()=>setWidth(node.clientWidth);
   measure();if(typeof ResizeObserver==="undefined")return;
   const observer=new ResizeObserver(measure);observer.observe(node);return()=>observer.disconnect();
 },[]);
 useEffect(()=>{
   let cancelled=false,failed=false;
   const controller=new AbortController();
   const loadRange=createPdfRangeLoader(controller.signal);
   let task:ReturnType<typeof import("pdfjs-dist")["getDocument"]>|undefined;
   const fail=()=>{
     if(cancelled||failed)return;
     failed=true;controller.abort();clearTimeout(loadingTimeout);
     setDocument(null);setError("לא ניתן לפתוח את ה־PDF כרגע. אפשר לנסות מחדש או להוריד את הקובץ.");setStatus("");
     void task?.destroy().catch(()=>{});
   };
   setDocument(null);setPage(1);setError("");setStatus("טוען את המסמך…");setZoom(1);
   let loadingTimeout=setTimeout(fail,45_000);
   let loadedDocument=false;
   const markProgress=()=>{if(!loadedDocument&&!cancelled&&!failed){clearTimeout(loadingTimeout);loadingTimeout=setTimeout(fail,45_000);}};
   void (async()=>{
     try{
       const [pdf,initial]=await Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs"),loadRange(source,0,PDF_READ_CHUNK_BYTES)]);
       if(cancelled||failed)return;
       markProgress();
       pdf.GlobalWorkerOptions.workerSrc=assets+"pdf.worker.min.mjs";
       const length=initial.length;
       class RangeTransport extends pdf.PDFDataRangeTransport {
         requestDataRange(begin:number,end:number){
           void (async()=>{
             try{
               const bytes=new Uint8Array(end-begin);
               for(let offset=begin;offset<end;offset+=PDF_RANGE_BYTES){
                 const {data}=await loadRange(source,offset,Math.min(end,offset+PDF_RANGE_BYTES),length);
                 if(cancelled||failed)return;
                 markProgress();bytes.set(data,offset-begin);
               }
               if(!cancelled&&!failed)this.onDataRange(begin,bytes);
             }catch{fail();}
           })();
         }
         abort(){controller.abort();}
       }
       const range=new RangeTransport(length,initial.data,initial.data.byteLength===length);
       task=pdf.getDocument({range,rangeChunkSize:PDF_READ_CHUNK_BYTES,disableAutoFetch:true,disableStream:true,cMapUrl:assets+"cmaps/",cMapPacked:true,standardFontDataUrl:assets+"standard_fonts/",wasmUrl:assets+"wasm/"});
       task.onProgress=({loaded,total}:{loaded:number;total:number})=>{if(!cancelled&&!failed&&total>0)setStatus(`טוען את המסמך… ${Math.min(100,Math.round(loaded/total*100))}%`);};
       const result=await task.promise;
       loadedDocument=true;clearTimeout(loadingTimeout);
       if(!cancelled&&!failed){setDocument(result);setStatus("טוען עמוד…");}
     }catch{fail();}
   })();
   return()=>{cancelled=true;clearTimeout(loadingTimeout);controller.abort();void task?.destroy().catch(()=>{});};
 },[source,attempt]);
 useEffect(()=>{
   if(!document||!width||!canvas.current)return;
   let cancelled=false;
   let render:ReturnType<PDFPageProxy["render"]>|undefined;
   setStatus("טוען עמוד…");setError("");
   const target=canvas.current;
   const pageTimeout=setTimeout(()=>{if(!cancelled){cancelled=true;render?.cancel();setError("העמוד לא נטען. נסו שוב או הורידו את המסמך.");setStatus("");}},45_000);
   void (async()=>{
     try{
       const pdfPage=await document.getPage(page);if(cancelled)return;
       const natural=pdfPage.getViewport({scale:1});
       const scale=Math.min(2.5,Math.max(0.15,(width-12)/natural.width))*zoom;
       const ratio=Math.min(window.devicePixelRatio||1,2);
       const viewport=pdfPage.getViewport({scale:scale*ratio});
       target.width=Math.ceil(viewport.width);target.height=Math.ceil(viewport.height);
       target.style.width=Math.ceil(viewport.width/ratio)+"px";target.style.height=Math.ceil(viewport.height/ratio)+"px";
       render=pdfPage.render({canvas:target,viewport});await render.promise;
       if(!cancelled)setStatus("");
     }catch{if(!cancelled){setError("העמוד לא נטען. נסו שוב או הורידו את המסמך.");setStatus("");}}finally{clearTimeout(pageTimeout);}
   })();
   return()=>{cancelled=true;clearTimeout(pageTimeout);render?.cancel();};
 },[document,page,width,zoom]);
 return <div className="embedded-pdf-reader" aria-label={`קורא PDF: ${filename}`}>
   {document&&<div style={{display:"flex",flexWrap:"wrap",alignItems:"center",justifyContent:"space-between",gap:8,marginBlock:8}}>
     <button className="button secondary" type="button" disabled={page<=1} onClick={()=>setPage(n=>n-1)}>הקודם</button>
     <span aria-live="polite">עמוד {page} מתוך {document.numPages}</span>
     <button className="button secondary" type="button" disabled={page>=document.numPages} onClick={()=>setPage(n=>n+1)}>הבא</button>
     <button className="button secondary" type="button" aria-label="הקטנת עמוד" disabled={zoom<=1} onClick={()=>setZoom(z=>Math.max(1,z-.25))}>−</button>
     <button className="button secondary" type="button" aria-label="הגדלת עמוד" disabled={zoom>=2} onClick={()=>setZoom(z=>Math.min(2,z+.25))}>+</button>
   </div>}
   {status&&<p role="status" aria-live="polite">{status}</p>}
   {error&&<p role="alert">{error} <button type="button" className="button secondary" onClick={()=>setAttempt(n=>n+1)}>נסה שוב</button></p>}
   <div ref={container} style={{width:"100%",overflow:"auto",maxHeight:"70vh",borderRadius:12,background:"#1b2028"}}>
     <canvas ref={canvas} aria-label={`עמוד ${page} מתוך ${filename}`} style={{display:document&&!error&&!status?"block":"none",marginInline:"auto",background:"#fff"}}/>
   </div>
 </div>;
}
