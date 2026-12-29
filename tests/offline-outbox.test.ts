import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { apiFetch, discardBlocked, inspectConflict, offlineStatus, retryReviewedConflict, syncPending } from '../src/lib/offline';
const workspace={user:{id:'first',name:'First'},tasks:[],decisions:[]};
let online=true;
let storage:Map<string,string>;
beforeEach(()=>{
 storage=new Map(); online=true;
 vi.stubGlobal('indexedDB',new IDBFactory());
 vi.stubGlobal('window',new EventTarget());
 vi.stubGlobal('navigator',{get onLine(){return online;}});
 vi.stubGlobal('localStorage',{getItem:(k:string)=>storage.get(k)||null,setItem:(k:string,v:string)=>storage.set(k,v),removeItem:(k:string)=>storage.delete(k)});
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json(workspace)));
});
afterEach(()=>vi.unstubAllGlobals());
it('persists offline creation across module reload and synchronizes exactly one queued request',async()=>{
 await apiFetch('/api/workspace'); online=false;
 const response=await apiFetch('/api/tasks',{method:'POST',body:JSON.stringify({title:'Durable task'})});
 expect(response.headers.get('X-Samgad-Queued')).toBe('1');
 vi.resetModules();const reopened=await import('../src/lib/offline');
 expect(await reopened.offlineStatus()).toHaveLength(1);
 expect((await (await reopened.apiFetch('/api/workspace')).json()).tasks[0].title).toBe('Durable task');
 online=true;const post=vi.fn();vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{if(init?.method==='POST') {post();return Response.json({task:{id:'real'}});}return Response.json(workspace);}));
 await reopened.syncPending();await reopened.syncPending();
 expect(post).toHaveBeenCalledTimes(1);expect(await reopened.offlineStatus()).toHaveLength(0);
});
it('retains a version conflict without changing the submitted version or overwriting server data',async()=>{
 await apiFetch('/api/workspace');online=false;
 await apiFetch('/api/tasks/existing',{method:'PATCH',body:JSON.stringify({version:1,status:'completed'})});
 online=true;const writes:unknown[]=[];vi.stubGlobal('fetch',vi.fn(async(_url:string,init?:RequestInit)=>{
  if(init?.method==='PATCH'){writes.push(JSON.parse(String(init.body)));return Response.json({error:'stale'},{status:409});}return Response.json(workspace);
 }));
 await syncPending();const queue=await offlineStatus();expect(queue).toHaveLength(1);expect(queue[0].error).toContain('המשימה השתנתה');expect(writes[0]).toMatchObject({version:1});
});
it('never replays a previous account’s pending writes through another account session',async()=>{
 await apiFetch('/api/workspace');online=false;
 await apiFetch('/api/tasks',{method:'POST',body:JSON.stringify({title:'Private first account'})});
 online=true;const calls=vi.fn(async()=>Response.json({...workspace,user:{id:'second'}}));vi.stubGlobal('fetch',calls);
 await syncPending();expect(calls).toHaveBeenCalledTimes(1);expect((await offlineStatus())[0].error).toContain('חשבון אחר');
 await apiFetch('/api/workspace');expect(await offlineStatus()).toHaveLength(0);
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json(workspace)));await apiFetch('/api/workspace');expect(await offlineStatus()).toHaveLength(1);
});
it('does not hide an actual authentication rejection behind cached data',async()=>{
 await apiFetch('/api/workspace');vi.stubGlobal('fetch',vi.fn(async()=>Response.json({error:'login'},{status:401})));
 expect((await apiFetch('/api/workspace')).status).toBe(401);
});
it('resolves a newly created local task before replaying its offline completion',async()=>{
 await apiFetch('/api/workspace');online=false;
 await apiFetch('/api/tasks',{method:'POST',body:JSON.stringify({title:'Create then complete'})});
 const [created]=await offlineStatus();
 await apiFetch(`/api/tasks/local-${created.id}`,{method:'PATCH',body:JSON.stringify({version:1,status:'completed'})});
 expect(await offlineStatus()).toHaveLength(2);
 online=true;const targets:string[]=[];
 vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
  if(init?.method==='POST')return Response.json({task:{id:'real-task'}});
  if(init?.method==='PATCH'){targets.push(url);return Response.json({task:{id:'real-task',version:2}});}return Response.json(workspace);
 }));
 await syncPending();expect(targets).toEqual(['/api/tasks/real-task']);expect(await offlineStatus()).toHaveLength(0);
});

