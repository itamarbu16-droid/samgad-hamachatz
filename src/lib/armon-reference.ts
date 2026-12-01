export const armonPdf = "https://www.idf.il/media/sotlkcdv/פקל-ניהול-משק-הארמון-מהדורה-3.pdf";
const topics = [
  { question: "האם הפק״ל מחליף פקודות קיימות?", aliases: ["האם הפקל מחליף הוראות", "תחולת הפקל"], page: 3, section: "כללי, סעיף 1", answer: "הפק״ל מאגד ומבהיר הוראות קיימות ואינו מחליף אותן.", quote: "אינו חליף להוראות או הפקודות" },
  { question: "איפה מופיעות ההגדרות?", aliases: ["הגדרות", "איפה ההגדרות", "מילון מושגים"], page: 3, section: "הגדרות, החל מסעיף 8", answer: "פרק ההגדרות מתחיל בעמוד 3 וממשיך בעמודים הבאים.", quote: "הגדרות בפק״ל זה" },
  { question: "אפשר לערוך את טפסי הנספחים?", aliases: ["עריכת טפסים", "אפשר לשנות טפסים", "עריכת טבלאות בנספחים"], page: 3, section: "כללי, סעיף 7", answer: "העזרים והטבלאות בנספחים מחייבים. הסעיף מגביל את עריכתם ומפרט חריגים.", quote: "לא ניתן לערוך עזרים אלו" },
  { question: "איפה תוכן העניינים?", aliases: ["תוכן עניינים", "תוכן העניינים", "רשימת פרקים"], page: 2, section: "תוכן העניינים", answer: "כאן מופיעה רשימת נושאי הפק״ל והעמודים שלהם." },
] as const;
export const armonPrompts = topics.map(({ question }) => question);
function normalize(text: string) {
  return text.normalize("NFKD").replace(/['״׳"“”‘’]/g, "").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
export function findArmonReference(text: string) {
  const query = normalize(text);
  const result = topics.find(({ question, aliases }) => [question, ...aliases].some((phrase) => normalize(phrase) === query));
  return result ? { ...result, href: armonPdf + "#page=" + result.page } : null;
}
