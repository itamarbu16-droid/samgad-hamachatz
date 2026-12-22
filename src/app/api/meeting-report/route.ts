import {dailyReview} from '@/server/daily-review';
import {AppError} from '@/server/policy';
import {buildMeetingReport} from '@/lib/meeting-report';
export const dynamic = 'force-dynamic';
const headers = {'Cache-Control':'private, no-store','Vary':'Cookie','X-Content-Type-Options':'nosniff'};
export async function GET(request:Request) {
  try {
    return Response.json(buildMeetingReport(await dailyReview(request,new Date(),true)),{headers});
  } catch (error) {
    return Response.json({error:error instanceof AppError ? error.message : 'לא ניתן להפיק את הדו״ח כרגע'},{headers,status:error instanceof AppError ? error.status : 503});
  }
}
