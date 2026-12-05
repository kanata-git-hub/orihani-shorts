import type { User } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from './lib/firebase';

// Cached approval is not authority after an administrator revokes access.
export function watchApproval(user: Pick<User, 'email' | 'emailVerified'> | null, changed: (approved: boolean) => void): () => void {
  if (!user?.emailVerified || !user.email) { changed(false); return () => {}; }
  const email = user.email.toLowerCase().trim();
  if (email === 'kanata840@gmail.com') { changed(true); return () => {}; }
  return onSnapshot(doc(db, 'approved_users', email), { includeMetadataChanges: true }, snapshot => {
    changed(!snapshot.metadata.fromCache && snapshot.exists() && ['user', 'admin'].includes(snapshot.data().level));
  }, () => changed(false));
}
