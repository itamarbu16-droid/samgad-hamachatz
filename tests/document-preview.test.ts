import {beforeEach, expect, it, vi} from 'vitest';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
const mocks = vi.hoisted(() => ({metadata:vi.fn(),bytes:vi.fn(),principal:{userId:'viewer',organizationId:'synthetic'}}));
vi.mock('../src/server/documents', () => ({getDocumentFileMetadata:mocks.metadata,readDocumentBytes:mocks.bytes}));
vi.mock('../src/server/http', () => ({api:async(_request:Request, work:(principal:unknown)=>Promise<unknown>)=>{try{return await work(mocks.principal);}catch{return new Response(null,{status:403});}}}));
import {GET} from '../src/app/api/documents/files/[id]/route';
import nextConfig from '../next.config';
import {DocumentAttachmentPreview} from '../src/components/document-library';
beforeEach(()=>{mocks.metadata.mockReset();mocks.bytes.mockReset();mocks.bytes.mockImplementation(async(_p,_id,start,end)=>Buffer.from('synthetic').subarray(start,end));});
const request=(query='',range?:string)=>GET(new Request('https://example.test/api/documents/files/file'+query,{headers:range?{Range:range}:{}}),{params:Promise.resolve({id:'file'})});
it.each(['application/pdf','image/png','image/jpeg'])('previews %s through the authenticated file service with private security headers',async contentType=>{
 mocks.metadata.mockResolvedValue({byteSize:9,filename:'קובץ.pdf',contentType});
 const response=await request('?preview=1') as Response;
 expect(mocks.metadata).toHaveBeenCalledWith(mocks.principal,'file');
 expect(response.headers.get('content-disposition')).toMatch(/^inline;/);
 expect(response.headers.get('cache-control')).toBe('private, no-store');
 expect(response.headers.get('x-content-type-options')).toBe('nosniff');
 expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'self'");
 expect(response.headers.get('x-frame-options')).toBe('SAMEORIGIN');
 expect(await response.text()).toBe('synthetic');
});
it.each(['text/html','image/svg+xml','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])('never renders %s inline',async contentType=>{
 mocks.metadata.mockResolvedValue({byteSize:9,filename:'file',contentType});
 const response=await request('?preview=1') as Response;
 expect(response.headers.get('content-disposition')).toMatch(/^attachment;/);
});
it('keeps the original download URL as an attachment',async()=>{
 mocks.metadata.mockResolvedValue({byteSize:9,filename:'file.pdf',contentType:'application/pdf'});
 expect((await request() as Response).headers.get('content-disposition')).toMatch(/^attachment;/);
});
it('does not bypass document access denial for preview',async()=>{
 mocks.metadata.mockImplementation(async()=>{throw new Error('not authorized');});
 const response=await request('?preview=1') as Response;
 expect(response.status).toBe(403);
 expect(response.headers.get('content-disposition')).toBeNull();
});
it('renders the in-app PDF reader instead of a native iframe with a fallback',()=>{
 const html=renderToStaticMarkup(createElement(DocumentAttachmentPreview,{file:{id:'scan',filename:'סריקה.pdf',byteSize:50,contentType:'application/pdf'}}));
 expect(html).not.toContain('<iframe');expect(html).toContain('קורא PDF: סריקה.pdf');
 expect(html).toContain('טוען את המסמך');expect(html).not.toContain('פתיחה בחלון נפרד');
 expect(html).not.toContain('https://');
});
it('renders scanned images and does not embed unsupported files',()=>{
 const image=renderToStaticMarkup(createElement(DocumentAttachmentPreview,{file:{id:'scan',filename:'סריקה.png',byteSize:50,contentType:'image/png'}}));
 expect(image).toContain('<img');expect(image).toContain('alt="סריקה.png"');
 expect(renderToStaticMarkup(createElement(DocumentAttachmentPreview,{file:{id:'sheet',filename:'sheet.xlsx',byteSize:50,contentType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}}))).toBe('');
});

it('scopes the final frame-header override to authenticated attachment paths',async()=>{
 const headers=await nextConfig.headers!();
 const globalIndex=headers.findIndex(rule=>rule.source==='/:path*');
 const previewIndex=headers.findIndex(rule=>rule.source==='/api/documents/files/:id');
 expect(previewIndex).toBeGreaterThan(globalIndex);
 expect(headers[globalIndex].headers).toContainEqual({key:'X-Frame-Options',value:'DENY'});
 expect(headers[previewIndex].headers).toContainEqual({key:'X-Frame-Options',value:'SAMEORIGIN'});
});

it('delivers just the requested bytes with correct private range metadata',async()=>{
 mocks.metadata.mockResolvedValue({byteSize:9,filename:'sample.pdf',contentType:'application/pdf'});
 const response=await request('?preview=1','bytes=2-5');
 expect(response.status).toBe(206);
 expect(response.headers.get('content-range')).toBe('bytes 2-5/9');
 expect(response.headers.get('content-length')).toBe('4');
 expect(response.headers.get('accept-ranges')).toBe('bytes');
 expect(await response.text()).toBe('nthe');
 expect(mocks.bytes).toHaveBeenCalledExactlyOnceWith(mocks.principal,'file',2,6);
 const tail=await request('?preview=1','bytes=-3');expect(await tail.text()).toBe('tic');
 const invalid=await request('?preview=1','bytes=100-');expect(invalid.status).toBe(416);
});
it('starts a large download without loading its entire body into memory',async()=>{
 mocks.metadata.mockResolvedValue({byteSize:100*1024*1024,filename:'sample.pdf',contentType:'application/pdf'});
 mocks.bytes.mockImplementation(async(_p,_id,start,end)=>new Uint8Array(end-start));
 const response=await request('?preview=1');
 expect(response.headers.get('content-length')).toBe(String(100*1024*1024));
 expect(mocks.bytes).not.toHaveBeenCalled();
 const reader=response.body!.getReader();
 const first=await reader.read();expect(first.value?.byteLength).toBe(1024*1024);
 await reader.cancel();
 expect(mocks.bytes).toHaveBeenCalledTimes(1);
});
it('returns an ordinary API error when the requested bounded slice cannot be read',async()=>{
 mocks.metadata.mockResolvedValue({byteSize:100*1024*1024,filename:'sample.pdf',contentType:'application/pdf'});
 mocks.bytes.mockRejectedValueOnce(Error('synthetic read failure'));
 const response=await request('?preview=1','bytes=0-1048575');
 expect(response.status).toBe(403);
 expect(mocks.bytes).toHaveBeenCalledExactlyOnceWith(mocks.principal,'file',0,1024*1024);
});

it("caches only versioned public PDF viewer assets, not private document bytes",async()=>{
 const headers=await nextConfig.headers!();
 expect(headers.find(rule=>rule.source==='/pdfjs-5.7.284/:path*')?.headers).toContainEqual({key:'Cache-Control',value:'public, max-age=31536000, immutable'});
 mocks.metadata.mockResolvedValue({byteSize:9,filename:'sample.pdf',contentType:'application/pdf'});
 const response=await request('?preview=1','bytes=0-8');
 expect(response.headers.get('cache-control')).toBe('private, no-store');
});
