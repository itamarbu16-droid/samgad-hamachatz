type PreviewOwnerRow = { id: string; email: string; isOwner: boolean };
type Env = Record<string, string | undefined>;

/** Explicit opt-in for one pre-existing owner, never for a new account or member. */
export function isApprovedPreviewOwner(
  row: PreviewOwnerRow,
  env: Env = process.env,
) {
  return env.VERCEL_GIT_COMMIT_REF === 'feature/personal-rhythm' &&
    row.isOwner === true &&
    Boolean(env.APPROVED_PREVIEW_OWNER_ID) &&
    row.id === env.APPROVED_PREVIEW_OWNER_ID &&
    Boolean(env.APPROVED_PREVIEW_OWNER_EMAIL) &&
    row.email === env.APPROVED_PREVIEW_OWNER_EMAIL;
}
