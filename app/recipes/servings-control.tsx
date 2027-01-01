import { servingsText } from '../../lib/scale';
import { madeSaid } from '../../lib/servings';
import styles from './recipes.module.css';

// `made` is how many the recipe says it makes, or null when it says nothing a number can scale.
// `guess` is whether that number is one, so every size of it is said as "about". `words` are the
// recipe's own, said instead where they count something other than servings, such as cups.
export default function ServingsControl({ made, guess, words, factor, onChange }: { made: number | null; guess: boolean; words: string | null; factor: number; onChange: (factor: number) => void }) {
  const servings = made === null ? null : made * factor;
  const multiples: [string, number][] = [['Half', 1 / 2], ['Double', 2], ...(made === null ? [['Triple', 3] as [string, number]] : [])];
  // A whole number of servings on each press, also from a halved "1½".
  const step = (next: number) => onChange(next / made!);

  return <div className={styles.servings} role="group" aria-label="Servings">
    {servings === null ? null : <button type="button" aria-label="Fewer servings" disabled={servings <= 1} onClick={() => step(Math.max(1, Math.ceil(servings - 1 - 1e-9)))}>−</button>}
    <p role="status">{servings === null
      ? factor === 1 ? 'Original amounts' : `${multiples.find(([, times]) => times === factor)?.[0]} the recipe`
      : madeSaid(words, factor) ?? `Servings: ${guess ? 'about ' : ''}${servingsText(servings)}`}</p>
    {servings === null ? null : <button type="button" aria-label="More servings" onClick={() => step(Math.floor(servings + 1 + 1e-9))}>+</button>}
    {multiples.map(([name, times]) => <button key={name} type="button" aria-pressed={factor === times} onClick={() => onChange(times)}>{name}</button>)}
    <button type="button" disabled={factor === 1} onClick={() => onChange(1)}>Original</button>
  </div>;
}
