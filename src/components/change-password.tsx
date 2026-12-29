"use client";

import {useRef, useState, type FormEvent} from "react";
import {Modal} from "./workspace-primitives";

export function ChangePassword({onClose, onDone}: {onClose:()=>void; onDone:(message:string)=>void}) {
  const submitting=useRef(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    setError("");
    const form=event.currentTarget;
    const data=new FormData(form);
    const currentPassword=String(data.get("currentPassword")??"");
    const newPassword=String(data.get("newPassword")??"");
    const confirmation=String(data.get("confirmation")??"");
    const revokeOtherSessions=data.get("revokeOtherSessions")==="on";
    if (newPassword.length<12 || newPassword.length>128) return setError("הסיסמה החדשה צריכה להכיל 12 עד 128 תווים.");
    if (newPassword!==confirmation) return setError("הסיסמה החדשה והאימות שלה לא תואמים.");
    if (currentPassword===newPassword) return setError("בחרו סיסמה שונה מהסיסמה הנוכחית.");
    submitting.current=true;
    setBusy(true);
    try {
      // Credentials must never pass through the offline mutation queue.
      const response=await fetch("/api/auth/change-password", {
        method:"POST",credentials:"same-origin",cache:"no-store",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify({currentPassword,newPassword,revokeOtherSessions}),
      });
      if (!response.ok) {
        const body=await response.json().catch(()=>null);
        if (body?.code==="INVALID_PASSWORD") setError("הסיסמה הנוכחית לא נכונה.");
        else if (response.status===401) setError("צריך להתחבר מחדש לפני שינוי הסיסמה.");
        else if (response.status===429) setError("בוצעו יותר מדי ניסיונות. נסו שוב בעוד דקה.");
        else setError("לא הצלחנו לאשר שהסיסמה השתנתה. לפני ניסיון נוסף, בדקו כניסה בחלון נפרד.");
        return;
      }
      const result=await response.json().catch(()=>null);
      if (!result?.user?.id) {
        setError("לא הצלחנו לאשר שהסיסמה השתנתה. בדקו כניסה בחלון נפרד.");
        return;
      }
      form.reset();
      onDone(revokeOtherSessions?"הסיסמה עודכנה. יש להתחבר מחדש במכשירים אחרים.":"הסיסמה עודכנה.");
    } catch {
      setError("החיבור נקטע לפני האישור. בדקו את החיבור ואת הכניסה בחלון נפרד.");
    } finally {
      submitting.current=false;
      setBusy(false);
    }
  }

  return <Modal title="שינוי סיסמה" close={()=>{if(!submitting.current) onClose();}}>
    <form onSubmit={submit} aria-busy={busy}>
      <label>סיסמה נוכחית<input name="currentPassword" type="password" autoComplete="current-password" required maxLength={128} disabled={busy} dir="ltr"/></label>
      <label>סיסמה חדשה<input name="newPassword" type="password" autoComplete="new-password" required minLength={12} maxLength={128} disabled={busy} dir="ltr" aria-describedby="change-password-hint"/></label>
      <small id="change-password-hint">לפחות 12 תווים.</small>
      <label>אימות הסיסמה החדשה<input name="confirmation" type="password" autoComplete="new-password" required minLength={12} maxLength={128} disabled={busy} dir="ltr"/></label>
      <label><input name="revokeOtherSessions" type="checkbox" defaultChecked disabled={busy}/> התנתקות ממכשירים אחרים</label>
      {error&&<p role="alert" className="error-banner">{error}</p>}
      <div className="modal-actions">
        <button type="submit" className="button primary" disabled={busy}>{busy?"שומר…":"עדכון סיסמה"}</button>
        <button type="button" className="button secondary" disabled={busy} onClick={onClose}>ביטול</button>
      </div>
    </form>
  </Modal>;
}
