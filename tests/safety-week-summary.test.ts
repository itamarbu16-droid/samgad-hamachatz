import {describe,expect,it} from "vitest";
import {isSafetyWeek,parseSafetySheet,priorSafetyWeek,summarizeSafetyMisses,safetyWeekLabel,safetyWeekStart} from "../src/lib/safety-week-summary";
import {initialTrackingColumns,type TrackingSheet} from "../src/lib/tracking-sheet";

const make=(rows:TrackingSheet["rows"]):TrackingSheet=>({columns:initialTrackingColumns,rows});
describe("weekly safety summary",()=>{
 it("recognizes the existing weekly titles and ignores other trackers",()=>{
  expect(isSafetyWeek("מעקבי בטיחות","מעקב בטיחות שבוע 48 .")).toBe(true);
  expect(isSafetyWeek("מעקבים","מעקב בטיחות שבוע 48")).toBe(false);
  expect(isSafetyWeek("מעקבי בטיחות","מעקב בטיחות שבוע 48 — שבוע נוסף")).toBe(false);
  expect(parseSafetySheet(JSON.stringify({kind:"tracking-table-v1",...make([])}))).not.toBeNull();
  expect(parseSafetySheet(JSON.stringify({kind:"tracking-table-v1",...make([null as never])}))).toBeNull();
 });
 it("compares week 47 to week 46 and handles a year boundary",()=>{
  const start=safetyWeekStart("מעקב בטיחות שבוע 47",new Date("2026-11-20"))!;
  expect(safetyWeekLabel(start)).toEqual({year:2026,week:47});
  expect(safetyWeekLabel(priorSafetyWeek(start))).toEqual({year:2026,week:46});
  const yearStart=safetyWeekStart("מעקב בטיחות שבוע 1",new Date("2027-01-03"))!;
  expect(safetyWeekLabel(priorSafetyWeek(yearStart))).toEqual({year:2026,week:53});
 });
 it("requires two explicit misses in the same company, ignoring row order, blanks, completions, transfers and ambiguous names",()=>{
  const prior=make([
   {"company-a":"רק פעם אחת"}, {"company-a":"בוצע","company-a:status":"v"},
   {"company-a":"עבר פלוגה","company-a:status":"x"},
   {"company-a":"  שם   לדוגמה  ","company-a:status":"x","company-b":"שם נוסף","company-b:status":"x"},
   {"company-a":"כפול","company-a:status":"x"}, {"company-a":"כפול","company-a:status":"x"}
  ]);
  const current=make([
   {"company-a":"שם לדוגמה","company-a:status":"x","company-b":"עבר פלוגה","company-b:status":"x"},
   {"company-a":"רק פעם אחת","company-a:status":"x","company-b":"שם נוסף","company-b:status":"x"},
   {"company-a":"בוצע","company-a:status":"x"},
   {"company-a":"כפול","company-a:status":"x"}
  ]);
  expect(summarizeSafetyMisses(current,[current,prior],2,true)).toEqual([{company:"א׳",columnId:"company-a",people:[{name:"שם לדוגמה",misses:2}]},{company:"ב׳",columnId:"company-b",people:[{name:"שם נוסף",misses:2}]}]);
 });
});
