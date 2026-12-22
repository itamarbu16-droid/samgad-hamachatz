// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import ArmonReference, { ArmonPdfLink } from "../src/components/armon-reference";
import { describe, expect, it } from "vitest";
import { armonPdf, armonPrompts, findArmonReference } from "../src/lib/armon-reference";

describe("Armon administrative references", () => {
  it("links each example to the verified page", () => {
    expect(armonPrompts.map((q) => findArmonReference(q)?.href)).toEqual([3, 3, 3, 2].map((p) => armonPdf + "#page=" + p));
  });
  it("accepts equivalent Hebrew punctuation and known wording", () => {
    expect(findArmonReference(" האם הפק׳ל מחליף הוראות? ")?.section).toBe("כללי, סעיף 1");
  });
  it("does not claim an answer for unknown or mixed questions", () => {
    for (const q of ["", "איפה ההגדרות ואיך נכנסים לנשקייה", "מה כתוב בעמוד 105", "כמה זמן אפשר לאפסן נשק"]) expect(findArmonReference(q)).toBeNull();
  });
});


it("shows the exact citation and link from the question panel", async () => {
  Object.assign(globalThis, { React, IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<ArmonReference />));
  try {
    expect(host.querySelector("summary")?.textContent).toBe("שאל על הפק״ל");
    const example = Array.from(host.querySelectorAll("button")).find((button) => button.textContent === armonPrompts[0]);
    await act(async () => example?.click());
    expect(host.querySelector('[role="status"]')?.textContent).toContain("עמוד 3 · כללי, סעיף 1");
    expect(host.querySelector("a")?.getAttribute("href")).toBe(armonPdf + "#page=3");
  } finally {
    await act(async () => root.unmount());
  }
});

it("provides a direct link to open the official PDF in a separate tab", async () => {
  Object.assign(globalThis, { React, IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<ArmonPdfLink />));
  try {
    const link = host.querySelector("a");
    expect(link?.textContent).toBe("פתח PDF באתר צה״ל");
    expect(link?.getAttribute("href")).toBe(armonPdf);
    expect(link?.target).toBe("_blank");
  } finally {
    await act(async () => root.unmount());
  }
});

it("handles freely worded alternatives without accepting appended or mixed requests", () => {
  expect(findArmonReference("היי, אשמח לדעת באיזה עמוד מתחיל פרק ההגדרות? תודה")?.page).toBe(3);
  expect(findArmonReference("תגיד לי איפה אני מוצא את תוכן העניינים בבקשה")?.page).toBe(2);
  expect(findArmonReference("איזו מהדורה מקושרת כאן?")?.href).toBe(armonPdf);
  expect(findArmonReference("איפה אני מוצא את תוכן העניינים ואיך משתמשים בנשק")).toBeNull();
  expect(findArmonReference("איפה ההגדרות? מה כתוב בעמוד 105?")).toBeNull();
  expect(findArmonReference("איפה פותחים את ה־PDF הרשמי?")?.page).toBeUndefined();
});
