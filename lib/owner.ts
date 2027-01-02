import 'server-only';

/** Owner-only decisions need this list in Vercel. With no list, nobody can make them. */
export function isOwner(email: string | null | undefined) {
  const owners = (process.env.OTW_OWNER_EMAILS ?? '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
  return Boolean(email) && owners.includes(email!.trim().toLowerCase());
}
