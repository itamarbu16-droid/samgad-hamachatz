export const armonPdf = "https://www.idf.il/media/sotlkcdv/פקל-ניהול-משק-הארמון-מהדורה-3.pdf";
const topics = [
  { question: "האם הפק״ל מחליף פקודות קיימות?", aliases: ["האם הפקל מחליף הוראות", "תחולת הפקל", "האם הפקל מחליף את הפקודות", "האם המסמך מבטל הוראות קודמות", "האם הפקודות הקיימות עדיין בתוקף", "מה היחס בין הפקל לפקודות הקיימות", "הפקל מחליף את הנהלים הקיימים", "האם צריך לפעול לפי הפקודות הקיימות", "מה גובר הפקל או הפקודות הקיימות"], page: 3, section: "כללי, סעיף 1", answer: "הפק״ל מאגד ומבהיר הוראות קיימות ואינו מחליף אותן.", quote: "אינו חליף להוראות או הפקודות" },
  { question: "איפה מופיעות ההגדרות?", aliases: ["הגדרות", "איפה ההגדרות", "מילון מושגים", "איפה פרק ההגדרות", "איפה רואים את ההגדרות", "איפה נמצאות ההגדרות בפקל", "באיזה עמוד מתחיל פרק ההגדרות", "באיזה עמוד מופיעות ההגדרות", "איפה מוסברים המונחים במסמך", "מה העמוד של ההגדרות"], page: 3, section: "הגדרות, החל מסעיף 8", answer: "פרק ההגדרות מתחיל בעמוד 3 וממשיך בעמודים הבאים.", quote: "הגדרות בפק״ל זה" },
  { question: "אפשר לערוך את טפסי הנספחים?", aliases: ["עריכת טפסים", "אפשר לשנות טפסים", "עריכת טבלאות בנספחים", "האם מותר לשנות את הטפסים שבנספחים", "מותר לערוך נספחים", "אפשר להתאים את הטפסים בנספחים", "אפשר לערוך טבלה מהנספח", "הטפסים שבנספחים מחייבים", "איפה כתוב אם מותר לערוך את הטפסים"], page: 3, section: "כללי, סעיף 7", answer: "העזרים והטבלאות בנספחים מחייבים. הסעיף מגביל את עריכתם ומפרט חריגים.", quote: "לא ניתן לערוך עזרים אלו" },
  { question: "איפה תוכן העניינים?", aliases: ["תוכן עניינים", "תוכן העניינים", "רשימת פרקים", "איפה אני מוצא את תוכן העניינים", "באיזה עמוד יש תוכן עניינים", "איפה רשימת הפרקים במסמך", "איפה יש פירוט פרקים ועמודים", "איפה אפשר לראות את רשימת הפרקים"], page: 2, section: "תוכן העניינים", answer: "כאן מופיעה רשימת נושאי הפק״ל והעמודים שלהם." },
] as const;
type Reference = { question: string; aliases: readonly string[]; page?: number; section: string; answer: string; quote?: string };
const officialCopy: Reference = {
  question: "איפה פותחים את ה־PDF הרשמי?",
  aliases: ["איפה הפקל", "איפה הקובץ הרשמי", "איפה מורידים את הפקל", "תן לי קישור לפקל", "מה המהדורה שמופיעה כאן", "איזו מהדורה מקושרת כאן"],
  section: "הפרסום הרשמי",
  answer: "הקישור בספרייה פותח את מהדורה 3 שמפורסמת באתר צה״ל.",
};
const references: readonly Reference[] = [...topics, officialCopy];
export const armonPrompts = topics.map(({ question }) => question);
function normalize(text: string) {
  return text.normalize("NFKD").replace(/['״׳"“”‘’]/g, "").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
export function findArmonReference(text: string) {
  if (text.length > 240 || (text.match(/[?？]/gu) ?? []).length > 1) return null;
  const query = normalize(text)
    .replace(/^(?:(?:שלום|היי|שאבי|אפשר בבקשה|בבקשה|אשמח לדעת|אני רוצה לדעת|אפשר לדעת|תוכל להגיד לי|תגיד לי|תוכל לומר לי|אפשר לשאול) )+/u, "")
    .replace(/(?: (?:בבקשה|תודה רבה|תודה))+$/u, "");
  const result = references.find(({ question, aliases }) => [question, ...aliases].some((phrase) => normalize(phrase) === query));
  return result ? { ...result, href: result.page ? armonPdf + "#page=" + result.page : armonPdf } : null;
}
