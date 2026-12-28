// What a sweep writes to summary.json; the page in web/ reads the same types.
import type { Verdict } from './rules.ts';

export type Cell = {
  chat: string;
  n: number;
  label: string;
  nth: number;
  when: 'before' | 'after';
  /** unsteady: failed at first, but not the same way in all re-runs. Not a finding. */
  outcome: 'green' | 'red' | 'grey' | 'unsteady' | 'missed' | 'error';
  /** The rules that failed in the first run and in every re-run. */
  broken: number[];
  verdicts: Verdict[];
  sent: string[];
  accepted: string[];
  rows: { kind: string; by?: string; text: string }[] | null;
  reruns: number[][];
  error?: string;
};
export type Summary = {
  name: string;
  startedAt: string;
  finishedAt: string;
  dreamshift: { commit: string; date: string };
  node: string;
  jobs: number;
  kills: number;
  rules: { id: number; title: string; broken: string }[];
  chats: { name: string; title: string; about: string; baseline: Verdict[]; writes: { n: number; label: string; nth: number }[] }[];
  cells: Cell[];
};
