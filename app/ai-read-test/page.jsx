'use client';

// TEMPORARY household test: see lib/ai-read-test/read-recipe.js.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { countLines } from '../../lib/ai-read-test/read-recipe';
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
  const feedback = useRef(null);

  // Next keeps a page's state while another is on screen: leaving stops the run,
  // so the button must work again on return.
  useLayoutEffect(() => () => {
    current.current?.abort();
    setRun(state => ({ ...state, running: false }));
  }, []);

  // The button can sit at the bottom edge of a screen, with everything a run
  // says below it: bring that into view, or a press looks like it did nothing.
  useEffect(() => {
    if (run.running || run.problem) feedback.current?.scrollIntoView({ block: 'nearest' });
  }, [run.running, run.problem]);

  async function start() {
    current.current?.abort();
    const { signal } = current.current = new AbortController();
    const results = [];
    let state = { running: true, started: true, results, total: 20, demo: false, model: null, problem: '' };
    const show = change => { state = { ...state, ...change, results: [...results] }; if (!signal.aborted) setRun(state); };
    show({});
    // A run that stops part way lists the recipes it never reached; one that
    // never started shows only why.
    const stop = (reason, problem) => {
      const started = results.length > 0;
      while (started && results.length < state.total) results.push({ title: 'Not started', notRun: reason });
      show({ running: false, started, problem });
    };
    try {
      do {
        const response = await fetch('/api/ai-read-test', {
          method: 'POST', signal, body: JSON.stringify({ from: results.length, count: BATCH }),
          headers: { ...await library.importHeaders(), 'Content-Type': 'application/json' },
        });
        const answer = await response.json().catch(() => null);
        if (!response.ok || !answer?.results?.length) {
          stop('The test stopped early', `${answer?.message ?? 'The server could not run the test.'} (HTTP ${response.status})`);
          return;
        }
        results.push(...answer.results);
        show({ total: answer.total, demo: answer.demo, model: answer.model });
        const refused = answer.results.find(recipe => recipe.refused);
        if (refused) {
          stop(refused.notRun, `The test stopped. ${refused.notRun}. (HTTP ${refused.detail ?? response.status})`);
          return;
        }
        if (results.length < answer.total && !answer.demo) await new Promise(resolve => setTimeout(resolve, PAUSE_MS));
      } while (!signal.aborted && results.length < state.total);
      // A busy or silent AI does not stop the run, so say so at the end.
      const missed = results.find(recipe => recipe.notRun);
      show({ running: false, problem: missed ? `Some recipes did not run. ${missed.notRun}. (HTTP ${missed.detail ?? 200})` : '' });
    } catch {
      stop('The test stopped early', 'The test stopped: the connection to the server failed (no HTTP status).');
    }
  }

  const read = run.results.filter(recipe => !recipe.notRun);
  const { answered, unanswered, flagged } = countLines(read);
  const skipped = run.results.length - read.length;
  const notReached = run.running ? 0 : run.total - run.results.length;
  const didNotRun = skipped + notReached;
  const extra = read.filter(recipe => recipe.flags.length).length;

  return (
    <main className={`vintage-column ${vintage.page} ${styles.page}`}>
      <div className={vintage.stack}>
        <h1 className={vintage.title}>Temporary test: can an AI read our ingredients?</h1>
        <p>This runs a fixed set of 20 recipes from Todd&rsquo;s old saved library, not his current one. On a real run, the recipe titles and ingredient lines are sent to Google&rsquo;s Gemini. Julia does not save new copies of the recipes or the answers. The server only logs that a run happened, with counts, timings and whether it worked. A real run uses your Google Gemini allowance and may cost a small amount.</p>
        <p>The red flags are only a helper. Read the table yourself, because the check can miss mistakes and can flag lines that are fine. If the AI sends extra lines, a red note above the table says so.</p>
        <div>
          <button type="button" className={vintage.solid} disabled={run.running} onClick={start}>
            {run.running ? 'Reading...' : 'Run the test on 20 recipes'}
          </button>
        </div>
        {run.demo ? <p className={styles.flag}>Demo mode: these answers are made up by a stand-in, not by an AI.</p> : null}
        <div ref={feedback} className={vintage.stack}>
          {run.problem ? <p className={styles.flag} role="alert">{run.problem}</p> : null}
          {run.started ? (
            <div className={vintage.emptyBox} role="status">
              <p className={vintage.emptyHeading}>
                {run.running ? `Reading... ${run.results.length} of ${run.total} recipes done. This takes a few minutes; keep the page open.`
                  : didNotRun ? `Finished, but ${didNotRun} ${didNotRun === 1 ? 'recipe' : 'recipes'} did not run` : 'Finished.'}
              </p>
              <p className={vintage.emptyLine}>
                {answered} lines read. {unanswered} {unanswered === 1 ? 'line' : 'lines'} got no answer. {flagged} lines flagged. {didNotRun} {didNotRun === 1 ? 'recipe' : 'recipes'} not run.
                {extra ? ` ${extra} recipes had extra entries from the AI.` : ''}
                {run.model ? ` AI used: ${run.model}.` : ''}
              </p>
            </div>
          ) : null}
        </div>
        {run.results.map((recipe, i) => (
          <section key={i}>
            <h2 className={vintage.sectionHeading}>{i + 1}. {recipe.title}</h2>
            {recipe.notRun ? (
              <>
                <p className={styles.flag}>Did not run. {recipe.notRun}.</p>
                {recipe.detail ? (
                  <details className={styles.detail}><summary>Details to copy</summary><p>{recipe.detail}</p></details>
                ) : null}
              </>
            ) : (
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
                        {COLUMNS.map(([key, label]) => key === 'quantity' && line.quantityFlagged
                          ? <td key={key} data-label={label} className={styles.flag}>{line.quantity ?? 'blank'} flagged</td>
                          : <td key={key} data-label={label}>{key === 'quantity' ? line.quantity ?? 'blank' : line[key]}</td>)}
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
