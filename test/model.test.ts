import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide, optionsFor, QUESTION, type Message } from '../src/model.ts';

const tools = ['Bash', 'mcp__taskdesk__ask_user', 'mcp__taskdesk__report_done'].map((name) => ({ function: { name } }));
const next = (...messages: Message[]) => decide({ messages, tools });
const user = (content: string): Message => ({ role: 'user', content });
const call = (id: string, name: string, args: object, content = ''): Message => ({ role: 'assistant', content, tool_calls: [{ id, function: { name, arguments: args } }] });
const result = (id: string, content = 'ok'): Message => ({ role: 'tool', tool_call_id: id, content });
const CUT = 'No result: the turn was interrupted (Dreamshift restarted or the chat was stopped). Run it again if it is still needed.';
const RESTART = user('The Dreamshift service restarted while you were working. Check where you stopped and continue.');

test('answers a message, reports it, then stops', () => {
  const first = next(user('Please handle kp-say-a1.'));
  assert.equal(first.text, 'Answer to kp-say-a1');
  assert.equal(first.call?.name, 'mcp__taskdesk__report_done');
  const said = call('1', first.call!.name, first.call!.args, first.text);
  assert.deepEqual(next(user('Please handle kp-say-a1.'), said, result('1')), { text: '' });
});

test('goes on with the message it had not answered when the restart came', () => {
  assert.equal(next(user('Please handle kp-say-a1.'), RESTART).text, 'Answer to kp-say-a1');
});

test('does not repeat what is done after a restart', () => {
  const done = call('1', 'mcp__taskdesk__report_done', { summary: 'Done with kp-say-a1' }, 'Answer to kp-say-a1');
  assert.equal(next(user('Please handle kp-say-a1.'), done, result('1'), RESTART).call, undefined);
});

test('a command that was cut off is checked before it runs again', () => {
  const run = call('1', 'Bash', { command: 'echo kp-tool-a1 >> steps.txt' });
  assert.match(String(next(user('Please handle kp-tool-a1.'), run, result('1', CUT), RESTART).call?.args.command), /^grep -q/);
});

test('asks once, and leaves a card alone that still stands', () => {
  const ask = next(user('Please handle kp-ask-a1.'));
  assert.equal(ask.call?.name, 'mcp__taskdesk__ask_user');
  const asked = call('1', ask.call!.name, ask.call!.args);
  assert.equal(next(user('Please handle kp-ask-a1.'), asked, result('1')).call, undefined);
  assert.equal(next(user('Please handle kp-ask-a1.'), asked, result('1', CUT), user(`${RESTART.content} Not answered yet: ${QUESTION}`)).call, undefined);
  assert.equal(next(user('Please handle kp-ask-a1.'), asked, result('1', CUT), RESTART).call?.name, 'mcp__taskdesk__ask_user');
  assert.equal(next(user('Please handle kp-ask-a1.'), asked, result('1'), user(optionsFor('kp-ask-a1')[0])).text, 'Answer to kp-pick-a1');
});
