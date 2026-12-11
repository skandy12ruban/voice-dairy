export type Engine = 'wispr' | 'local' | 'browser' | 'typed';

export type FollowUp = { question: string; answer: string; audioId?: string };

export type AIResult = {
  mode: 'local' | 'gemini';
  title: string;
  summary: string;
  emotions: string[];
  category: string | null;
  people: string[];
  place: string | null;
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
  location?: { lat: number; lon: number }; // where it was recorded, if the user allowed location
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
  readAloud: boolean;
  handsFree: boolean;
  diaryStyle: boolean; // ruled-paper look for live text and saved memories
  userName: string;
  asked: number;
  helpfulYes: number;
  helpfulNo: number;
  pinHash?: string; // "salt:sha256" of the 4-digit PIN for hidden memories
};

export type Draft = { audioId: string; durationSec: number; createdAt: string };

export type TranscribeResult = {
  text: string;
  detectedLanguage: string | null;
  engine: 'wispr' | 'local';
  words: { w: string; p: number }[];
  silent: boolean;
  languageProb?: number;
  mixed?: boolean; // Tanglish: said in English letters, spoken language is Tamil
  noSpeechProb?: number;
  avgLogprob?: number | null;
  fallbackReason?: string;
};
