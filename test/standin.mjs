// A tiny server-like script that saves the way Dreamshift does: a line at once, a list through a temporary file.
import fs from 'node:fs';
const dir = process.env.KP_DATA;
const list = () => {
  const fd = fs.openSync(`${dir}/tasks.json.tmp`, 'w');
  fs.writeFileSync(fd, '[1]');
  fs.fsyncSync(fd);
  fs.closeSync(fd);
  fs.renameSync(`${dir}/tasks.json.tmp`, `${dir}/tasks.json`);
};
fs.writeFileSync(`${dir}/startup`, 'not counted');
fs.writeFileSync(process.env.KP_ARM, '');
fs.appendFileSync(`${dir}/chat.jsonl`, '{"a":1}\n');
fs.writeFileSync(`${dir}/../outside`, 'not counted');
fs.rmSync(`${dir}/not-there`, { force: true });
list();
fs.appendFileSync(`${dir}/chat.jsonl`, '{"b":2}\n');
