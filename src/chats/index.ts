import type { Chat } from './chat.ts';
import busy from './busy.ts';
import newChat from './new.ts';
import question from './question.ts';
import repeat from './repeat.ts';
import reply from './reply.ts';
import tool from './tool.ts';

export const CHATS: Chat[] = [newChat, reply, question, busy, repeat, tool];
