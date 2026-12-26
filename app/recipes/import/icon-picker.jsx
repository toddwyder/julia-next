'use client';

import { useRef, useState } from 'react';

import { BASKET, iconSrc, INGREDIENT_ICONS, isIconId, searchIcons } from '../../../lib/ingredient-icons';
import styles from '../recipes.module.css';

/** The picture an ingredient has now, which opens a searchable list to choose another. */
export default function IconPicker({ icon, onPick }) {
  const dialog = useRef(null);
  // The list is built only while it is open: there are hundreds of pictures.
  const [search, setSearch] = useState(null);
  const shown = isIconId(icon) ? INGREDIENT_ICONS[icon] : 'Basket';

  function pick(id) {
    onPick(id);
    dialog.current.close();
  }

  const choice = (id, name) => <li key={id ?? ''}>
    <button type="button" aria-pressed={id === (isIconId(icon) ? icon : null)} onClick={() => pick(id)}>
      <img src={id ? iconSrc(id) : BASKET} width="44" height="44" alt="" loading="lazy" />{name}
    </button>
  </li>;

  return <div className={styles.readingPicture}>
    <span aria-hidden="true">Icon</span>
    <button type="button" className={styles.iconButton} aria-label={`Icon: ${shown}. Change it`} onClick={() => { setSearch(''); dialog.current.showModal(); }}>
      <img className={styles.readingIcon} src={iconSrc(icon)} width="44" height="44" alt="" />
      <span>{shown}</span>
    </button>
    <dialog ref={dialog} className={styles.iconDialog} aria-label="Choose an icon" onClose={() => setSearch(null)}>
      {search === null ? null : <>
        {/* Typing here is not a change to the recipe, so the review form is not told of it. */}
        <label>Search the icons<input type="search" autoComplete="off" autoFocus value={search} onChange={event => setSearch(event.target.value)} onInput={event => event.stopPropagation()} /></label>
        <ul>
          {choice(null, 'Basket (no icon)')}
          {searchIcons(search).map(([id, name]) => choice(id, name))}
        </ul>
        <button type="button" className={styles.quietButton} onClick={() => dialog.current.close()}>Cancel</button>
      </>}
    </dialog>
  </div>;
}
