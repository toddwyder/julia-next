'use client';

import { useState } from 'react';

import { bookmarkFor, buttonKey } from '../../../lib/web-clipper';
import styles from '../../recipes/recipes.module.css';

export default function BrowserButtonPage() {
  const [pressed, setPressed] = useState(false);
  return (
    <main className={`${styles.apothecaryPage} ${styles.recipePage}`}>
      <h1 className={styles.displayHeading}>Browser button</h1>
      <p>On a computer, this button sends the recipe page you are looking at to Julia. You check the recipe before she keeps it.</p>
      <ol>
        <li>Show your browser&rsquo;s bookmarks bar: press Ctrl+Shift+B, or Command+Shift+B on a Mac.</li>
        <li>Drag the button below onto that bar.</li>
        <li>Open a recipe on any site and press &ldquo;Send to Julia&rdquo; on the bar.</li>
      </ol>
      {/* React refuses a javascript: address as a prop, so it is set on the element. */}
      <p><a className={styles.solidButton} ref={link => link?.setAttribute('href', bookmarkFor(window.location.origin, buttonKey()))}
        onClick={event => { event.preventDefault(); setPressed(true); }}>Send to Julia</a></p>
      <p role="status" className={styles.importHint}>{pressed ? 'Drag this button to the bookmarks bar. Pressing it here does nothing.' : ''}</p>
      <p className={styles.importHint}>The button works in the browser it was made in. On another computer, make it there too.</p>
      <p className={styles.importHint}>Some sites do not let the page be handed over. Julia then uses the recipe the page publishes for search engines. If nothing opens at all, that site blocks bookmark buttons, so copy its link into Import.</p>
    </main>
  );
}
