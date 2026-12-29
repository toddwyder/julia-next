import Link from 'next/link';
import styles from '../recipes/recipes.module.css';

const entries = [
  { href: '/settings/staples', name: 'Pantry staples', description: 'What you always have, so a recipe does not put it on your list unasked' },
  { href: '/icons-todo', name: 'Icons to make', description: 'Ingredients that got the basket, so the icons can be made' },
  { href: '/settings/voice', name: 'Voice adding', description: 'Sign in to Google once, so “Hey Google, add it to my shopping list” reaches Julia' },
  { href: '/settings/browser-button', name: 'Browser button', description: 'Send a recipe to Julia from a page on your computer' },
];

export default function SettingsPage() {
  return (
    <main className={`${styles.apothecaryPage} ${styles.recipePage}`}>
      <h1 className={styles.displayHeading}>Settings</h1>
      <ul className={styles.settingsList}>
        {entries.map(({ href, name, description }) => <li key={href}>
          <Link href={href}>{name}</Link>
          <p className={styles.importHint}>{description}</p>
        </li>)}
      </ul>
    </main>
  );
}
