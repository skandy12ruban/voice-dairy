import { apiUrl } from './api';
import { getState } from './store';
import type { Memory } from './types';

export type StoredMemory = { memory: Memory; version: number };

export type WriterAsk = {
  text: string;
  history: { who: 'person' | 'writer'; said: string; answered?: 'yes' | 'no' }[];
  lang: string;
  now: string;
  focusMemoryId: string | null;
};

export type Proposal = { id: string; memoryId: string; title: string; memoryDate: string; version: number } & (
  | { kind: 'memory' }
  | { kind: 'words'; words: string }
  | { kind: 'photo' | 'recording'; fileIds: string[] }
);

export type WriterReply = {
  reply: string;
  memoryIds: string[];
  added: string | null;
  changed: StoredMemory[];
  removedMemoryIds: string[];
  removedFileIds: string[];
  proposal: Proposal | null;
  openPhotosFor: string | null;
  offersPhotos?: boolean;
  reminder: { what: string; when: string } | null;
  needsSupport: boolean;
  leftOut?: string[];
};

export class DiaryApiError extends Error {
  constructor(readonly status: number, readonly body: unknown) {
    super(`diary request failed: ${status}`);
  }
}

const SECRET = 'voice-diary:secret';

export const diarySecret = () => localStorage.getItem(SECRET);
export const setDiarySecret = (secret: string | null) =>
  secret ? localStorage.setItem(SECRET, secret) : localStorage.removeItem(SECRET);

export const diaryMode = () => (getState().settings.privacy === 'standard' ? 'standard' : 'private');
export const modeHeader = () => ({ 'X-Diary-Mode': diaryMode() });

async function call(method: string, path: string, body?: BodyInit, type?: string): Promise<Response> {
  const secret = diarySecret();
  const res = await fetch(apiUrl(path), {
    method,
    body,
    headers: {
      ...modeHeader(),
      ...(secret ? { Authorization: `Bearer ${secret}` } : {}),
      ...(type ? { 'Content-Type': type } : {}),
    },
  });
  if (!res.ok) throw new DiaryApiError(res.status, await res.json().catch(() => null));
  return res;
}

const json = async <T>(method: string, path: string, body?: unknown): Promise<T> =>
  (await call(method, path, body === undefined ? undefined : JSON.stringify(body), body === undefined ? undefined : 'application/json')).json();

const at = (id: string) => encodeURIComponent(id);

export const createDiary = () => json<{ secret: string }>('POST', '/api/diary');
export const listMemories = () => json<{ memories: StoredMemory[] }>('GET', '/api/memories');
export const putMemory = (memory: Memory, baseVersion: number | null) =>
  json<{ version: number }>('PUT', `/api/memories/${at(memory.id)}`, { memory, baseVersion });
export const removeMemory = (id: string) => call('DELETE', `/api/memories/${at(id)}`);
export const listFiles = () => json<{ ids: string[] }>('GET', '/api/files');
export const putFile = (id: string, memoryId: string, blob: Blob) =>
  call('PUT', `/api/files/${at(id)}?memoryId=${at(memoryId)}`, blob, blob.type || 'application/octet-stream');
export const getFile = async (id: string) => (await call('GET', `/api/files/${at(id)}`)).blob();
export const removeFile = (id: string) => call('DELETE', `/api/files/${at(id)}`);
export const askWriter = (ask: WriterAsk) => json<WriterReply>('POST', '/api/writer', ask);
export const confirmProposal = (id: string) => json<WriterReply>('POST', `/api/writer/proposals/${at(id)}/confirm`);
export const dropProposal = (id: string) => call('DELETE', `/api/writer/proposals/${at(id)}`);
