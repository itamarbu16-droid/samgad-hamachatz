"use client";
import { useEffect, useState } from 'react';
import { discardBlocked, discardPending, offlineStatus, syncPending, type Pending } from '@/lib/offline';
export default function OfflineStatus() {
  const [online, setOnline] = useState(true), [pending, setPending] = useState<(Pending & { blocked: boolean })[]>([]), [error, setError] = useState(''), [ready, setReady] = useState(false), [busy, setBusy] = useState<'' | 'sync' | 'cleanup'>(''), [expanded, setExpanded] = useState(false);
  useEffect(() => {
    let mounted = true;
    let stopWorker = () => {};
    const update = () => { setOnline(navigator.onLine); void offlineStatus().then(q => { if (mounted) { setPending(q); if (!q.length) setExpanded(false); } }).catch(() => setError('האחסון המקומי אינו זמין בדפדפן הזה')); };
    const sync = () => { update(); void syncPending().catch(() => setError('הסנכרון לא הושלם. יש לנסות שוב')); };
    update();
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
      const prepare = async () => {
        const worker = navigator.serviceWorker.controller;
        if (!worker) return;
        await new Promise<void>((resolve, reject) => {
          const channel = new MessageChannel();
          const finish = (ok: boolean) => { clearTimeout(timeout); channel.port1.close(); if (ok) resolve(); else reject(Error('precache failed')); };
          const timeout = setTimeout(() => finish(false), 15000);
          channel.port1.onmessage = event => finish(event.data?.ok === true);
          // Keep the existing payload shape accepted by a previous worker while
          // the new one is activating on a device that already installed it.
          const assets = performance.getEntriesByType('resource').map(entry => entry.name).filter(name => new URL(name).pathname.startsWith('/_next/static/'));
          worker.postMessage({ type: 'PRECACHE', path: location.pathname, assets }, [channel.port2]);
        });
        if (mounted) setReady(true);
      };
      const warm = () => { if (navigator.onLine) void prepare().catch(() => {}); };
      navigator.serviceWorker.addEventListener('controllerchange', warm);
      window.addEventListener('online', warm);
      void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then(warm).catch(() => {});
      stopWorker = () => { navigator.serviceWorker.removeEventListener('controllerchange', warm); window.removeEventListener('online', warm); };
    }
    const resume = () => { if (document.visibilityState === 'visible') sync(); };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('pageshow', resume);
    window.addEventListener('online', sync); window.addEventListener('offline', update); window.addEventListener('samgad:offline', update); window.addEventListener('focus', sync);
    const timer = setInterval(sync, 30000); sync();
    return () => { mounted = false; stopWorker(); clearInterval(timer); document.removeEventListener('visibilitychange', resume); window.removeEventListener('pageshow', resume); window.removeEventListener('online', sync); window.removeEventListener('offline', update); window.removeEventListener('samgad:offline', update); window.removeEventListener('focus', sync); };
  }, []);
  if (typeof window !== 'undefined' && window.location.pathname.endsWith('/login')) return null;
  const blocked = pending.filter(op => op.blocked);
  const message = error || pending.find(op => op.error && !op.blocked)?.error;
  if (online && !pending.length && !message) return null;
  async function run(kind: 'sync' | 'cleanup', action: () => Promise<unknown>) {
    setBusy(kind); setError('');
    try { await action(); }
    catch { setError('לא ניתן לעדכן את השינויים השמורים. נסה שוב'); }
    finally { setBusy(''); }
  }
  return <aside className="offline-status offline-pending" aria-label="מצב סנכרון">
    <div role="status" aria-live="polite">
      {!online && 'ללא אינטרנט · '}
      {blocked.length > 0 && blocked.length === pending.length ? `${blocked.length} שינויים שלא סונכרנו`
        : pending.length ? `${pending.length} שינויים ממתינים לסנכרון`
        : online ? 'מצב סנכרון' : ready ? 'מציג מידע שנשמר במכשיר' : 'זמינות הנתונים תלויה במה שנשמר במכשיר'}
    </div>
    {message && <p role="alert">{message}</p>}
    {pending.length > 0 && <>
      {blocked.length > 0 && <button type="button" disabled={Boolean(busy)} onClick={() => {
        if (confirm('למחוק מהמכשיר רק את השינויים שנתקעו ואת אלה שתלויים בהם? מה שנשמר בשרת לא ישתנה.')) {
          void run('cleanup', async () => {
            const removed = await discardBlocked(blocked.map(op => op.id));
            const remaining = await offlineStatus();
            setPending(remaining);
            if (!removed && remaining.some(op => op.blocked))
              setError('רשימת השינויים עודכנה. שום שינוי לא נמחק. בדקו את הפרטים ונסו שוב');
          });
        }
      }}>{busy === 'cleanup' ? 'מנקה במכשיר…' : 'נקה שינויים תקועים'}</button>}
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'הסתר פרטים' : 'פרטים'}</button>
      {pending.length > blocked.length && <button type="button" disabled={!online || Boolean(busy)} onClick={() => void run('sync', syncPending)}>{busy === 'sync' ? 'מסנכרן…' : 'נסה לסנכרן'}</button>}
    </>}
    {expanded && pending.length > 0 && <div>
      <ul>{pending.map(op => <li key={op.id}>
        <strong>{op.title}</strong>
        {(op.error || op.blocked) && <p>{op.error || 'ממתין לשינוי קודם באותה משימה'}</p>}
        <details><summary>פרטי השינוי שנשמר</summary><pre dir="ltr">{JSON.stringify(op.body, null, 2)}</pre></details>
      </li>)}</ul>
      {!blocked.length && <button type="button" disabled={Boolean(busy)} onClick={() => {
        if (confirm('למחוק את כל השינויים שטרם סונכרנו ולחזור למידע מהשרת? פעולה זו מוחקת את השינויים המקומיים האלה.')) {
          void run('cleanup', async () => { await discardPending(pending.map(op => op.id)); setPending(await offlineStatus()); });
        }
      }}>ביטול כל השינויים המקומיים</button>}
    </div>}
  </aside>;
}
