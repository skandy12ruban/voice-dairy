export type SpeechEngine = 'sarvam' | 'google' | 'local';
export type Engine = SpeechEngine | 'device' | 'browser' | 'typed';

export type FollowUp = { question: string; answer: string; audioId?: string };

export type AIResult = {
  mode: 'local' | 'gemini';
  title: string;
  summary: string;
  emotions: string[];
  category: string | null;
  people: string[];
  place: string | null;
  tags?: string[]; // search words from Gemini, English + the speaker's language; none for older or on-device memories
};

export type Memory = {
  id: string;
  createdAt: string; // when recorded
  memoryDate: string; // the day the memory is about
  language: string; // ISO 639-1 speech language
  originalTranscript: string; // exactly as recognised/typed and confirmed by the user
  editedTranscript?: string; // later edits, kept apart from the original
  transcriptStatus: 'confirmed';
  engine: Engine;
  followUps: FollowUp[];
  ai: AIResult;
  audioId?: string;
  durationSec?: number;
  // where it was recorded, if the user allowed location; area = "City, State" looked up once, in the app's language areaLang
  location?: { lat: number; lon: number; area?: string; areaLang?: string };
  placeNames?: { at: string; names: string[] }; // town and city at `location` ("lat,lon"), for search only (searchIndex.ts)
  photos?: string[]; // blob ids in audioDb (see lib/photos.ts)
  favourite: boolean;
  // archived: off the timeline, still used by Ask. hidden: private, also kept from Ask and the AI.
  status?: 'archived' | 'hidden';
};

export type Settings = {
  onboarded: boolean;
  speechLang: string;
  appLang: string;
  textSize: 'md' | 'lg' | 'xl';
  theme: 'light' | 'dark';
  handsFree: boolean;
  diaryStyle: boolean; // ruled-paper look for live text and saved memories
  userName: string;
  asked: number;
  helpfulYes: number;
  helpfulNo: number;
  pinHash?: string; // "salt:sha256" of the 4-digit PIN for hidden memories and the app lock
  privacy?: 'standard' | 'private';
  speechEngine?: 'sarvam' | 'whisper'; // speech-to-text, chosen in Settings; whisper by default
  voice?: 'dhvani' | 'device'; // who reads aloud: DhVaani (the phone's voice if it can't be reached), or the phone's voice
  appLock?: boolean; // ask for Face ID / fingerprint or the PIN to open the app
  dailyReminder?: string; // "HH:MM": a phone notification every day to tell the diary about the day
};

export type Draft = { audioId: string; durationSec: number; createdAt: string };

export type TranscribeResult = {
  text: string;
  detectedLanguage: string | null;
  engine: SpeechEngine | 'device'; // device: whisper.cpp on the phone, when the server can't be reached
  words: { w: string; p: number }[];
  silent: boolean;
  languageProb?: number;
  mixed?: boolean; // Tanglish: said in English letters, spoken language is Tamil
  noSpeechProb?: number;
  avgLogprob?: number | null;
  fallbackReason?: string;
};
