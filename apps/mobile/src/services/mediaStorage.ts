import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';

/**
 * App-private media storage. Files live only under the app sandbox documents
 * directory (`asc-media/`) and temporary recordings under the cache directory
 * (`asc-recordings/`). Nothing here talks to the network.
 */

export const MEDIA_DIR_NAME = 'asc-media';
export const RECORDINGS_DIR_NAME = 'asc-recordings';

const SAFE_NAME = /^[A-Za-z0-9_-]{1,80}\.[A-Za-z0-9]{1,8}$/;

export function toFileUri(pathOrUri: string): string {
  if (/^[a-z]+:\/\//i.test(pathOrUri)) return pathOrUri;
  return `file://${pathOrUri.startsWith('/') ? '' : '/'}${pathOrUri}`;
}

export function newMediaId(): string {
  return `med_${Crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

export function extensionForMime(mime: 'video/mp4' | 'video/quicktime'): string {
  return mime === 'video/quicktime' ? 'mov' : 'mp4';
}

export function mimeForExtension(ext: string): 'video/mp4' | 'video/quicktime' | null {
  const lower = ext.toLowerCase().replace(/^\./, '');
  if (lower === 'mp4' || lower === 'm4v') return 'video/mp4';
  if (lower === 'mov' || lower === 'qt') return 'video/quicktime';
  return null;
}

function mediaDir(): Directory {
  return new Directory(Paths.document, MEDIA_DIR_NAME);
}

function recordingsDir(): Directory {
  return new Directory(Paths.cache, RECORDINGS_DIR_NAME);
}

function ensureDir(dir: Directory): Directory {
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

export function ensureMediaDirs(): void {
  ensureDir(mediaDir());
  ensureDir(recordingsDir());
}

/** Builds a File only from a validated relative name inside the private media directory. */
export function privateMediaFile(relativePath: string): File {
  if (!SAFE_NAME.test(relativePath)) {
    throw new Error('Invalid private media path');
  }
  ensureDir(mediaDir());
  return new File(mediaDir(), relativePath);
}

/** Resolves a stored media row path to a playable URI, or null if the file is gone. */
export function mediaUriIfExists(relativePath: string | null | undefined): string | null {
  if (!relativePath || !SAFE_NAME.test(relativePath)) return null;
  try {
    const file = privateMediaFile(relativePath);
    return file.exists ? file.uri : null;
  } catch {
    return null;
  }
}

export function newRelativeMediaPath(mime: 'video/mp4' | 'video/quicktime', id: string = newMediaId()): string {
  return `${id}.${extensionForMime(mime)}`;
}

/**
 * Copies a local file into private media storage atomically (`.part` then
 * rename) and computes its SHA-256. Existing destinations are replaced only
 * after the new copy has succeeded.
 */
export async function persistPrivateFile(
  sourcePathOrUri: string,
  relativePath: string,
  mime: 'video/mp4' | 'video/quicktime',
): Promise<{ relativePath: string; byteSize: number; sha256: string; mime: 'video/mp4' | 'video/quicktime' }> {
  if (!SAFE_NAME.test(relativePath)) throw new Error('Invalid private media path');
  ensureDir(mediaDir());
  const source = new File(toFileUri(sourcePathOrUri));
  if (!source.exists) throw new Error('Source video file no longer exists');
  const part = new File(mediaDir(), `${relativePath}.part`);
  if (part.exists) part.delete();
  await source.copy(part);
  try {
    const sha256 = await part.digest('SHA-256');
    const byteSize = part.size;
    const final = new File(mediaDir(), relativePath);
    if (final.exists) final.delete();
    await part.move(final);
    return { relativePath, byteSize, sha256: sha256.toLowerCase(), mime };
  } catch (error) {
    try {
      if (part.exists) part.delete();
    } catch {
      /* best-effort cleanup */
    }
    throw error;
  }
}

export function deletePrivateFile(relativePath: string): void {
  try {
    const file = privateMediaFile(relativePath);
    if (file.exists) file.delete();
  } catch {
    /* already gone or invalid path */
  }
}

export function deleteFileIfExists(pathOrUri: string | null | undefined): void {
  if (!pathOrUri) return;
  try {
    const file = new File(toFileUri(pathOrUri));
    if (file.exists) file.delete();
  } catch {
    /* ignore */
  }
}

export function fileExists(pathOrUri: string | null | undefined): boolean {
  if (!pathOrUri) return false;
  try {
    return new File(toFileUri(pathOrUri)).exists;
  } catch {
    return false;
  }
}

export function fileSize(pathOrUri: string | null | undefined): number {
  if (!pathOrUri) return 0;
  try {
    const file = new File(toFileUri(pathOrUri));
    return file.exists ? file.size : 0;
  } catch {
    return 0;
  }
}

/** Temporary recording destination. Never stored permanently without an explicit save. */
export function newTempRecordingUri(prefix = 'live'): { uri: string; mime: 'video/mp4' | 'video/quicktime' } {
  ensureDir(recordingsDir());
  const mime: 'video/mp4' | 'video/quicktime' = process.env.EXPO_OS === 'ios' ? 'video/quicktime' : 'video/mp4';
  const ext = extensionForMime(mime);
  const name = `${prefix}-${Date.now().toString(36)}-${Crypto.randomUUID().slice(0, 8)}.${ext}`;
  const file = new File(recordingsDir(), name);
  return { uri: file.uri, mime };
}

/** Deletes leftover temporary recording files from previous sessions. */
export function cleanupTempRecordings(): void {
  try {
    const dir = recordingsDir();
    if (!dir.exists) return;
    for (const entry of dir.list()) {
      if (entry instanceof File) {
        try {
          entry.delete();
        } catch {
          /* ignore single file */
        }
      }
    }
  } catch {
    /* ignore */
  }
}

/** Total bytes used by private media files. */
export function privateMediaBytes(): number {
  try {
    const dir = mediaDir();
    if (!dir.exists) return 0;
    let total = 0;
    for (const entry of dir.list()) {
      if (entry instanceof File) {
        total += entry.size ?? 0;
      }
    }
    return total;
  } catch {
    return 0;
  }
}

export function storageSnapshot(): { mediaBytes: number; availableBytes: number; totalBytes: number } {
  let availableBytes = 0;
  let totalBytes = 0;
  try {
    availableBytes = Paths.availableDiskSpace;
    totalBytes = Paths.totalDiskSpace;
  } catch {
    /* unavailable on some platforms */
  }
  return { mediaBytes: privateMediaBytes(), availableBytes, totalBytes };
}

/** Deletes all private media and temporary recordings (used by "Delete all data"). */
export function deleteAllPrivateMedia(): void {
  for (const dir of [mediaDir(), recordingsDir()]) {
    try {
      if (dir.exists) dir.delete();
    } catch {
      /* ignore */
    }
  }
  try {
    ensureMediaDirs();
  } catch {
    /* ignore */
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
