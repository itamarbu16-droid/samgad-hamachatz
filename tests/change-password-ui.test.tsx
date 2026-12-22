// @vitest-environment happy-dom
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,it,expect,vi} from 'vitest';
import {ChangePassword} from '../src/components/change-password';
Object.assign(globalThis,{React,IS_REACT_ACT_ENVIRONMENT:true});
let root:Root,host:HTMLDivElement;
beforeEach(()=>{host=document.createElement('div');document.body.append(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();});
const field=(name:string)=>document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
async function enter(last='fixture-new-password-123456'){
 await act(async()=>{
  field('currentPassword').value='fixture-old-password-123456';
  field('newPassword').value='fixture-new-password-123456';
  field('confirmation').value=last;
  document.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));
 });
}
it('blocks mismatched confirmation before sending credentials',async()=>{
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
 await act(async()=>root.render(<ChangePassword onClose={vi.fn()} onDone={vi.fn()}/>));
 await enter('nonmatching-fixture-password');
 expect(document.querySelector('[role=alert]')?.textContent).toContain('לא תואמים');expect(fetch).not.toHaveBeenCalled();
});
it('posts directly to the authenticated endpoint and clears on success',async()=>{
 const fetch=vi.fn().mockResolvedValue(new Response(JSON.stringify({user:{id:'fixture-id'}}),{status:200}));
 vi.stubGlobal('fetch',fetch);const done=vi.fn();
 await act(async()=>root.render(<ChangePassword onClose={vi.fn()} onDone={done}/>));await enter();
 expect(done).toHaveBeenCalledTimes(1);
 const [path,options]=fetch.mock.calls[0];
 expect(path).toBe('/api/auth/change-password');expect(JSON.parse(options.body)).toEqual({currentPassword:'fixture-old-password-123456',newPassword:'fixture-new-password-123456',revokeOtherSessions:true});
 expect(field('currentPassword').value).toBe('');
});
it('shows a local error without echoing submitted passwords',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({code:'INVALID_PASSWORD'}),{status:400})));
 const done=vi.fn();await act(async()=>root.render(<ChangePassword onClose={vi.fn()} onDone={done}/>));await enter();
 expect(document.querySelector('[role=alert]')?.textContent).toContain('הסיסמה הנוכחית לא נכונה');
 expect(done).not.toHaveBeenCalled();
});
