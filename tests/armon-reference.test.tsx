// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import ArmonReference from "../src/components/armon-reference";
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
