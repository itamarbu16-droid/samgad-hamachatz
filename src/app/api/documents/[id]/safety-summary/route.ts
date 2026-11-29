import {api} from "@/server/http";
import {getSafetyWeekSummary} from "@/server/safety-week-summary";

export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
  return api(request,async principal=>getSafetyWeekSummary(principal,(await params).id));
}
