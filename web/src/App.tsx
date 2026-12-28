import { useEffect, useState } from 'react';
import { fileInWords, LOOK, stepInWords, type Cell, type Summary } from './data.ts';

const keyOf = (c: Cell) => `${c.chat}-${c.n}-${c.when}`;

export function App() {
  const [data, setData] = useState<Summary | null>(null);
  const [problem, setProblem] = useState('');
  const [open, setOpen] = useState(() => location.hash.slice(1));
  useEffect(() => {
    fetch('./results.json').then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))).then(setData, (e: Error) => setProblem(e.message));
    const follow = () => setOpen(location.hash.slice(1));
    addEventListener('hashchange', follow);
    return () => removeEventListener('hashchange', follow);
  }, []);
  if (problem) return <main><p>The results did not load ({problem}).</p></main>;
  if (!data) return <main aria-busy="true"><p>Loading the results…</p></main>;

  const red = data.cells.filter((c) => c.outcome === 'red');
  const cell = data.cells.find((c) => keyOf(c) === open) ?? red.find((c) => c.chat === 'new' && c.label === 'rename tasks.json') ?? red[0] ?? data.cells[0];
  const show = (c: Cell) => { history.replaceState(null, '', `#${keyOf(c)}`); setOpen(keyOf(c)); };
  return (
    <main>
      <header>
        <h1>What does Dreamshift lose when its server is killed?</h1>
        <p>
          Killpoint plays a short chat, kills the server just before or just after one save, starts it again and checks the chat.
          Then it does the same for the next save. Each square below is one of those kills.
        </p>
        <dl className="figures">
          <div><dt>Kill points</dt><dd>{data.cells.length}</dd></div>
          <div><dt>Broke a rule every time</dt><dd>{red.length}</dd></div>
          <div><dt>Kills in all, with re-runs</dt><dd>{data.kills}</dd></div>
          <div><dt>Dreamshift version</dt><dd><a href={`https://github.com/dreamshiftdev/dreamshift/commit/${data.dreamshift.commit}`}>{data.dreamshift.commit.slice(0, 7)}</a></dd></div>
        </dl>
      </header>

      <Grid data={data} selected={cell} onPick={show} />
      {cell && <Story data={data} cell={cell} />}

      <section>
        <h2>How to read this</h2>
        <ul>
          <li>These are hard kills: a crash, a forced stop or running out of memory. A normal stop saves everything first.</li>
          <li><strong>The number of red squares is not a likelihood.</strong> The test model answers at once, so a whole chat fits into the second before the list of chats is saved. With a real model that second is the first one after a message is sent.</li>
          <li>Each chat passes every rule when nothing is killed, and a square is red only when the same rule broke in the first try and in three more.</li>
          <li>It tests the server through its API with Dreamshift's own agent. It does not test the apps, a power cut that loses writes the system had not put on the disk yet, or how Dreamshift reconnects to Claude Code or Codex.</li>
        </ul>
        <h2>The rules</h2>
        <ol>{data.rules.map((r) => <li key={r.id}>{r.title}{r.broken === 'question' && ' (may be a choice the team made, so a failure is a question)'}</li>)}</ol>
      </section>
      <footer>Killpoint is an independent project, not made by the Dreamshift team. Sweep finished {new Date(data.finishedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}, Node {data.node}.</footer>
    </main>
  );
}

