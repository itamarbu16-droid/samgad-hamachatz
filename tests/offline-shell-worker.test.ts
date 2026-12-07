import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';

const code = readFileSync('public/sw.js', 'utf8');
const origin = 'https://app.example';
const shell = (suffix: string) => new Response('<html><link href="/_next/static/'+suffix+'.css"><script src="/_next/static/'+suffix+'.js"></script></html>', {headers: {'content-type':'text/html'}});
function worker() {
  const listeners = new Map<string, (event: Record<string, unknown>) => void>();
  const stored = new Map<string, Response>();
  const key = (url: string | Request) => new URL(typeof url === 'string' ? url : url.url, origin).href;
  const cache = {match: async (url: string | Request) => stored.get(key(url))?.clone(), put: async (url: string | Request, response: Response) => { stored.set(key(url),response); }};
  const network = vi.fn<(input: string | Request) => Promise<Response>>();
  runInNewContext(code, {
    self: {addEventListener: (n: string, f: (event: Record<string, unknown>) => void) => listeners.set(n,f), skipWaiting: async () => {}, clients: {claim: async () => {}}, location: {origin}},
    caches: {open:async()=>cache}, fetch:network, URL, Response, AbortController, setTimeout, clearTimeout,
  });
  const fire = (name: string, details = {}) => {
    const pending: Promise<unknown>[] = [];
    let result: Promise<Response> | undefined;
    listeners.get(name)!({...details, waitUntil:(p:Promise<unknown>)=>pending.push(p), respondWith:(p:Promise<Response>)=>result=p});
    return {done:Promise.all(pending),result};
  };
  const nav = (path: string) => fire('fetch', {request:{url:origin+path, method:'GET', mode:'navigate'}});
  return {cache, network, fire, nav, key};
}
it('activates even if one optional route is unavailable, and primes both workspace entries', async () => {
  const w = worker();
  w.network.mockImplementation(async input => {
    const path = new URL(w.key(input)).pathname;
    if (path === '/deputies') return new Response(null,{status:503});
    return path === '/' ? shell('kept') : new Response('asset');
  });
  await w.fire('install').done;
  await w.fire('activate').done;
  const ack = vi.fn();
  await w.fire('message',{data:{type:'PRECACHE',path:'/'},ports:[{postMessage:ack}]}).done;
  expect(ack).toHaveBeenCalledWith({ok:true});
  expect(await w.cache.match('/_next/static/kept.js')).toBeDefined();
  expect(await w.cache.match('/deputies')).toBeUndefined();
});
it('keeps a complete old shell if a new page references an unavailable asset', async () => {
  const w = worker();
  await w.cache.put('/',shell('old'));
  w.network.mockImplementation(async input => w.key(input).includes('/_next/static/') ? new Response(null,{status:404}) : shell('new'));
  const online=w.nav('/?view=tasks'); expect(await (await online.result!).text()).toContain('new.js'); await online.done;
  w.network.mockRejectedValue(Error('offline'));
  expect(await (await w.nav('/?view=tasks').result!).text()).toContain('old.js');
});
it('uses offline shell on outage, but does not hide an access denial or cache private API', async () => {
  const w = worker();
  await w.cache.put('/deputies',shell('saved'));
  w.network.mockResolvedValue(new Response(null,{status:503}));
  expect(await (await w.nav('/deputies?view=updates').result!).text()).toContain('saved.js');
  w.network.mockResolvedValue(new Response(null,{status:403}));
  expect((await w.nav('/deputies').result!).status).toBe(403);
  expect(w.nav('/api/workspace').result).toBeUndefined();
});