it('replays independent writes past a conflict from an older outbox and clears only the confirmed blocked edits', async () => {
  await apiFetch('/api/workspace'); online = false;
  const patch = (id:string, version:number) => apiFetch('/api/tasks/'+id, {method:'PATCH',body:JSON.stringify({version,status:'completed'})});
  for (const [id, version] of [['a',1],['b',1],['a',2],['c',1],['d',1],['b',2],['e',1]] as const) await patch(id,version);
  const original = await offlineStatus();
  // Match a pre-upgrade record: a UI error string, with no typed conflict field.
  const db = await new Promise<IDBDatabase>((resolve,reject)=>{const request=indexedDB.open('samgad-offline-v1',1);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
  await new Promise<void>((resolve,reject)=>{
    const tx=db.transaction('accounts','readwrite');const store=tx.objectStore('accounts');const request=store.get('first');
    request.onsuccess=()=>{const data=request.result; data.queue[0].error='המשימה השתנתה במכשיר אחר';store.put(data,'first');};
    tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);
  });db.close();
  online = true;
  const attempted:string[]=[];
  vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
    if(init?.method!=='PATCH')return Response.json(workspace);
    const id=url.split('/').at(-1)!;const {version}=JSON.parse(String(init.body));attempted.push(id+version);
    if(id==='a')return Response.json({error:'stale'},{status:409});
    if(id==='e')throw new TypeError('network unavailable');
    return Response.json({task:{id,version:version+1}});
  }));
  await syncPending();
  expect(attempted).toEqual(['a1','b1','c1','d1','b2','e1']);
  const queue=await offlineStatus();
  expect(queue.map(({id,blocked})=>[id,blocked])).toEqual([[original[0].id,true],[original[2].id,true],[original[6].id,false]]);
  expect(await discardBlocked(queue.map(op=>op.id))).toBe(2);
  expect((await offlineStatus()).map(op=>op.id)).toEqual([original[6].id]);
});

it('holds parent/occurrence dependencies and only discards what the user saw',async()=>{
  const rhythm={items:[{id:'item-a',assigneeIds:['first'],creatorId:'first'},{id:'item-b',assigneeIds:['first'],creatorId:'first'}],occurrences:[
    {id:'occ-a',itemId:'item-a',reports:{},completions:{},version:1},
    {id:'occ-b',itemId:'item-b',reports:{},completions:{},version:1},
  ]};
  const cache = (url:string)=>Response.json(url.startsWith('/api/rhythm?')?rhythm:workspace);
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>cache(url)));
  await apiFetch('/api/workspace');await apiFetch('/api/rhythm?month=2026-11');online=false;
  const patch=(path:string,body:unknown)=>apiFetch('/api/rhythm/'+path,{method:'PATCH',body:JSON.stringify(body)});
  await patch('items/item-a',{version:1,title:'same parent'});
  await patch('occurrences/occ-a',{version:2,done:true});
  await patch('occurrences/occ-b',{version:1,done:true});
  const [first,second]=await offlineStatus();
  online=true;const writes:string[]=[];
  vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
    if(init?.method!=='PATCH')return cache(url);
    writes.push(url);
    return url.endsWith('item-a')?Response.json({error:'stale'},{status:409}):Response.json({occurrence:{id:'occ-b',version:2}});
  }));
  await syncPending();
  expect(writes).toEqual(['/api/rhythm/items/item-a','/api/rhythm/occurrences/occ-b']);
  online=false;
  await patch('occurrences/occ-a',{version:3,done:false});
  expect(await discardBlocked([first.id,second.id])).toBe(0);
  const retained=await offlineStatus();
  expect(retained).toHaveLength(3);
  expect(retained.every(op=>op.blocked)).toBe(true);
  expect(await discardBlocked(retained.map(op=>op.id))).toBe(3);
  expect(await offlineStatus()).toEqual([]);
});

