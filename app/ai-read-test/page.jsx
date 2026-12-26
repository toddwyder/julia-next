'use client';

// TEMPORARY household test: see lib/ai-read-test/read-recipe.js.
import { useLayoutEffect, useRef, useState } from 'react';

import { useRecipeSource } from '../recipes/recipe-provider';
import vintage from '../recipes/recipes.module.css';
import styles from './page.module.css';

// Two recipes a request, so each answer comes well inside the server's time
// limit and the page can show how far it has got. The wait between requests
// keeps the free AI allowance's per-minute limit.
const BATCH = 2;
const PAUSE_MS = 6000;
const COLUMNS = [['quantity', 'Quantity'], ['unit', 'Unit'], ['name', 'Name'], ['notes', 'Notes']];

export default function AiReadTestPage() {
  const library = useRecipeSource();
  const [run, setRun] = useState({ running: false, started: false, results: [], total: 20, demo: false, model: null, problem: '' });
  const current = useRef(null);

  // Next keeps a page's state while another is on screen: leaving stops the run,
  // so the button must work again on return.
  useLayoutEffect(() => () => {
    current.current?.abort();
    setRun(state => ({ ...state, running: false }));
  }, []);

  async function start() {
    current.current?.abort();
    const { signal } = current.current = new AbortController();
    const results = [];
    let state = { running: true, started: true, results, total: 20, demo: false, model: null, problem: '' };
    const show = change => { state = { ...state, ...change, results: [...results] }; if (!signal.aborted) setRun(state); };
    show({});
    try {
      do {
        const response = await fetch('/api/ai-read-test', {
          method: 'POST', signal, body: JSON.stringify({ from: results.length, count: BATCH }),
          headers: { ...await library.importHeaders(), 'Content-Type': 'application/json' },
        });
        const answer = await response.json().catch(() => null);
        if (!response.ok || !answer?.results?.length) {
          show({ running: false, problem: answer?.message ?? `The server could not run the test (${response.status}).` });
          return;
        }
        results.push(...answer.results);
        show({ total: answer.total, demo: answer.demo, model: answer.model });
        const refused = answer.results.find(recipe => recipe.refused);
        if (refused) {
          show({ running: false, problem: `The AI service refused the request, so the test stopped. ${refused.notRun}` });
          return;
        }
        if (results.length < answer.total && !answer.demo) await new Promise(resolve => setTimeout(resolve, PAUSE_MS));
      } while (!signal.aborted && results.length < state.total);
      show({ running: false });
    } catch {
      show({ running: false, problem: 'The test stopped: the connection to the server failed.' });
    }
  }

  const read = run.results.filter(recipe => !recipe.notRun);
  const lines = read.flatMap(recipe => recipe.lines);
  const flagged = lines.filter(line => line.flags.length).length;
  const skipped = run.results.length - read.length;
  const notReached = run.running ? 0 : run.total - run.results.length;
  const extra = read.filter(recipe => recipe.flags.length).length;

  return (
    <main className={`vintage-column ${vintage.page} ${styles.page}`}>
      <div className={vintage.stack}>
        <h1 className={vintage.title}>Temporary test: can an AI read our ingredients?</h1>
        <p>An AI reads 20 saved recipes into quantity, unit and name. Compare each result with the original line; red notes mark the ones to check first. Nothing is saved and your library is not changed. This page will be removed.</p>
        <p>A line with no red note can still be wrong: the automatic check only finds amounts that are not written in the line, missing lines and missing names.</p>
        <div>
          <button type="button" className={vintage.solid} disabled={run.running} onClick={start}>Run the test on 20 recipes</button>
        </div>
        {run.demo ? <p className={styles.flag}>Demo mode: these answers are made up by a stand-in, not by an AI.</p> : null}
        {run.problem ? <p className={styles.flag} role="alert">{run.problem}</p> : null}
        {run.started ? (
          <div className={vintage.emptyBox} role="status">
            <p className={vintage.emptyHeading}>
              {run.running ? `Reading... ${run.results.length} of ${run.total} recipes done. This takes a few minutes; keep the page open.` : 'Finished.'}
            </p>
            <p className={vintage.emptyLine}>
              {lines.length} lines read. {flagged} lines flagged. {skipped + notReached} recipes not run.
              {extra ? ` ${extra} recipes had extra entries from the AI.` : ''}
              {run.model ? ` AI used: ${run.model}.` : ''}
            </p>
          </div>
        ) : null}
        {run.results.map((recipe, i) => (
          <section key={i}>
            <h2 className={vintage.sectionHeading}>{i + 1}. {recipe.title}</h2>
            {recipe.notRun ? <p className={styles.flag}>{recipe.notRun}</p> : (
              <>
                {recipe.flags.map(flag => <p key={flag} className={styles.flag}>{flag}</p>)}
                <table className={styles.table}>
                  <thead>
                    <tr><th scope="col">Original line</th>{COLUMNS.map(([key, label]) => <th key={key} scope="col">{label}</th>)}<th scope="col">Flags</th></tr>
                  </thead>
                  <tbody>
                    {recipe.lines.map((line, j) => (
                      <tr key={j} className={line.flags.length ? styles.flaggedRow : undefined}>
                        <td data-label="Original line">{line.line}</td>
                        {COLUMNS.map(([key, label]) => <td key={key} data-label={label}>{line[key]}</td>)}
                        <td data-label="Flags" className={styles.flag}>{line.flags.join('; ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </section>
        ))}
      </div>
    </main>
  );
}
