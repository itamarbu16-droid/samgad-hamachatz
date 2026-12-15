import {describe,expect,it} from 'vitest';
import {buildMeetingReport,type ReviewSource} from '../src/lib/meeting-report';
import {jpegSlidesPdf} from '../src/lib/meeting-report-pdf';

const base: ReviewSource['records'][number] = {
  title:'מעקב בטיחות שבוע 47',category:'task',personal:false,
  dueDate:'2026-11-30',createdOn:'2026-11-21',status:'open',overdue:true,shared:false,blocked:false,
  assigneeIds:['a'],awaitingApprovalIds:[],outstandingAssigneeIds:['a'],
};
function report(...records:ReviewSource['records']){
  return buildMeetingReport({today:'2026-12-03',generatedAt:'2026-12-03T17:00:00Z',
    people:[{id:'a',name:'סמ״פ א׳'},{id:'b',name:'סמ״פ ב׳'},{id:'c',name:'Private person'}],records});
}
describe('meeting report',()=>{
  it('excludes personal, completed and points, and never exports unknown titles or identity identifiers',()=>{
    const data=report(base,{...base,title:'some private text'}, {...base,personal:true},
      {...base,category:'point'},{...base,status:'completed'},{...base,title:'מעקב בטיחות שבוע 47 פרטים נוספים'});
    expect(data.rows).toEqual([{title:base.title,roles:['סמ״פ א׳'],due:'2026-11-30',ageDays:12,lateDays:3,action:'late',blocked:false}]);
    expect(data.excluded).toBe(2);
    expect(data.totals).toEqual({late:3,open:0,approval:0});
    expect(JSON.stringify(data)).not.toMatch(/private text|Private person|פרטים נוספים/);
  });
  it('keeps role-level summaries useful even when no titles can be included',()=>{
    const data=report({...base,title:'unlisted task'}, {...base,title:'another unlisted task',overdue:false,assigneeIds:['b'],outstandingAssigneeIds:['b']});
    expect(data.rows).toEqual([]);
    expect(data.roles).toEqual([
      {role:'סמ״פ א׳',late:1,open:0,approval:0},
      {role:'סמ״פ ב׳',late:0,open:1,approval:0},
    ]);
    expect(JSON.stringify(data)).not.toMatch(/unlisted task|2026-11-30/);
  });
  it('separates individual approval from a different assignee’s late work',()=>{
    const data=report({...base,status:'pending_review',assigneeIds:['a','b'],outstandingAssigneeIds:['a'],awaitingApprovalIds:['b']});
    expect(data.rows.map(r=>[r.action,r.roles,r.lateDays])).toEqual([['late',['סמ״פ א׳'],3],['approval',['סמ״פ ב׳'],0]]);
  });
  it('does not attribute shared reporting as an individual failure and accepts tasks with no deadline',()=>{
    const data=report({...base,status:'pending_review',overdue:false,shared:true,awaitingApprovalIds:['b']},
      {...base,dueDate:null,overdue:false,assigneeIds:['c'],outstandingAssigneeIds:['c']});
    expect(data.rows.map(r=>[r.action,r.roles,r.lateDays])).toEqual([['approval',['משימה משותפת'],0],['open',['אחראי נוסף'],0]]);
    expect(data.totals).toEqual({late:0,open:1,approval:1});
  });
  it('distinguishes age from deadline and shows unknown creation dates as unknown',()=>{
    const data=report({...base,createdOn:'2026-12-03'},{...base,createdOn:undefined},{...base,createdOn:'2026-12-04'});
    expect(data.rows.map(r=>[r.ageDays,r.lateDays])).toEqual([[0,3],[null,3],[null,3]]);
  });
  it('writes a correctly indexed two-page PDF',async()=>{
    const file=jpegSlidesPdf([new Uint8Array([0xff,0xd8,0xff,0xd9]),new Uint8Array([65,66,67])]);
    const body=Buffer.from(await file.arrayBuffer()).toString('latin1');
    expect(file.type).toBe('application/pdf');
    expect(body).toContain('/Count 2 /Kids [3 0 R 6 0 R]');
    const xref=Number(/startxref\n(\d+)/.exec(body)?.[1]);
    const entries=body.slice(xref).split('\n');
    expect(entries[0]).toBe('xref');
    for(let i=1;i<=8;i++) expect(body.startsWith(`${i} 0 obj\n`,Number(entries[i+2].slice(0,10)))).toBe(true);
  });
});