it('never overtakes an unknown acknowledgement and retries with the same request ID',async()=>{
  await apiFetch('/api/workspace');online=false;
  for(const id of ['a','b'])await apiFetch('/api/tasks/'+id,{method:'PATCH',body:JSON.stringify({version:1,status:'completed'})});
  online=true;const attempts:{id:string;key:string}[]=[];const commits=new Set<string>();
  vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
    if(init?.method!=='PATCH')return Response.json(workspace);
    const id=url.split('/').at(-1)!;const {clientRequestId:key}=JSON.parse(String(init.body));attempts.push({id,key});
    commits.add(key);
    if(attempts.length===1)return new Response('truncated',{status:200});
    return Response.json({task:{id,version:2}});
  }));
  await syncPending();expect(attempts.map(op=>op.id)).toEqual(['a']);expect(await offlineStatus()).toHaveLength(2);
  await syncPending();expect(attempts.map(op=>op.id)).toEqual(['a','a','b']);expect(attempts[0].key).toBe(attempts[1].key);
  expect(commits.size).toBe(2);expect(await offlineStatus()).toEqual([]);
});

it('lets a new task update sync while retaining seven held edits, without replaying stale data in the task list',async()=>{
 const server={...workspace,tasks:[{id:'old',version:9,status:'open'},{id:'new',version:1,status:'open'}]};
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json(server)));
 await apiFetch('/api/workspace');
 online=false;
 const change=(id:string,version:number)=>apiFetch('/api/tasks/'+id,{method:'PATCH',body:JSON.stringify({version,status:'completed'})});
 for(let v=1;v<=7;v++)await change('old',v);
 online=true;
 const calls=vi.fn(async(url:string,init?:RequestInit)=>{
  if(init?.method==='PATCH'){
   if(url.endsWith('/old'))return Response.json({error:'stale'},{status:409});
   server.tasks[1]={id:'new',version:2,status:'completed'};
   return Response.json({task:server.tasks[1]});
  }
  return Response.json(server);
 });
 vi.stubGlobal('fetch',calls);
 await syncPending();
 const seven=await offlineStatus();
 expect(seven).toHaveLength(7);expect(seven.every(q=>q.blocked)).toBe(true);
 calls.mockClear();
 await syncPending();
 expect(calls).toHaveBeenCalledTimes(1); // Refresh once to compare; never resend held writes.
 const fresh=await (await apiFetch('/api/workspace')).json();
 expect(fresh.tasks[0]).toMatchObject({version:9,status:'open'});
 expect((await change('old',9)).status).toBe(409);
 await change('new',1);await syncPending();
 expect(calls.mock.calls.filter(([,i])=>i?.method==='PATCH').map(([u])=>u)).toEqual(['/api/tasks/new']);
 expect((await offlineStatus()).map(q=>q.id)).toEqual(seven.map(q=>q.id));
});

it.each([404,422])('preserves a rejected operation (%s) but keeps unrelated updates moving',async(status)=>{
 await apiFetch('/api/workspace');online=false;
 for(const id of ['retired','separate'])await apiFetch('/api/tasks/'+id,{method:'PATCH',body:JSON.stringify({version:1,status:'completed'})});
 online=true;
 const writes:string[]=[];
 vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
  if(init?.method!=='PATCH')return Response.json(workspace);
  writes.push(url);
  if(url.endsWith('/retired'))return Response.json({error:'not available'},{status});
  return Response.json({task:{id:'separate',version:2}});
 }));
 await syncPending();
 expect(writes).toEqual(['/api/tasks/retired','/api/tasks/separate']);
 expect(await offlineStatus()).toEqual([expect.objectContaining({blocked:true,rejected:true,error:'not available'})]);
});

