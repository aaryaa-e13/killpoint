import type { Cell, Summary } from '../../src/results.ts';
export type { Cell, Summary };

/** What a saved file is for, in words. */
export function fileInWords(label: string): string {
  const file = label.replace(/^\S+ /, '');
  if (file.startsWith('events/')) return "the chat's messages";
  if (file.startsWith('loop/')) return "the agent's memory";
  if (file.startsWith('tasks.json')) return 'the list of chats';
  if (file.startsWith('issues.json')) return 'the list of issues';
  if (file.startsWith('settings.json')) return 'the settings';
  if (file.startsWith('task-commands.json')) return 'the list of commands';
  return file;
}
/** Files are replaced in two steps: a temporary copy, then a rename that puts it in place. */
export const stepInWords = (label: string) => (label.endsWith('.tmp') ? 'writing a new copy of' : label.startsWith('rename') ? 'putting the new copy in place of' : 'adding a line to');

export const LOOK: Record<Cell['outcome'], { glyph: string; name: string }> = {
  green: { glyph: '', name: 'Nothing lost' },
  red: { glyph: '✕', name: 'A rule broke, in all 4 tries' },
  grey: { glyph: '?', name: 'Open question for the team' },
  unsteady: { glyph: '~', name: 'Failed only sometimes, not counted' },
  missed: { glyph: '–', name: 'The server never made this save' },
  error: { glyph: '!', name: 'The tester itself failed' },
};
