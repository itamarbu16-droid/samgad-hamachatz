import {afterAll,expect,it,vi} from 'vitest';
import {eq} from 'drizzle-orm';
vi.mock('../scripts/preview-guard',()=>({assertHostedPreviewSeedAllowed:vi.fn()}));
import {seedDemo,refreshHostedPreviewRoles} from '../src/server/seed';
import {isApprovedPreviewOwner} from '../scripts/preview-owner-policy';
import {getAuth} from '../src/server/auth';
import {getDb,closeDb} from '../src/server/db';
import {assertEmailAccess} from '../src/server/access';
import * as s from '../src/server/schema';
afterAll(closeDb);
it('only accepts the configured address and existing owner on the expected preview branch',()=>{
 const row={id:'owner-a',email:'owner@example.com',isOwner:true};
 const env={VERCEL_GIT_COMMIT_REF:'feature/personal-rhythm',APPROVED_PREVIEW_OWNER_ID:row.id,APPROVED_PREVIEW_OWNER_EMAIL:row.email};
 expect(isApprovedPreviewOwner(row,env)).toBe(true);
 for(const other of [{...row,id:'not-owner'},{...row,email:'other@example.com'},{...row,isOwner:false}])
   expect(isApprovedPreviewOwner(other,env)).toBe(false);
 expect(isApprovedPreviewOwner(row,{...env,VERCEL_GIT_COMMIT_REF:'main'})).toBe(false);
 expect(isApprovedPreviewOwner(row,{})).toBe(false);
});
it('rotates the email in place, signs in with the same password and still refuses unapproved addresses',async()=>{
 const password='fixture-only-owner-password-12345';
 Object.assign(process.env,{DEMO_MODE:'true',PGLITE_DATA_DIR:'memory://',BETTER_AUTH_URL:'http://localhost:3000',BETTER_AUTH_SECRET:'fixture-only-not-a-live-secret-123456789012',DEMO_PASSWORD:password,DEMO_EMAIL:'demo@samgad.example'});
 await seedDemo(); const db=await getDb(); const [w]=await db.select().from(s.workspaceSettings);
 const address='fixture-owner@example.com';
 await db.update(s.user).set({email:address,emailVerified:false}).where(eq(s.user.id,w.ownerId));
 await expect(refreshHostedPreviewRoles()).rejects.toThrow('Role refresh refuses non-synthetic accounts');
 Object.assign(process.env,{VERCEL_GIT_COMMIT_REF:'feature/personal-rhythm',APPROVED_PREVIEW_OWNER_ID:w.ownerId,APPROVED_PREVIEW_OWNER_EMAIL:address});
 // The existing protected cleanup is not needed for this test; keep its independent site guard.
 const access=await assertEmailAccess(address);
 expect(access).toBeUndefined();
 await expect(assertEmailAccess('demo@samgad.example')).rejects.toMatchObject({status:403});
 const login=await (await getAuth()).api.signInEmail({body:{email:address,password}});
 expect(login.user.id).toBe(w.ownerId);
 await expect(refreshHostedPreviewRoles()).resolves.toMatchObject({retired:9});
 expect((await db.select().from(s.workspaceSettings))[0].ownerId).toBe(w.ownerId);
},60000);
