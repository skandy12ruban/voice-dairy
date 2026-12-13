import type { WriterReply } from '../../src/lib/diaryApi';
import { deleteAudio, putAudio } from '../../src/lib/audioDb';
import { deleteMemory, getState, newId, saveMemory, updateMemory } from '../../src/lib/store';

const onServer = new Map<string, string>();
const shown = () => new Map(getState().memories.filter((m) => m.status !== 'hidden').map((m) => [m.id, JSON.stringify(m)]));
const agreed = () => { onServer.clear(); shown().forEach((m, id) => onServer.set(id, m)); };

export async function flushChanges(): Promise<boolean> {
  const here = shown();
  const changed = [...here].filter(([id, m]) => onServer.get(id) !== m).map(([, m]) => JSON.parse(m));
  const removed = [...onServer.keys()].filter((id) => !here.has(id));
  const ok = await fetch('/stand-in/diary', { method: 'PUT', body: JSON.stringify({ changed, removed, first: !onServer.size }) }).then((r) => r.ok, () => false);
  if (ok) agreed();
  return ok;
}

export async function applyWriterReply(reply: WriterReply): Promise<void> {
  for (const { memory } of reply.changed) saveMemory(memory);
  for (const id of reply.removedMemoryIds) await deleteMemory(id);
  for (const id of reply.removedFileIds) await deleteAudio(id);
  agreed();
}

export async function attachVoice(memoryId: string, voice: { blob: Blob; durationSec: number }) {
  const audioId = newId();
  await putAudio(audioId, voice.blob);
  updateMemory(memoryId, { audioId, durationSec: voice.durationSec });
  return getState().memories.find((m) => m.id === memoryId)!;
}

export const recheckServer = () => {};
