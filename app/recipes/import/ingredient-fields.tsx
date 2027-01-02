'use client';

import type { ComponentPropsWithoutRef } from 'react';

import { amountText, holdsFigure, openedNote } from '../../../lib/import-review';
import type { IngredientEdit } from '../../../lib/recipe-edit';
import type { ReadIngredient } from '../../../lib/recipe-reading/shape';
import styles from '../recipes.module.css';
import IconPicker from './icon-picker';

type Props = {
  /** Names this ingredient's group of boxes. */
  label: string;
  ingredient: ReadIngredient;
  /** The ingredient's line as written; '' for a new one. */
  line: string;
  edit: IngredientEdit;
  /** The icon the button shows. */
  icon: string | null | undefined;
  bad?: boolean;
  disabled?: boolean;
  onChange: (changes: IngredientEdit) => void;
};

/** One ingredient's icon, amount, unit, name and note, on the review screen and the edit screen. */
export default function IngredientFields({ label, ingredient, line, edit, icon, bad, disabled, onChange }: Props) {
  const note = openedNote(ingredient, line);
  const boxed = holdsFigure(note);
  const box = (name: 'quantity' | 'unit' | 'name' | 'notes', title: 'Amount' | 'Unit' | 'Name' | 'Note', value: string, props: ComponentPropsWithoutRef<'input'>) =>
    <label className={styles[`reading${title}`]}>{title}
      <input type="text" autoComplete="off" value={value} onChange={event => onChange({ [name]: event.target.value })} {...props} />
    </label>;
  return <>
    <fieldset className={boxed ? `${styles.readingFields} ${styles.readingNoted}` : styles.readingFields} disabled={disabled} aria-label={label}>
      <IconPicker icon={icon} onPick={(picked: string | null) => onChange({ icon: picked })} />
      {box('quantity', 'Amount', edit.quantity ?? amountText(ingredient.quantity), { id: `reading-amount-${ingredient.id}`, 'aria-invalid': bad || undefined })}
      {box('unit', 'Unit', edit.unit ?? ingredient.unit ?? '', { maxLength: 40, autoCapitalize: 'off' })}
      {box('name', 'Name', edit.name ?? ingredient.name, { id: `reading-name-${ingredient.id}`, maxLength: 200 })}
      {boxed ? box('notes', 'Note', edit.notes ?? note!, { maxLength: 500, autoCapitalize: 'off' }) : null}
    </fieldset>
    {note && !boxed ? <p className={styles.readingNotes}>Note: {note}</p> : null}
  </>;
}
