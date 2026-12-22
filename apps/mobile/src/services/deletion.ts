import { deleteSet, getMediaForSet } from '@/db/repository';
import { deletePrivateFile } from './mediaStorage';

/**
 * Deletes a set and every local private video copy attached to it. If sync is
 * enabled the repository queues a delete tombstone in the outbox; private
 * media files on device are removed unconditionally.
 */
export async function removeSetAndPrivateMedia(setId: string): Promise<void> {
  const media = await getMediaForSet(setId);
  for (const m of media) {
    deletePrivateFile(m.relativePath);
  }
  await deleteSet(setId);
}
