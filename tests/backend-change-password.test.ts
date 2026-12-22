import {beforeAll,afterAll,it,expect} from 'vitest';
import {seedDemo} from '../src/server/seed';
import {closeDb,getDb} from '../src/server/db';
import {rateLimit} from '../src/server/schema';
import {POST,GET} from '../src/app/api/auth/[...all]/route';
const oldPassword='isolated-sample-original-12345';
const newPassword='isolated-sample-new-67890';
const email='demo@samgad.example';
const origin='http://localhost:3000';
beforeAll(async()=>{
 Object.assign(process.env,{DEMO_MODE:'true',PGLITE_DATA_DIR:'memory://',BETTER_AUTH_URL:origin,BETTER_AUTH_SECRET:'isolated-fixture-change-password-12345',DEMO_PASSWORD:oldPassword,DEMO_EMAIL:email});
 await seedDemo();
},60000);
afterAll(closeDb);
const request=(path:string,body?:unknown,cookie?:string,requestOrigin=origin)=>
 new Request(origin+'/api/auth/'+path,{method:body?'POST':'GET',headers:{origin:requestOrigin,...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});
const cookieFrom=(res:Response)=>res.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
it('changes only the signed-in account with its current password and revokes other devices',async()=>{
 const body={currentPassword:oldPassword,newPassword,revokeOtherSessions:true};
 expect((await POST(request('change-password',body))).status).toBe(401);
 const first=await POST(request('sign-in/email',{email,password:oldPassword}));
 const second=await POST(request('sign-in/email',{email,password:oldPassword}));
 const firstId=(await first.json()).user.id;
 const current=cookieFrom(first), other=cookieFrom(second);
 expect(current).toBeTruthy();expect(other).toBeTruthy();
 expect((await POST(request('change-password',body,current,'https://untrusted.example'))).status).toBe(403);
 expect((await POST(request('change-password',{...body,newPassword:'short'},current))).ok).toBe(false);
 const wrong=await POST(request('change-password',{...body,currentPassword:'fixture-wrong-password'},current));
 expect(wrong.ok).toBe(false);expect((await wrong.json()).code).toBe('INVALID_PASSWORD');
 // Start a new rate-limit window in the isolated In-Memory DB after the negative cases.
 await (await getDb()).delete(rateLimit);
 const changed=await POST(request('change-password',body,current));
 expect(changed.status).toBe(200);expect((await changed.json()).user.id).toBe(firstId);
 const replacement=cookieFrom(changed);expect(replacement).toBeTruthy();
 expect((await (await GET(request('get-session',undefined,replacement))).json()).user.id).toBe(firstId);
 expect(await (await GET(request('get-session',undefined,other))).json()).toBeNull();
 expect((await POST(request('sign-in/email',{email,password:oldPassword}))).ok).toBe(false);
 const signin=await POST(request('sign-in/email',{email,password:newPassword}));
 expect(signin.ok).toBe(true);expect((await signin.json()).user.id).toBe(firstId);
 const otherUser=await POST(request('sign-in/email',{email:'company.a@samgad.example',password:oldPassword}));
 expect(otherUser.ok).toBe(true);
},60000);