it('does not hold the outbox lock while a separate document request is in flight',async()=>{
 await apiFetch('/api/workspace');
 let complete!: (response:Response)=>void;
 let entered!:()=>void;const started=new Promise<void>(r=>{entered=r;});
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
  if(url==='/api/documents/document')return new Promise<Response>(r=>{complete=r;entered();});
  if(url==='/api/tasks/available')return Response.json({task:{id:'available',version:2}});
  return Response.json(workspace);
 }));
 const documents=apiFetch('/api/documents/document');await started;
 try{
   const updated = await Promise.race([
    apiFetch('/api/tasks/available',{method:'PATCH',body:JSON.stringify({version:1,status:'completed'})}),
    new Promise<null>(r=>setTimeout(()=>r(null),250)),
   ]);
   expect(updated?.ok).toBe(true);expect(await offlineStatus()).toHaveLength(0);
 }finally{ complete(Response.json({entry:{id:'document'}}));await documents; }
});

it('keeps an online update without a real acknowledgment and retries with the original request id',async()=>{
 await apiFetch('/api/workspace');
 const bodies:{clientRequestId:string}[]=[];
 let acknowledge=false;
 vi.stubGlobal('fetch',vi.fn(async(_url:string,init?:RequestInit)=>{
  if(init?.method!=='PATCH')return Response.json(workspace);
  bodies.push(JSON.parse(String(init.body)));
  return Response.json(acknowledge?{task:{id:'target',version:2}}:{ok:true});
 }));
 const result=await apiFetch('/api/tasks/target',{method:'PATCH',body:JSON.stringify({version:1,status:'completed'})});
 expect(result.headers.get('X-Samgad-Queued')).toBe('1');
 await syncPending();expect(await offlineStatus()).toHaveLength(1);
 acknowledge=true;
 await syncPending();expect(await offlineStatus()).toHaveLength(0);
 expect(new Set(bodies.map(b=>b.clientRequestId)).size).toBe(1);
});

it('opens the saved workspace during a server outage but still respects a permission error', async () => {
  await apiFetch('/api/workspace');
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({error:'unavailable'},{status:503})));
  expect(await (await apiFetch('/api/workspace')).json()).toMatchObject(workspace);
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({error:'denied'},{status:403})));
  expect((await apiFetch('/api/workspace')).status).toBe(403);
});

it('acknowledges a created rhythm task even when the follow-up read fails and lets the other writes through', async () => {
  await apiFetch('/api/workspace');online=false;
  await apiFetch('/api/rhythm/items',{method:'POST',body:JSON.stringify({title:'Independent item'})});
  await apiFetch('/api/tasks',{method:'POST',body:JSON.stringify({title:'Other task'})});
  online=true;
  const seen:string[]=[];
  vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
    if (init?.method==='POST') {
      seen.push(url);
      return url.includes('rhythm') ? Response.json({item:{id:'created'}}) : Response.json({task:{id:'other'}});
    }
    return url.includes('rhythm') ? new Response(null,{status:503}) : Response.json(workspace);
  }));
  await syncPending();
  expect(seen).toEqual(['/api/rhythm/items','/api/tasks']);
  expect(await offlineStatus()).toHaveLength(0);
});

