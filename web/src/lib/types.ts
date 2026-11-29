export type Engine = 'wispr' | 'local' | 'browser' | 'typed' | 'sample';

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
  favourite: boolean;
  isSample: boolean;
};

export type Settings = {
  onboarded: boolean;
  speechLang: string;
  appLang: string;
  textSize: 'md' | 'lg' | 'xl';
  theme: 'light' | 'dark';
  readAloud: boolean;
  handsFree: boolean;
  userName: string;
  asked: number;
  helpfulYes: number;
  helpfulNo: number;
};

export type Draft = { audioId: string; durationSec: number; createdAt: string };

export type TranscribeResult = {
  text: string;
  detectedLanguage: string | null;
  engine: 'wispr' | 'local';
  words: { w: string; p: number }[];
  silent: boolean;
  languageProb?: number;
  noSpeechProb?: number;
  avgLogprob?: number | null;
  fallbackReason?: string;
};
