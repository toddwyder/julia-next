'use client';

import { useState } from 'react';

import { bookmarkFor, buttonKey } from '../../../lib/web-clipper';
import styles from '../../recipes/recipes.module.css';

export default function BrowserButtonPage() {
  const [pressed, setPressed] = useState(false);
  return (
    <main className={`${styles.apothecaryPage} ${styles.recipePage}`}>
      <h1 className={styles.displayHeading}>Browser button</h1>
      <p>On a computer, Send to Julia reads the recipe on the page you have open, even on sites that block Julia. You check the recipe before she keeps it.</p>
      <h2>Add it to Chrome</h2>
      <ol>
        <li><a href="/send-to-julia.zip" download>Download Send to Julia</a>.</li>
        <li>In your Downloads folder, right-click the file and press Extract All. Keep the folder it makes: Chrome runs Send to Julia from there.</li>
        <li>In Chrome, go to <strong>chrome://extensions</strong> and turn on Developer mode, at the top right.</li>
        <li>Press Load unpacked and choose that folder.</li>
        <li>Press the puzzle piece beside the address bar, then the three dots beside Send to Julia, then Pin to toolbar.</li>
      </ol>
      <p>Then open a recipe on any site and press Julia&rsquo;s icon beside the address bar.</p>
      <h2>Or use a bookmark</h2>
      <p>This needs nothing installed, but some sites stop it.</p>
      <ol>
        <li>Show your browser&rsquo;s bookmarks bar: press Ctrl+Shift+B, or Command+Shift+B on a Mac.</li>
        <li>Drag the button below onto that bar.</li>
        <li>Open a recipe on any site and press &ldquo;Send to Julia&rdquo; on the bar.</li>
      </ol>
      {/* React refuses a javascript: address as a prop, so it is set on the element. */}
      <p><a className={styles.solidButton} ref={link => link?.setAttribute('href', bookmarkFor(window.location.origin, buttonKey()))}
        onClick={event => { event.preventDefault(); setPressed(true); }}>Send to Julia</a></p>
      <p role="status" className={styles.importHint}>{pressed ? 'Drag this button to the bookmarks bar. Pressing it here does nothing.' : ''}</p>
      <p className={styles.importHint}>The bookmark works in the browser it was made in. On another computer, make it there too.</p>
      <p className={styles.importHint}>Some sites do not let the page be handed over. Julia then uses the recipe the page publishes for search engines. If nothing opens at all, that site blocks bookmarks, so use the Chrome one above.</p>
    </main>
  );
}
