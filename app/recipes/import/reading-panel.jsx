'use client';

import { useEffect, useRef } from 'react';

import { iconSrc } from '../../../lib/ingredient-icons';
import { shareWords } from '../../../lib/import-review';
import { formatAmount, readingAmounts } from '../../../lib/recipe-display';
import { isHeading, linesOf } from '../../../lib/recipe-reading/shape';
import styles from '../recipes.module.css';

const COLUMNS = ['Quantity', 'Unit', 'Name', 'Notes'];
const words = text => new Map(linesOf(text).map(line => [line.line, line.text]));

function Flags({ flags }) {
  return flags.map((flag, index) => <p key={index} className={styles.readingFlag}>{flag.text}</p>);
}

/** What the AI read, set beside the words it read it from, for checking before Keep. */
export default function ReadingPanel({ reading, flags, text, standIn, stale }) {
  const heading = useRef(null);
  useEffect(() => {
    // The answer arrives on its own, so it must not pull someone out of a box.
    if (document.activeElement?.matches('input, textarea')) return;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: 'start' });
  }, [reading]);

  const ingredientWords = words(text.ingredients);
  const stepWords = words(text.steps);
  const flagsOn = (list, line) => flags.filter(flag => flag.list === list && flag.line === line);
  const amounts = readingAmounts(reading);
  const names = new Map(reading.ingredients.map(({ id, name }) => [id, name]));

  return <section className={styles.reading} aria-labelledby="reading-heading" data-testid="reading">
    <h2 id="reading-heading" ref={heading} tabIndex={-1}>How Julia read it</h2>
    {stale ? <p className={styles.importAlert} role="alert">You changed the ingredients or the preparation after this. It is out of date and will not be saved.</p> : null}
    {standIn ? <p className={styles.importAlert}>These answers are made up by a stand-in, not by an AI.</p> : null}
    <p>Read it through yourself. The red flags are only a helper: they can miss mistakes and can point at lines that are fine.</p>

    <h3>Ingredients</h3>
    <table className={styles.readingTable}>
      <thead><tr><th scope="col">As written</th>{COLUMNS.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>
        {reading.ingredients.map(ingredient => {
          const flagged = flagsOn('ingredients', ingredient.line);
          if (isHeading(ingredient)) return <tr key={ingredient.id} data-flagged={flagged.length ? '' : undefined}>
            <th scope="colgroup" colSpan={COLUMNS.length + 1} className={styles.readingHeading}>
              {ingredientWords.get(ingredient.line)} <span className={styles.readingBlank}>heading</span>
              <Flags flags={flagged} />
            </th>
          </tr>;
          const quantity = ingredient.quantity === null ? null : formatAmount({ us: { value: ingredient.quantity, unit: '' } }, 'us');
          const values = [quantity, ingredient.unit, ingredient.name, ingredient.notes];
          return <tr key={ingredient.id} data-flagged={flagged.length ? '' : undefined}>
            <td data-label="As written"><img className={styles.readingIcon} src={iconSrc(ingredient.icon)} width="32" height="32" alt="" />{ingredientWords.get(ingredient.line)}<Flags flags={flagged} /></td>
            {COLUMNS.map((label, index) => <td key={label} data-label={label}>{values[index] || <span className={styles.readingBlank}>blank</span>}</td>)}
          </tr>;
        })}
      </tbody>
    </table>

    <h3>Preparation</h3>
    <ol className={styles.readingSteps}>
      {reading.steps.map(step => {
        const rows = amounts.steps.get(`written-${step.line}`);
        return <li key={step.line}>
          <p>{stepWords.get(step.line)}</p>
          {step.uses.length ? <ul>
            {step.uses.map((use, index) => <li key={index}>
              <strong>{names.get(use.ingredientId)}</strong>: {shareWords(use.share)}{rows[index].amount ? ` (${rows[index].amount})` : ''}
            </li>)}
          </ul> : <p className={styles.readingBlank}>No ingredients</p>}
          <Flags flags={flagsOn('steps', step.line)} />
        </li>;
      })}
    </ol>
  </section>;
}
