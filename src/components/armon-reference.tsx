"use client";
import { useState } from "react";
import styles from "./armon-reference.module.css";
import { findArmonReference, armonPrompts, armonPdf } from "@/lib/armon-reference";

export function ArmonPdfLink() {
  return <a className="button secondary" href={armonPdf} target="_blank" rel="noopener noreferrer">פתח PDF באתר צה״ל</a>;
}

export default function ArmonReference() {
  const [question, setQuestion] = useState("");
  const [submitted, setSubmitted] = useState("");
  const result = findArmonReference(submitted);
  return <details className={styles.panel}>
    <summary>שאל על הפק״ל</summary>
    <p>איתור סעיפים מנהלתיים נבחרים בפק״ל ארמו״ן, מהדורה 3.</p>
    <form onSubmit={(event) => { event.preventDefault(); setSubmitted(question.trim()); }}>
      <label>מה תרצה למצוא בפק״ל?
        <input value={question} onChange={(event) => setQuestion(event.target.value)} maxLength={240} required />
      </label>
      <button className="button secondary" type="submit">חפש סעיף</button>
    </form>
    <div className={styles.examples} aria-label="שאלות לדוגמה">
      {armonPrompts.map((prompt) => <button key={prompt} className="button secondary" type="button" onClick={() => { setQuestion(prompt); setSubmitted(prompt); }}>{prompt}</button>)}
    </div>
    <div role="status" aria-live="polite">
      {submitted && (result ? <>
        <p><strong>עמוד {result.page} · {result.section}</strong></p>
        <p>{result.answer}</p>
        {"quote" in result && <p>מהמקור: ״{result.quote}״</p>}
        <a className="button secondary" href={result.href} target="_blank" rel="noopener noreferrer">פתח בעמוד {result.page} באתר צה״ל</a>
      </> : <p>לא נמצאה התאמה בין הסעיפים שנבדקו.</p>)}
    </div>
  </details>;
}
