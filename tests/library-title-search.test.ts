import { describe, expect, it } from "vitest";
import { libraryTitleMatch } from "../src/lib/library-title-search";

describe("library title and filename search", () => {
  it("handles Hebrew quotes, diacritics and words in another order", () => {
    expect(libraryTitleMatch('מח״ץ אנשי', ['אַנְשֵׁי המחץ - מדיניות אנשים'])).toBe(true);
  });
  it("finds titles and filenames regardless of English case", () => {
    expect(libraryTitleMatch('people PDF', ['אנשים', 'People.pdf'])).toBe(true);
    expect(libraryTitleMatch('people management', ['אנשים', 'People.pdf'])).toBe(false);
  });
  it("does not treat punctuation as a match", () => {
    expect(libraryTitleMatch(' ?', ['אנשים'])).toBe(false);
  });
});
