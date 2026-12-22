import {DOCUMENT_REQUEST_TIMEOUT_MS} from './document-uploads';
// Durable, account-scoped outbox. Authentication tokens never enter browser storage.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>; // API snapshots contain heterogeneous entity records.
export type Pending = { id: string; url: string; method: string; body: Row; title: string; error?: string; conflict?: true; rejected?: true; recoveryOriginal?: Row };
type State = { user: Row; snapshots: Record<string, Row>; queue: Pending[] };
const DB = 'samgad-offline-v1';
const ACTIVE = 'samgad-offline-account';
const rhythmRecoveryLastRun = new Map<string,number>();
let fallbackLock: Promise<unknown> = Promise.resolve();
export function locked<T>(fn: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request(DB, fn);
  const next = fallbackLock.then(fn, fn); fallbackLock = next.catch(() => {}); return next;
}
async function database() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('accounts');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(Error('לא ניתן לשמור במכשיר. בדקו שהדפדפן מאפשר אחסון מקומי'));
  });
}
async function read(account?: string): Promise<State | null> {
  const user = account || localStorage.getItem(ACTIVE); if (!user) return null;
  const db = await database();
  try { return await new Promise((resolve, reject) => {
    const tx = db.transaction('accounts'); const r = tx.objectStore('accounts').get(user);
    r.onsuccess = () => resolve(r.result || null); r.onerror = () => reject(r.error);
  }); } finally { db.close(); }
}
async function write(state: State) {
  const db = await database();
  try { await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('accounts', 'readwrite'); tx.objectStore('accounts').put(state, state.user.id);
    tx.oncomplete = () => resolve(); tx.onabort = tx.onerror = () => reject(Error('השמירה במכשיר נכשלה. השינוי לא נשמר'));
  }); } finally { db.close(); }
  window.dispatchEvent(new Event('samgad:offline'));
}
const json = (body: unknown, status = 200, queued = false) => Response.json(body, { status, headers: queued ? { 'X-Samgad-Queued': '1' } : {} });
const cachesSnapshot = (url: string) => url === '/api/workspace' || url.startsWith('/api/rhythm?') || url === '/api/documents';
const queueable = (url: string, method: string) => method === 'POST' && ['/api/tasks', '/api/rhythm/items'].includes(url) || method === 'PATCH' && /^\/api\/(tasks|rhythm\/(items|occurrences))\/[^/]+$/.test(url);
export function requestTimeoutMs(url:string,method='GET') {
 return ['POST','PATCH'].includes(method)&&/^\/api\/documents(?:\/[^/?]+)?$/.test(url)?DOCUMENT_REQUEST_TIMEOUT_MS:12000;
}
async function network(url: string, init?: RequestInit) {
  return fetch(url, { ...init, signal: init?.signal || AbortSignal.timeout(requestTimeoutMs(url,init?.method)) });
}
export function project(snapshot: Row, queue: Pending[], user: Row): Row {
  const data = structuredClone(snapshot);
  for (const op of queue) {
    const b = op.body, id = op.url.split('/').pop()!, now = new Date().toISOString();
    if (op.url.startsWith('/api/tasks') && data.tasks) {
      if (op.method === 'POST') data.tasks.unshift({ ...b, id: `local-${op.id}`, creatorId: user.id, status: 'open', priority: 'normal', dueDate: null, description: '', comments: [], createdAt: now, updatedAt: now, version: 1, ...b });
      else { const row = data.tasks.find((r: Row) => r.id === id); if (row) {
        const status = b.status === 'completed' && row.status !== 'pending_review' && row.ownerId !== row.creatorId && user.id !== row.creatorId && !user.permissions?.editAll ? 'pending_review' : b.status || row.status;
        Object.assign(row, b, { status, version: b.version + 1 });
      } }
    }
    if (op.url.startsWith('/api/rhythm/items') && data.items) {
      if (op.method === 'POST') {
        const item = { description: '', frequency: 'once', completionMode: 'individual', category: 'task', hasDeadline: false, archived: false, important: false, manualUrgent: false, endDate: null, ...b, id: `local-${op.id}`, creatorId: user.id, assigneeIds: b.recipientIds?.length ? b.recipientIds : [user.id], version: 1 };
        data.items.unshift(item);
        data.occurrences.unshift({ id: `local-${op.id}`, itemId: item.id, dueDate: b.startDate || data.today, done: false, urgent: item.manualUrgent, version: 1, reports: {}, completions: {}, completedAt: null, completedBy: null });
      } else {
        const row = data.items.find((r: Row) => r.id === id);
        if (row) {
          const reassign = b.recipientIds && JSON.stringify(b.recipientIds) !== JSON.stringify(row.assigneeIds);
          Object.assign(row, b, { assigneeIds: b.recipientIds || row.assigneeIds, version: b.version + 1 });
          for (const o of data.occurrences.filter((r: Row) => r.itemId === id)) {
            o.version++; if (b.startDate) o.dueDate = b.startDate;
            if (reassign) Object.assign(o, { reports: {}, completions: {}, done: false });
          }
        }
      }
    }
    if (op.url.startsWith('/api/rhythm/occurrences/') && data.occurrences) {
      const row = data.occurrences.find((r: Row) => r.id === id), item = row && data.items.find((r: Row) => r.id === row.itemId);
      if (!row || !item) continue;
      if (b.review === 'approve') row.approvalPendingSync = true;
      for (const recipient of b.recipientIds || [b.recipientId || user.id]) {
        if (b.review === 'reject' || !b.done) { delete row.reports[recipient]; delete row.completions[recipient]; }
        else if (b.review === 'approve' || recipient === item.creatorId) row.completions[recipient] = b.review === 'approve' ? row.reports[recipient] || now : typeof b.performedOn === 'string' ? b.performedOn + 'T12:00:00+02:00' : now;
        else row.reports[recipient] = typeof b.performedOn === 'string' ? b.performedOn + 'T12:00:00+02:00' : now;
      }
      row.done = item.completionMode === 'shared' ? item.assigneeIds.some((x: string) => row.completions[x]) : item.assigneeIds.every((x: string) => row.completions[x]);
      row.version = b.version + 1;
    }
  }
  return data;
}
type WriteTarget =
  | { kind: 'task' | 'item'; id: string }
  | { kind: 'occurrence'; id: string; itemId?: string };

