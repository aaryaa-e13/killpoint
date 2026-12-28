/** The number behind an option such as --jobs: 1, 2, 3 and so on. Anything else ends the program with a message. */
export function positiveInteger(option: string, text: string): number {
  const n = Number(text);
  if (!/^[1-9]\d*$/.test(text) || !Number.isSafeInteger(n)) {
    console.error(`${option} needs a whole number of 1 or more, not "${text}".`);
    process.exit(2);
  }
  return n;
}