function Grid({ data, selected, onPick }: { data: Summary; selected?: Cell; onPick: (c: Cell) => void }) {
  const [hover, setHover] = useState<Cell | null>(null);
  const cells = new Map(data.cells.map((c) => [keyOf(c), c]));
  const used = (Object.keys(LOOK) as Cell['outcome'][]).filter((k) => data.cells.some((c) => c.outcome === k));
  const shown = hover ?? selected;
  // Arrow keys walk along the saves and between before and after.
  const walk = (e: React.KeyboardEvent, c: Cell) => {
    const [dn, when] = { ArrowLeft: [-1, c.when], ArrowRight: [1, c.when], ArrowUp: [0, 'before'], ArrowDown: [0, 'after'] }[e.key] ?? [];
    const next = when && cells.get(`${c.chat}-${c.n + (dn as number)}-${when}`);
    if (!next) return;
    e.preventDefault();
    onPick(next);
    document.getElementById(`cell-${keyOf(next)}`)?.focus();
  };
  return (
    <section aria-label="Results">
      <ul className="legend">{used.map((k) => <li key={k}><span className={`cell ${k}`} aria-hidden="true">{LOOK[k].glyph}</span>{LOOK[k].name}</li>)}</ul>
      {data.chats.map((chat) => {
        const mine = data.cells.filter((c) => c.chat === chat.name);
        const bad = mine.filter((c) => c.outcome === 'red').length;
        return (
          <div className="chat" key={chat.name}>
            <div className="about"><h3>{chat.title}</h3><p>{chat.about}</p><p className="count">{bad ? `${bad} of ${mine.length} red` : `${mine.length} kills, none red`}</p></div>
            <div className="scroll">
              <div className="rows" style={{ gridTemplateColumns: `3.4rem repeat(${chat.writes.length}, 1.5rem)` }}>
                {(['before', 'after'] as const).map((when) => [
                  <span className="side" key={when}>{when}</span>,
                  ...chat.writes.map((w) => {
                    const c = cells.get(`${chat.name}-${w.n}-${when}`);
                    if (!c) return <span key={`${w.n}${when}`} />;
                    const active = selected === c;
                    return (
                      <button key={keyOf(c)} id={`cell-${keyOf(c)}`} className={`cell ${c.outcome}`} aria-pressed={active}
                        aria-label={`${chat.title}, killed ${when} save ${w.n}, ${stepInWords(w.label)} ${fileInWords(w.label)}: ${LOOK[c.outcome].name}`}
                        onClick={() => onPick(c)} onKeyDown={(e) => walk(e, c)} onMouseEnter={() => setHover(c)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(c)} onBlur={() => setHover(null)}>
                        {LOOK[c.outcome].glyph}
                      </button>
                    );
                  }),
                ])}
              </div>
            </div>
          </div>
        );
      })}
      <p className="hint" aria-hidden="true">{shown ? `${data.chats.find((c) => c.name === shown.chat)?.title}, save ${shown.n}: killed just ${shown.when} ${stepInWords(shown.label)} ${fileInWords(shown.label)}. ${LOOK[shown.outcome].name}.` : ' '}</p>
      <details>
        <summary>The same results as a table</summary>
        <div className="scroll"><table>
          <thead><tr><th>Chat</th><th>Save</th><th>File</th><th>Killed</th><th>Result</th><th>Rules broken</th></tr></thead>
          <tbody>{data.cells.map((c) => <tr key={keyOf(c)}><td>{data.chats.find((x) => x.name === c.chat)?.title}</td><td>{c.n}</td><td><code>{c.label}</code></td><td>{c.when}</td><td>{LOOK[c.outcome].name}</td><td>{c.broken.join(', ')}</td></tr>)}</tbody>
        </table></div>
      </details>
    </section>
  );
}

const WHO: Record<string, string> = { assistant: 'Agent', ask: 'Agent asks', done: 'Agent reports', tool: 'Agent runs', status: 'Dreamshift', error: 'Error' };

function Story({ data, cell }: { data: Summary; cell: Cell }) {
  const chat = data.chats.find((c) => c.name === cell.chat)!;
  const broken = cell.verdicts.filter((v) => cell.broken.includes(v.rule));
  const accepted = new Set(cell.accepted);
  return (
    <section className="story" aria-live="polite">
      <h2>{chat.title}, killed just {cell.when} save {cell.n}</h2>
      {broken.map((v) => <p className="verdict" key={v.rule}><span className={`cell ${cell.outcome}`} aria-hidden="true">{LOOK[cell.outcome].glyph}</span><span><strong>Rule {v.rule} broke: {data.rules[v.rule - 1].title.toLowerCase()}.</strong> {v.reason}</span></p>)}
      {!broken.length && <p className="verdict"><span className={`cell ${cell.outcome}`} aria-hidden="true">{LOOK[cell.outcome].glyph}</span><span><strong>{LOOK[cell.outcome].name}.</strong> {cell.error}</span></p>}
      <ol className="steps">
        <li><h3>Sent</h3><ul>{[...new Set(cell.sent)].map((w) => <li key={w}><code>{w}</code> {accepted.has(w) ? 'the server said OK' : 'no answer came, so keeping or losing it are both fine'}</li>)}</ul></li>
        <li><h3>Killed</h3><p>The server died just {cell.when} {stepInWords(cell.label)} {fileInWords(cell.label)}.</p><p><code>{cell.label}</code>{cell.nth > 1 && `, time ${cell.nth}`}</p></li>
        <li><h3>In the chat after the restart</h3>
          {cell.rows ? <ul className="rowsafter">{cell.rows.map((r, i) => <li key={i}><b>{r.kind === 'user' ? (r.by === 'person' ? 'Person' : 'Dreamshift to the agent') : (WHO[r.kind] ?? r.kind)}</b> {r.text}</li>)}{!cell.rows.length && <li>Nothing.</li>}</ul> : <p>The chat is gone: the server answers "not found".</p>}
        </li>
      </ol>
      <p>Try it: <code>npm run once -- --chat {cell.chat} --label "{cell.label}" --nth {cell.nth} --when {cell.when}</code></p>
    </section>
  );
}
