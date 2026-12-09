// Photos on a memory: shrunk on the phone, stored as blobs next to the recordings (audioDb), ids on the memory.
import { deleteAudio, putAudio } from './audioDb';
import { getState, newId, updateMemory } from './store';

const MAX_SIDE = 1600;
export const MAX_PHOTOS = 10;

/** A phone photo (often 4–12 MB) as a JPEG of at most 1600 px a side, a few hundred KB. */
async function shrink(file: File): Promise<Blob> {
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * scale), height: Math.round(img.height * scale) });
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  img.close();
  return new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('could not encode photo'))), 'image/jpeg', 0.85));
}

/** Adds photos to a memory, up to MAX_PHOTOS. Returns how many were added. */
export async function addPhotos(memoryId: string, files: File[]) {
  const have = getState().memories.find((m) => m.id === memoryId)?.photos ?? [];
  const ids: string[] = [];
  for (const f of files.filter((f) => f.type.startsWith('image/')).slice(0, MAX_PHOTOS - have.length)) {
    const id = `photo-${newId()}`;
    await putAudio(id, await shrink(f));
    ids.push(id);
  }
  // Re-read: the memory may have changed while the photos were being shrunk.
  const now = getState().memories.find((m) => m.id === memoryId);
  if (now && ids.length) updateMemory(memoryId, { photos: [...(now.photos ?? []), ...ids] });
  return ids.length;
}

export async function removePhoto(memoryId: string, photoId: string) {
  const m = getState().memories.find((x) => x.id === memoryId);
  if (m) updateMemory(memoryId, { photos: (m.photos ?? []).filter((p) => p !== photoId) });
  await deleteAudio(photoId).catch(() => {});
}