function writeTarget(state: State, op: Pending): WriteTarget {
  const id = op.method === 'POST' ? `local-${op.id}` : op.url.split('/').pop()!;
  if (op.url.startsWith('/api/tasks')) return { kind: 'task', id };
  if (op.url.startsWith('/api/rhythm/items')) return { kind: 'item', id };
  // Old queues already have this mapping in their account-scoped snapshots.
  const itemId = id.startsWith('local-') ? id : Object.values(state.snapshots)
    .map(snapshot => snapshot.occurrences?.find((row: Row) => row.id === id)?.itemId)
    .find((value): value is string => typeof value === 'string');
  return { kind: 'occurrence', id, itemId };
}
function acknowledges(result: Row | null, op: Pending, target: WriteTarget): boolean {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return false;
  const row = target.kind === 'task' ? result.task : target.kind === 'item' ? result.item : result.occurrence;
  return op.method === 'POST' ? typeof row?.id === 'string' && Boolean(row.id)
    : row?.id === target.id && Number.isInteger(row.version);
}
function intersects(a: WriteTarget, b: WriteTarget): boolean {
  if (a.kind === b.kind) return a.id === b.id;
  if (a.kind === 'task' || b.kind === 'task') return false;
  const item = a.kind === 'item' ? a : b;
  const occurrence = a.kind === 'occurrence' ? a : b;
  // An item edit can change all its occurrences. Hold conservatively if the
  // cached parent is unknown, but unrelated occurrences are independently versioned.
  return occurrence.kind === 'occurrence' && (!occurrence.itemId || occurrence.itemId === item.id);
}
function blockedChanges(state: State) {
  const held: WriteTarget[] = [];
  const ids = new Set<string>();
  for (const op of state.queue) {
    const target = writeTarget(state, op);
    if (op.conflict || op.rejected || held.some(other => intersects(other, target))) {
      held.push(target); ids.add(op.id);
    }
  }
  return ids;
}
function visibleQueue(state: State) {
  const blocked = blockedChanges(state);
  return state.queue.filter(op => !blocked.has(op.id));
}
const taskFields: Record<string, string> = {
  title: 'כותרת', description: 'תיאור', ownerId: 'אחראי', domainId: 'תחום', companyId: 'פלוגה',
  priority: 'עדיפות', status: 'מצב', dueDate: 'תג״ב', blockerReason: 'סיבת עיכוב', requiresReview: 'נדרש אישור',
};
const itemFields: Record<string, string> = {
  title: 'כותרת', description: 'תיאור', important: 'חשוב', manualUrgent: 'דחוף',
  archived: 'הועבר לארכיון', category: 'קטגוריה', hasDeadline: 'יש תג״ב', startDate: 'מועד', recipientIds: 'אחראים',
};
const stateLabels: Record<string, string> = {
  open: 'פתוחה', in_progress: 'בביצוע', blocked: 'חסומה', pending_review: 'ממתינה לאישור',
  completed: 'בוצעה', archived: 'בארכיון', task: 'משימה', point: 'נקודה לעיסוק',
  urgent: 'דחופה', normal: 'רגילה', high: 'גבוהה', low: 'נמוכה',
};
type ConflictValue = string | number | boolean | null | string[];
export type ConflictReview = {
  id: string; title: string; version: number;
  fields: { label: string; server: string; local: string }[];
  matches: boolean;
};
function sameScope(state: State, workspace: Row) {
  return workspace.user?.id === state.user.id &&
    (!state.user.organizationId || workspace.user.organizationId === state.user.organizationId);
}
function sameValue(a: unknown, b: unknown) {
  return Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x,i)=>x===b[i]) : a === b;
}
function reviewValue(value: ConflictValue, field: string, workspace: Row, rhythm: Row | null): string {
  if (value === null || value === '') return 'ריק';
  const resolve = (id: string) => {
    const rows = field === 'domainId' ? workspace.domains : field === 'companyId' ? workspace.companies : rhythm?.people || workspace.users;
    return rows?.find((r: Row) => r.id === id)?.name || 'לא זמין בתצוגה';
  };
  if (Array.isArray(value)) return value.length ? value.map(resolve).join(', ') : 'ללא';
  if (typeof value === 'boolean') return value ? 'כן' : 'לא';
  if (typeof value === 'string' && ['ownerId','domainId','companyId','recipientIds'].includes(field)) return resolve(value);
  if (typeof value === 'string' && ['status','priority','category'].includes(field)) return stateLabels[value] || value;
  return String(value);
}
function conflictReview(state: State, op: Pending, workspace: Row, rhythm: Row | null): ConflictReview | null {
  const target=writeTarget(state,op);
  if (!op.conflict || op.method!=='PATCH' || target.id.startsWith('local-')) return null;
  const row=target.kind==='task' ? workspace.tasks?.find((r: Row)=>r.id===target.id)
    : (target.kind==='item' ? rhythm?.items : rhythm?.occurrences)?.find((r: Row)=>r.id===target.id);
  const item=target.kind==='occurrence' && rhythm?.items?.find((r: Row)=>r.id===row?.itemId);
  if (!row || !Number.isInteger(row.version) || (target.kind==='occurrence' && !item)) return null;
  const {version: originalVersion, clientRequestId, ...body}=op.body;
  void clientRequestId;
  if (!Number.isInteger(originalVersion) || row.version < originalVersion || (target.kind==='occurrence' && body.review)) return null;
  const fields: ConflictReview['fields'] = [];
  let matches = true;
  function add(label: string, current: ConflictValue, requested: ConflictValue, field: string) {
    matches &&= sameValue(current,requested);
    fields.push({label,server:reviewValue(current,field,workspace,rhythm),local:reviewValue(requested,field,workspace,rhythm)});
  }
  if (target.kind==='occurrence') {
    if (Object.keys(body).some(key=> !['done','recipientId','recipientIds','performedOn'].includes(key)) || typeof body.done!=='boolean') return null;
    const recipients: unknown = body.recipientIds ?? [body.recipientId ?? state.user.id];
    if (!Array.isArray(recipients) || !recipients.length || recipients.some(id=>typeof id!=='string' || !item.assigneeIds.includes(id))) return null;
    for (const id of new Set<string>(recipients)) {
      if (id!==state.user.id && !workspace.user.permissions?.editAll) return null;
      const isCreator=id===item.creatorId;
      const saved=isCreator ? row.completions?.[id] : row.reports?.[id];
      // For an assigned user, a new report must never automatically stand in for a prior approval.
      if (!isCreator && row.completions?.[id]) return null;
      const date = typeof saved==='string' ? saved.slice(0,10) : null;
      const current = saved ? (isCreator ? 'בוצעה' : 'דווחה')+(date ? ' · '+date : '') : 'לא בוצעה';
      const requested = body.done ? (isCreator ? 'בוצעה' : 'דווחה')+(body.performedOn ? ' · '+body.performedOn : '') : 'לא בוצעה';
      matches &&= Boolean(saved)===body.done && (!body.performedOn || date===body.performedOn);
      const person = rhythm?.people?.find((r: Row)=>r.id===id)?.name;
      fields.push({label: person ? 'ביצוע · '+person : 'ביצוע', server: current, local: requested});
    }
  } else {
    const labels=target.kind==='task'?taskFields:itemFields;
    for (const [field,value] of Object.entries(body)) {
      if (!Object.prototype.hasOwnProperty.call(labels,field)) return null;
      const current=row[field==='recipientIds'?'assigneeIds':field];
      if (current===undefined || value===undefined) return null;
      add(labels[field],current,value,field);
    }
  }
  if (!fields.length) return null;
  return {id:op.id,title:(target.kind==='occurrence'?item.title:row.title)||op.title,version:row.version,fields,matches:matches&&row.version>originalVersion};
}
async function currentConflictSources(state: State, op: Pending) {
  if (!navigator.onLine) throw Error('יש להתחבר לאינטרנט כדי להשוות');
  const identity=await network('/api/workspace',{cache:'no-store'});
  const workspace=identity.ok?await identity.json().catch(()=>null):null;
  if (!workspace || !sameScope(state,workspace) || workspace.user.permissions?.guest) throw Error('לא ניתן לאמת את החשבון כרגע');
  let rhythm: Row | null=null;
  if (writeTarget(state,op).kind!=='task') {
    const response=await network('/api/rhythm?month='+new Date().toISOString().slice(0,7),{cache:'no-store'});
    if (response.ok) rhythm=await response.json().catch(()=>null);
  }
  return {workspace,rhythm};
}
function firstConflict(state: State,id: string) {
  const index=state.queue.findIndex(op=>op.id===id && op.conflict);
  if(index<0) return null;
  const op=state.queue[index], target=writeTarget(state,op);
  return state.queue.slice(0,index).some(other=>intersects(target,writeTarget(state,other)))?null:op;
}
export async function inspectConflict(id: string) {
  return locked(async()=>{
    const state=await read(), op=state && firstConflict(state,id);
    if (!state || !op) return null;
    const {workspace,rhythm}=await currentConflictSources(state,op);
    return conflictReview(state,op,workspace,rhythm);
  });
}
export async function retryReviewedConflict(review: ConflictReview) {
  await locked(async()=>{
    const state=await read(), op=state && firstConflict(state,review.id);
    if (!state || !op) throw Error('השינוי כבר טופל או ממתין לשינוי קודם');
    const {workspace,rhythm}=await currentConflictSources(state,op);
    const current=conflictReview(state,op,workspace,rhythm);
    if (!current || JSON.stringify(current)!==JSON.stringify(review)) throw Error('המצב בשרת השתנה. בדוק שוב לפני שמירה');
    if (current.matches) {
      state.queue=state.queue.filter(entry=>entry.id!==op.id);
    } else {
      // Only this explicitly reviewed write is rebased. The server still
      // enforces authorization and checks the fresh version atomically.
      op.recoveryOriginal ||= structuredClone(op.body);
      op.body={...op.body,version:current.version,clientRequestId:crypto.randomUUID()};
      delete op.conflict; delete op.error;
    }
    await write(state);
  });
  await syncPending();
  window.dispatchEvent(new Event('samgad:saved'));
}
export async function offlineStatus() {
  const state = await read();
  if (!state) return [];
  const blocked = blockedChanges(state);
  return state.queue.map(op => ({ ...op, blocked: blocked.has(op.id) }));
}
export async function clearOffline() {
  await locked(async () => {
    const state = await read(); if (state?.queue.length) throw Error('יש שינויים שממתינים לסנכרון. יש לסנכרן לפני יציאה');
    const db = await database(); await new Promise<void>((resolve, reject) => { const tx = db.transaction('accounts', 'readwrite'); if (state) tx.objectStore('accounts').delete(state.user.id); tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); }); db.close(); localStorage.removeItem(ACTIVE);
  });
}
export async function discardBlocked(ids: string[]) {
  const selected = new Set(ids);
  const removed = await locked(async () => {
    const state = await read(); if (!state) return 0;
    const blocked = blockedChanges(state);
    // Never remove a conflict while leaving a newly queued dependent write runnable.
    if ([...blocked].some(id => !selected.has(id))) return 0;
    const count = state.queue.length;
    state.queue = state.queue.filter(op => !selected.has(op.id) || !blocked.has(op.id));
    if (state.queue.length !== count) await write(state);
    return count - state.queue.length;
  });
  if (removed) window.dispatchEvent(new Event('samgad:saved'));
  return removed;
}
export async function discardPending(ids: string[]) {
  // Discard only entries actually shown before confirmation, not later edits.
  const selected = new Set(ids);
  await locked(async () => {
    const state = await read(); if (!state) return;
    if (state.queue.some(op => !selected.has(op.id))) return;
    state.queue = [];
    await write(state);
  });
  window.dispatchEvent(new Event('samgad:saved'));
}
export async function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  const method = init?.method || 'GET';
  // The library catalog is read-only, so an unavailable/slow local store must
  // not make an ordinary authenticated online request wait behind the outbox.
  // Keep the offline snapshot as a best-effort, account-scoped copy.
  if(method==='GET'&&url==='/api/documents'&&navigator.onLine){
    let account:string|null=null;
    try{account=localStorage.getItem(ACTIVE);}catch{/* network remains available */}
    try{
      const response=await network(url,init);
      if(response.ok&&account){
        const snapshot=response.clone();
        void locked(async()=>{
          if(localStorage.getItem(ACTIVE)!==account)return;
          const state=await read(account!);
          if(!state||state.user.id!==account||localStorage.getItem(ACTIVE)!==account)return;
          const body=await snapshot.json();
          if(!Array.isArray(body.entries)||!Array.isArray(body.folders))return;
          state.snapshots[url]=body;
          await write(state);
        }).catch(()=>{});
      }
      // Never hide a server-side authorization rejection behind a snapshot.
      if(response.status<500)return response;
    }catch{/* fall back to previously saved catalog if available */}
    try{
      const state=await locked(()=>read());
      if(state?.user.id===account&&state?.snapshots[url])return json(state.snapshots[url]);
    }catch{/* storage unavailable */}
    return json({error:'לא ניתן לטעון כרגע. בדקו את החיבור ונסו שוב'},503);
  }
  // Network calls that never read or write the outbox must not hold its
  // lock, particularly slow document requests on a mobile connection.
  if (!queueable(url, method) && !(method === 'GET' && cachesSnapshot(url))) {
    if (!navigator.onLine) return method === 'GET'
      ? json({ error: 'לפעולה הזאת דרוש חיבור לאינטרנט' }, 503)
      : json({ error: 'לפעולה הזאת דרוש אינטרנט. משימות ונקודות לעיסוק זמינות גם אופליין' }, 503);
    if (method !== 'GET') return network(url, init);
    try { return await network(url, init); }
    catch { return json({ error: 'לא ניתן לטעון כרגע. בדקו את החיבור ונסו שוב' }, 503); }
  }
  return locked(async () => {
    let state = await read();
    if (method === 'GET') {
      let response: Response;
      try { if (!navigator.onLine) throw Error("offline"); response = await network(url, init); }
      catch {
        if (state?.snapshots[url]) return json(project(state.snapshots[url], visibleQueue(state), state.user));
        return json({ error: 'המידע הזה טרם נשמר במכשיר. יש לפתוח אותו פעם אחת עם אינטרנט' }, 503);
      }
      if (response.status >= 500 && state?.snapshots[url])
        return json(project(state.snapshots[url], visibleQueue(state), state.user));
      if (response.ok) {
        const body = await response.clone().json().catch(() => null);
        if (!body || (url === '/api/workspace' && typeof body.user?.id !== 'string'))
          return state?.snapshots[url] && !response.redirected
            ? json(project(state.snapshots[url], visibleQueue(state), state.user))
            : json({ error: 'לא התקבל מידע תקין מהשרת. נסו שוב כשהחיבור יציב' }, 503);
        if (url === '/api/workspace') {
          if (!state || state.user.id !== body.user.id) state = await read(body.user.id) || { user: body.user, snapshots: {}, queue: [] };
          state.user=body.user;
          localStorage.setItem(ACTIVE, body.user.id);
        }
        if (state) { state.snapshots[url] = body; await write(state); return json(project(body, visibleQueue(state), state.user)); }
      }
      // A real auth rejection must never be masked by cached account data.
      return response;
    }
    if (!state) return json({ error: 'יש לפתוח את מרחב העבודה עם אינטרנט לפני עבודה אופליין' }, 503);
    if (url.includes('/local-') && !state.queue.some(q => `local-${q.id}` === url.split('/').pop() && q.method === 'POST')) return json({ error: 'יש להתחבר לאינטרנט כדי לרענן את המשימה שסונכרנה' }, 409);
    const body = JSON.parse(String(init?.body || '{}'));
    body.clientRequestId ||= crypto.randomUUID();
    const op: Pending = { id: crypto.randomUUID(), url, method, body, title: body.title || 'עדכון ביצוע / משימה' };
    const blocked = blockedChanges(state);
    if (navigator.onLine && blocked.size > 0 && state.queue.some(entry => blocked.has(entry.id) && intersects(writeTarget(state,entry),writeTarget(state,op))))
      return json({ error: 'יש שינוי שלא סונכרן באותה משימה. פתחו את פרטי הסנכרון לפני שינוי נוסף במשימה הזאת' },409);
    // Persist before attempting any network request; a closed tab cannot lose this edit.
    const hadPending = state.queue.length > 0;
    state.queue.push(op); await write(state);
    if (navigator.onLine && !hadPending) {
      try {
        const response = await network(url, { ...init, body: JSON.stringify(body) });
        const result = await response.clone().json().catch(() => null);
        const definitive = response.status >= 400 && response.status < 500 &&
          ![401, 408, 425, 429].includes(response.status) && typeof result?.error === 'string';
        if ((response.ok && acknowledges(result,op,writeTarget(state,op))) || definitive) {
          state.queue = state.queue.filter(q => q.id !== op.id); await write(state);
          return response;
        }
      } catch { /* The durable outbox retains requests with uncertain delivery. */ }
    }
    queueMicrotask(() => void syncPending().catch(() => {}));
    return json({ queued: true }, 200, true);
  });
}
export async function syncPending() {
  if (!navigator.onLine) return;
  await locked(async () => {
    const state = await read(); if (!state?.queue.length) return;
    const first = visibleQueue(state)[0];
    const alreadyHeld=state.queue.find(op=>op.conflict);
    const candidate=first || alreadyHeld;
    if (!candidate) return;
    // Check account identity before replay, even if cookies changed in another tab.
    let identity: Response;
    try { identity = await network('/api/workspace', { cache: 'no-store' }); }
    catch { if(first){first.error = 'לא ניתן להגיע לשרת כרגע. השינויים שמורים במכשיר'; await write(state);} return; }
    if (!identity.ok) { if(first){first.error = identity.status === 401 ? 'יש להתחבר מחדש כדי לסנכרן; השינויים שמורים במכשיר' : 'לא ניתן לאמת הרשאות. השינויים נשמרו'; await write(state);} return; }
    const workspace = await identity.json().catch(() => null);
    if (typeof workspace?.user?.id !== 'string') { if(first){first.error = 'לא ניתן לאמת את החיבור כרגע. השינויים שמורים במכשיר'; await write(state);} return; }
    if (!sameScope(state,workspace)) { if(first){first.error = 'השינויים שייכים לחשבון אחר. יש לחזור לחשבון המקורי'; await write(state);} return; }
    const held: WriteTarget[] = [];
    let changed = false;
    let rhythmSource: Promise<Row | null> | undefined;
    const written: WriteTarget[] = [];
    // Reads may prove the exact requested state is already present. There
    // is no automatic overwrite, and dependents are never skipped blindly.
    const settleAlreadySaved = async (op: Pending, target: WriteTarget, mayReadRhythm: boolean) => {
      if (workspace.user.permissions?.guest || written.some(other=>intersects(other,target))) return false;
      if (target.kind!=='task' && !mayReadRhythm) return false;
      if (target.kind!=='task' && !rhythmSource) {
        rhythmRecoveryLastRun.set(state.user.id,Date.now());
        rhythmSource=network('/api/rhythm?month='+new Date().toISOString().slice(0,7),{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null);
      }
      const review=conflictReview(state,op,workspace,rhythmSource ? await rhythmSource : null);
      if (!review?.matches) return false;
      state.queue=state.queue.filter(entry=>entry.id!==op.id);
      await write(state); changed=true; return true;
    };
    const autoReviewTime = Date.now();
    const canReadRhythm = autoReviewTime - (rhythmRecoveryLastRun.get(state.user.id)||0) >= 60000;
    for (const op of [...state.queue]) {
      const target = writeTarget(state, op);
      if (held.some(other => intersects(other, target)) || op.rejected) { held.push(target); continue; }
      if(op.conflict) {
        if(!await settleAlreadySaved(op,target,canReadRhythm)) held.push(target);
        continue;
      }
      let response: Response;
      try { response = await network(op.url, { method: op.method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(op.body) }); }
      catch {
        op.error = 'לא התקבל אישור מהשרת. השינוי שמור במכשיר ויישלח שוב';
        await write(state); break; // Uncertain delivery never permits overtaking.
      }
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        if (response.status === 409 && typeof result?.error === 'string') {
          op.conflict = true;
          op.error = 'המשימה השתנתה או שהעדכון כבר לא מתאים למצב בשרת. השינוי נשאר במכשיר';
          held.push(target); await write(state); continue;
        }
        op.error = typeof result?.error === 'string' ? result.error : 'הסנכרון לא הושלם. השינוי שמור במכשיר';
        if ([400, 404, 410, 422].includes(response.status) && typeof result?.error === 'string') {
          // A definitive rejection of this operation should not block a
          // separate task. Keep the original payload available to the user.
          op.rejected = true;
          held.push(target); await write(state); continue;
        }
        await write(state); break;
      }
      if (!acknowledges(result,op,target)) {
        op.error = 'לא התקבל אישור שמירה תקין מהשרת'; await write(state); break;
      }
      written.push(target);
      const temporaryId = `local-${op.id}`;
      let realId: string | undefined, occurrenceId: string | undefined;
      if (op.method === 'POST') {
        realId = result.item?.id || result.task?.id;
        if (op.url === '/api/rhythm/items' && state.queue.some(q => q.url === `/api/rhythm/occurrences/${temporaryId}`)) {
          try {
            const month = String(op.body.startDate || new Date().toISOString()).slice(0,7);
            const refreshed = await network(`/api/rhythm?month=${month}`, { cache: 'no-store' });
            if (!refreshed.ok) throw Error('occurrence lookup');
            const rhythm = await refreshed.json();
            occurrenceId = rhythm.occurrences.find((row: Row) => row.itemId === realId)?.id;
            if (!occurrenceId) throw Error('missing occurrence');
          } catch {
            // The create was acknowledged. Hold its dependents for a later
            // lookup, but don't stop unrelated queued changes.
            op.error = 'המשימה נשמרה בשרת, אך סימון הביצוע ממתין להתאמה';
            held.push(target); await write(state); continue;
          }
        }
        for (const pending of state.queue) {
          if (pending.url.endsWith(`/${temporaryId}`)) pending.url = pending.url.slice(0,-temporaryId.length) + (pending.url.includes('/occurrences/') ? occurrenceId : realId);
        }
      }
      // Reflect confirmed updates locally before removing their durable outbox entry.
      for (const key of Object.keys(state.snapshots)) {
        const snapshot = project(state.snapshots[key], [op], state.user);
        if (realId) {
          for (const row of snapshot.tasks || []) if (row.id === temporaryId) Object.assign(row, result.task);
          for (const row of snapshot.items || []) if (row.id === temporaryId) Object.assign(row, result.item);
          for (const row of snapshot.occurrences || []) if (row.itemId === temporaryId) { row.itemId = realId; if (occurrenceId) row.id = occurrenceId; }
        }
        state.snapshots[key] = snapshot;
      }
      state.queue = state.queue.filter(q => q.id !== op.id); await write(state); changed = true;
    }
    if (!changed) return;
    // Replace optimistic IDs and versions with server-authoritative snapshots.
    await Promise.allSettled(Object.keys(state.snapshots).map(async key => {
      const r = await network(key, { cache: 'no-store' }); if (r.ok) state.snapshots[key] = await r.json();
    }));
    await write(state); window.dispatchEvent(new Event('samgad:saved'));
  });
}