it('holds dependent occurrence on failed ID lookup without blocking an independent edit', async () => {
  await apiFetch('/api/workspace');online=false;
  await apiFetch('/api/rhythm/items',{method:'POST',body:JSON.stringify({title:'Item'})});
  const [create]=await offlineStatus();
  await apiFetch('/api/rhythm/occurrences/local-'+create.id,{method:'PATCH',body:JSON.stringify({version:1,done:true})});
  await apiFetch('/api/tasks',{method:'POST',body:JSON.stringify({title:'Other task'})});
  online=true;
  const writes:string[]=[];
  vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
    if (init?.method) {
      writes.push(url);
      return url.includes('rhythm') ? Response.json({item:{id:'created'}}) : Response.json({task:{id:'other'}});
    }
    return url.includes('rhythm') ? new Response(null,{status:503}) : Response.json(workspace);
  }));
  await syncPending();
  expect(writes).toEqual(['/api/rhythm/items','/api/tasks']);
  expect((await offlineStatus()).map(op=>op.url)).toEqual(['/api/rhythm/items','/api/rhythm/occurrences/local-'+create.id]);
});

it('reconciles an older conflict automatically only after the live value matches, without overwriting',async()=>{
 await apiFetch('/api/workspace');online=false;
 await apiFetch('/api/tasks/x',{method:'PATCH',body:JSON.stringify({version:1,status:'completed'})});
 let status='open';online=true;
 const write=vi.fn();
 vi.stubGlobal('fetch',vi.fn(async(_url:string,init?:RequestInit)=>{
  if(init?.method==='PATCH'){write();return Response.json({error:'conflict'},{status:409});}
  return Response.json({...workspace,tasks:[{id:'x',version:5,title:'Example',status}]});
 }));
 await syncPending();await syncPending();
 expect(await offlineStatus()).toHaveLength(1);
 status='completed';await syncPending();
 expect(await offlineStatus()).toHaveLength(0);
 expect(write).toHaveBeenCalledTimes(1);
});

it('requires the exact reviewed version before replaying a conflicting write',async()=>{
 await apiFetch('/api/workspace');online=false;
 await apiFetch('/api/tasks/x',{method:'PATCH',body:JSON.stringify({version:1,status:'completed'})});
 const [original]=await offlineStatus();
 let v=5;let status='open';online=true; const writes: {version:number;clientRequestId:string;status:string}[]=[];
 vi.stubGlobal('fetch',vi.fn(async(_url:string,init?:RequestInit)=>{
  if(init?.method==='PATCH'){
   const data=JSON.parse(String(init.body));writes.push(data);
   if(data.version!==v)return Response.json({error:'conflict'},{status:409});
   v++;status=data.status;return Response.json({task:{id:'x',version:v,status}});
  }
  return Response.json({...workspace,tasks:[{id:'x',version:v,title:'Example',status}]});
 }));
 await syncPending();
 const first=(await inspectConflict(original.id))!;
 expect(first).toMatchObject({version:5,matches:false,fields:[{label:'מצב',server:'פתוחה',local:'בוצעה'}]});
 v=6;
 await expect(retryReviewedConflict(first)).rejects.toThrow('המצב בשרת השתנה');
 expect(writes).toHaveLength(1);
 const updated=(await inspectConflict(original.id))!;
 await retryReviewedConflict(updated);
 expect(writes.map(row=>row.version)).toEqual([1,6]);
 expect(writes[1].clientRequestId).not.toBe(writes[0].clientRequestId);
 expect(await offlineStatus()).toHaveLength(0);
});

it('keeps approval-sensitive operations and another organization’s conflicts out of automatic resolution',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json({...workspace,user:{...workspace.user,organizationId:'original'}})));
 await apiFetch('/api/workspace');online=false;
 await apiFetch('/api/tasks/x',{method:'PATCH',body:JSON.stringify({version:1,status:'completed'})});
 let org='original';online=true;
 vi.stubGlobal('fetch',vi.fn(async(_url:string,init?:RequestInit)=>{
  if(init?.method==='PATCH')return Response.json({error:'conflict'},{status:409});
  return Response.json({...workspace,user:{...workspace.user,organizationId:org},tasks:[{id:'x',title:'Example',version:5,status:'pending_review'}]});
 }));
 await syncPending();await syncPending();expect(await offlineStatus()).toHaveLength(1);
 org='new';await syncPending();
 const [op]=await offlineStatus();expect(op.conflict).toBe(true);
 await expect(inspectConflict(op.id)).rejects.toThrow('לא ניתן לאמת');
});

