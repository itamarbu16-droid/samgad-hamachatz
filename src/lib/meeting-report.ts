export type ReviewSource = {
  generatedAt: string;
  today: string;
  people: { id: string; name: string }[];
  records: {
    category: string; personal: boolean; title: string; dueDate: string | null; createdOn?: string;
    status: string; overdue: boolean; shared: boolean; blocked: boolean;
    assigneeIds: string[]; awaitingApprovalIds: string[]; outstandingAssigneeIds: string[];
  }[];
};
type Action = 'late' | 'open' | 'approval';
export type MeetingRow = { title: string; roles: string[]; due: string | null; ageDays: number | null; lateDays: number; action: Action; blocked: boolean };

// This export is for administrative presentation, not a bulk dump of task text.
// Keep exact titles for recognized routine records only. Do not append free-text fields.
const routineTitles = new Set([
  'הוספת שמות חיילים חדשים למעקבי בטיחות', 'עדכון שמות במעקבי בטיחות',
  'הכנסת גנרטור רזרבי', 'משיכת מטף 150', 'הגשת תחקיר רנגלר',
  'עדכון טבלת נוכחות', 'סיכום ישיבת סגנים', 'הכנת מצגת לישיבת סגנים',
  'עדכון רשימת קשר', 'תיאום ישיבת סגנים', 'השלמת טופס נוכחות',
  'חתימה על חרמוניות כלל החיילים', 'חלוקת חרמוניות', 'השלמת חתימות על חרמוניות',
]);
// Only closed administrative phrases; no arbitrary suffixes or descriptions.
const administrativeTitle = /^(?:עדכון|מילוי|השלמת|הגשת|הכנת) (?:טבלת נוכחות|טופס נוכחות|דוח נוכחות|דו[״"]ח נוכחות|טבלת חופשות|טופס חופשה|טבלת ימי חופש|טבלת מידות ביגוד|רשימת מידות ביגוד|טבלת חלוקת ביגוד|טופסי החזרי נסיעות|טופס החזר נסיעות|סיכום ישיבת סגנים|פרוטוקול ישיבה)$/u;
const routineWeek = /^(?:(?:(?:מילוי )?מעקב(?:י)? בטיחות|(?:העברת )?שעת בטיחות) (?:שבוע )?)(?:[1-9]|[1-4][0-9]|5[0-3])$/u;
const roleLabel = /^(?:סמ[״"]פ (?:[א-ה][׳']?|צמ[״"]ה|הוריקן)|סמפ[״"]מ|ממח[״"]גית|סקשר[״"]גית|חוג[״"]ד|קל[״"]ג|רל[״"]שית|מני[״"]ג|מטה 2)$/u;
function validDue(value: string | null) {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) ? value : null;
}
export function buildMeetingReport(source: ReviewSource) {
  const names = new Map(source.people.map(p => [p.id, p.name.trim()]));
  const rows: MeetingRow[] = [];
  let excluded = 0;
  const byRole = new Map<string, Record<Action,number>>();
  function countRole(roles: string[], action: Action) {
    for (const role of roles.length ? roles : ['ללא שיוך']) {
      const counts = byRole.get(role) ?? {late:0,open:0,approval:0};
      counts[action]++;
      byRole.set(role, counts);
    }
  }
  const totals = {late:0, open:0, approval:0};
  const lateBands = {week1:0,week2:0,week3:0,longer:0,unknown:0};
  for (const r of source.records) {
    if (r.personal || r.category !== 'task' || ['completed','cancelled'].includes(r.status)) continue;
    const title = r.title.trim();
    const pending = r.awaitingApprovalIds.length > 0 || r.status === 'pending_review';
    const outstanding = !r.shared || !pending ? r.outstandingAssigneeIds : [];
    if (pending) totals.approval++;
    if (!pending || outstanding.length) totals[r.overdue ? 'late' : 'open']++;
    const due = validDue(r.dueDate);
    const created = validDue(r.createdOn??null);
    const today = validDue(source.today);
    // Aggregate all overdue work without exposing unrecognized task content,
    // due dates or associating the aging bands with a person.
    if (r.overdue && (!pending || outstanding.length)) {
      const days = due && today ? (Date.parse(today)-Date.parse(due))/86400000 : 0;
      lateBands[days<1?'unknown':days<=7?'week1':days<=14?'week2':days<=21?'week3':'longer']++;
    }
    const ageDays = created && today && created<=today ? (Date.parse(today)-Date.parse(created))/86400000 : null;
    const roles = (ids: string[]) => {
      if (r.shared) return ['משימה משותפת'];
      return [...new Set(ids.map(id => {
        const role = names.get(id) ?? '';
        return roleLabel.test(role) ? role : 'אחראי נוסף';
      }))];
    };
    const openAction = r.overdue ? 'late' : 'open';
    const openRoles = roles(outstanding.length ? outstanding : r.assigneeIds);
    const approvalRoles = roles(r.awaitingApprovalIds.length ? r.awaitingApprovalIds : r.assigneeIds);
    if (!pending || outstanding.length) countRole(openRoles, openAction);
    if (pending) countRole(approvalRoles, 'approval');
    if (!routineTitles.has(title) && !routineWeek.test(title) && !administrativeTitle.test(title)) { excluded++; continue; }
    if (!pending || outstanding.length) rows.push({
      title, roles:openRoles, due, ageDays, blocked:r.blocked,
      lateDays:r.overdue && due ? Math.max(0, (Date.parse(source.today)-Date.parse(due))/86400000) : 0, action:openAction,
    });
    if (pending) rows.push({title, roles:approvalRoles, due, ageDays, lateDays:0, action:'approval', blocked:false});
  }
  rows.sort((a,b)=>b.lateDays-a.lateDays||(a.due??'9999').localeCompare(b.due??'9999')||a.title.localeCompare(b.title,'he'));
  return {generatedAt:source.generatedAt,today:source.today,rows,excluded,totals,lateBands,
    roles:[...byRole].sort(([a],[b])=>a.localeCompare(b,'he')).map(([role,s])=>({role,...s}))};
}
export type MeetingReport = ReturnType<typeof buildMeetingReport>;
