import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { apiFetch, discardBlocked, offlineStatus, syncPending } from '../src/lib/offline';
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
