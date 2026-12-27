import type { System } from '../../lib/units';
import styles from './recipes.module.css';

const CHOICES: [System, string][] = [['written', 'As written'], ['metric', 'Metric'], ['imperial', 'Imperial']];

export default function UnitsControl({ system, onChange }: { system: System; onChange: (system: System) => void }) {
  return <div className={styles.servings} role="group" aria-label="Units">
    {CHOICES.map(([value, name]) => <button key={value} type="button" aria-pressed={system === value} onClick={() => onChange(value)}>{name}</button>)}
  </div>;
}
