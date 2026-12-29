// @vitest-environment happy-dom
import React, {act, createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {expect, it, vi} from 'vitest';
import OfflineStatus from '../src/components/offline-status';
import {discardBlocked, discardPending, offlineStatus, syncPending} from '../src/lib/offline';

vi.mock('../src/lib/offline',()=>({
  offlineStatus: vi.fn(), syncPending: vi.fn(), discardBlocked: vi.fn(), discardPending: vi.fn(), inspectConflict: vi.fn(), retryReviewedConflict: vi.fn(),
}));
Object.assign(globalThis,{React,IS_REACT_ACT_ENVIRONMENT:true});

it('asks before removing only the blocked edits and dismisses the banner on an empty outbox',async()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  const queued={id:'conflict',blocked:true,conflict:true as const,title:'בדיקה',url:'/api/tasks/test',method:'PATCH',body:{version:1}};
  vi.mocked(offlineStatus).mockResolvedValue([queued]);
  vi.stubGlobal('confirm',vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true));
  vi.mocked(syncPending).mockResolvedValue(undefined);
  vi.mocked(discardBlocked).mockImplementation(async()=>{vi.mocked(offlineStatus).mockResolvedValue([]);return 1;});
  try {
    await act(async()=>root.render(h(OfflineStatus)));
    const button=Array.from(host.querySelectorAll('button')).find(b=>b.textContent==='נקה שינויים תקועים')!;
    expect(host.textContent).not.toContain('נסה לסנכרן');
    await act(async()=>button.click());expect(discardBlocked).not.toHaveBeenCalled();
    await act(async()=>button.click());expect(discardBlocked).toHaveBeenCalledWith(['conflict']);
    expect(discardPending).not.toHaveBeenCalled();
    expect(syncPending).toHaveBeenCalledTimes(1);
    expect(host.querySelector('aside')).toBeNull();
  } finally {
    await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();
  }
});

it('shows local cleanup progress and explains when a queue change prevents safe deletion',async()=>{
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const original={id:'one',blocked:true,conflict:true as const,title:'סינתטי',url:'/api/tasks/test',method:'PATCH',body:{version:1}};
 const later={...original,id:'new',title:'שינוי מאוחר'};
 let finish!: (value:number)=>void;
 vi.mocked(discardBlocked).mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
 vi.mocked(offlineStatus).mockResolvedValue([original]);
 vi.mocked(syncPending).mockResolvedValue(undefined);
 vi.stubGlobal('confirm',vi.fn().mockReturnValue(true));
 try{
  await act(async()=>root.render(h(OfflineStatus)));
  const button=Array.from(host.querySelectorAll('button')).find(b=>b.textContent==='נקה שינויים תקועים')!;
  await act(async()=>button.click());
  expect(button.textContent).toBe('מנקה במכשיר…');expect(button.disabled).toBe(true);
  vi.mocked(offlineStatus).mockResolvedValue([original,later]);
  await act(async()=>finish(0));
  expect(button.disabled).toBe(false);
  expect(host.querySelector('[role=alert]')?.textContent).toContain('שום שינוי לא נמחק');
 }finally{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();}
});

it('clears an old storage warning after the actual storage status recovers',async()=>{
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 vi.mocked(offlineStatus).mockRejectedValue(Error('temporary storage'));
 vi.mocked(syncPending).mockResolvedValue(undefined);
 try{
  await act(async()=>root.render(h(OfflineStatus)));
  expect(host.textContent).toContain('האחסון המקומי אינו זמין');
  vi.mocked(offlineStatus).mockResolvedValue([]);
  await act(async()=>window.dispatchEvent(new Event('samgad:offline')));
  expect(host.querySelector('aside')).toBeNull();
 }finally{await act(async()=>root.unmount());host.remove();}
});
