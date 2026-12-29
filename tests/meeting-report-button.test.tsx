// @vitest-environment happy-dom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {MeetingReportButton} from '@/components/meeting-report-button';
vi.mock('@/lib/meeting-report-pdf',()=>({createMeetingPdf:async()=>new Blob(['%PDF-1.4'],{type:'application/pdf'})}));
let host:HTMLDivElement, root:ReturnType<typeof createRoot>;
beforeEach(async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  host=document.createElement('div');document.body.append(host);root=createRoot(host);
  await act(async()=>root.render(<MeetingReportButton/>));
});
afterEach(async()=>{
  await act(async()=>root.unmount());host.remove();
  vi.restoreAllMocks();vi.unstubAllGlobals();
});
it('downloads the freshly generated file and leaves a manual download link',async()=>{
  const fetchMock=vi.fn(async()=>Response.json({today:'2026-12-03'}));
  vi.stubGlobal('fetch',fetchMock);
  vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:test');
  const clickLink=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
  await act(async()=>{host.querySelector('button')!.click();});
  expect(fetchMock).toHaveBeenCalledWith('/api/meeting-report',expect.objectContaining({cache:'no-store'}));
  expect(clickLink).toHaveBeenCalledOnce();
  expect(host.querySelector('a')?.getAttribute('download')).toBe('דו״ח-משימות-2026-12-03.pdf');
});
it('reports denial instead of claiming an empty report',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>new Response('',{status:403})));
  await act(async()=>{host.querySelector('button')!.click();});
  expect(host.querySelector('[role=alert]')?.textContent).toContain('לא ניתן להפיק');
  expect(host.querySelector('a')).toBeNull();
});