it('recognizes a matching saved rhythm completion but does not remove a different performedOn date',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json(workspace)));
 await apiFetch('/api/workspace');online=false;
 await apiFetch('/api/rhythm/occurrences/occ',{method:'PATCH',body:JSON.stringify({version:1,done:true,performedOn:'2026-11-25'})});
 online=true;
 vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
  if(init?.method==='PATCH')return Response.json({error:'conflict'},{status:409});
  if(url.includes('rhythm'))return Response.json({items:[{id:'item',creatorId:'first',assigneeIds:['first'],title:'Example'}],occurrences:[{id:'occ',itemId:'item',version:5,completions:{first:'2026-11-24T10:00:00.000Z'}}]});
  return Response.json(workspace);
 }));
 await syncPending();await syncPending();
 const [op]=await offlineStatus();expect(op.conflict).toBe(true);
 expect(await inspectConflict(op.id)).toMatchObject({matches:false,fields:[{server:'בוצעה · 2026-11-24',local:'בוצעה · 2026-11-25'}]});
});

it('keeps a queued recurring approval distinct until it syncs exactly once',async()=>{
 const month='/api/rhythm?month=2026-12';
 const report='2026-12-04T07:00:00.000Z';
 const occurrence={id:'queued-occ',itemId:'queued-item',version:1,done:false,reports:{recipient:report},completions:{}};
 let serverRow:typeof occurrence={...occurrence};
 const response=()=>Response.json({items:[{id:'queued-item',creatorId:'first',assigneeIds:['recipient']}],occurrences:[serverRow]});
 const patch=vi.fn(async (url:string,init:RequestInit)=>{
  expect(url).toBe('/api/rhythm/occurrences/queued-occ');
  expect(JSON.parse(String(init.body))).toMatchObject({version:1,recipientId:'recipient',done:true,review:'approve'});
  serverRow={...serverRow,version:2,done:true,completions:{recipient:report}};
  return Response.json({occurrence:serverRow});
 });
 vi.stubGlobal('fetch',vi.fn(async (url:string,init?:RequestInit)=>init?.method==='PATCH'?patch(url,init):url===month?response():Response.json(workspace)));
 await apiFetch('/api/workspace');
 await apiFetch(month);
 online=false;
 const saved=await apiFetch('/api/rhythm/occurrences/queued-occ',{method:'PATCH',body:JSON.stringify({version:1,recipientId:'recipient',done:true,review:'approve'})});
 expect(saved.headers.get('X-Samgad-Queued')).toBe('1');
 expect(await offlineStatus()).toHaveLength(1);
 expect((await (await apiFetch(month)).json()).occurrences[0]).toMatchObject({approvalPendingSync:true,completions:{recipient:report}});
 expect(patch).not.toHaveBeenCalled();
 online=true;
 await syncPending();
 await syncPending();
 expect(patch).toHaveBeenCalledOnce();
 expect(await offlineStatus()).toHaveLength(0);
 const confirmed=(await (await apiFetch(month)).json()).occurrences[0];
 expect(confirmed).toMatchObject({version:2,done:true,completions:{recipient:report}});
 expect(confirmed.approvalPendingSync).toBeUndefined();
});

it('loads the online document catalog even when local storage fails, without masking an auth rejection',async()=>{
 await apiFetch('/api/workspace');
 vi.stubGlobal('indexedDB',{open:()=>{throw Error('storage disabled');}});
 const catalog={entries:[{id:'synthetic',title:'fixture'}],folders:[]};
 const network=vi.fn().mockResolvedValueOnce(Response.json(catalog)).mockResolvedValueOnce(Response.json({error:'login'},{status:401}));
 vi.stubGlobal('fetch',network);
 expect(await (await apiFetch('/api/documents')).json()).toEqual(catalog);
 expect((await apiFetch('/api/documents')).status).toBe(401);
 expect(network).toHaveBeenCalledTimes(2);
});
