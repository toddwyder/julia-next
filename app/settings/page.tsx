import Link from 'next/link';
import styles from '../recipes/recipes.module.css';

const entries = [
  { href: '/icons-todo', name: 'Icons to make', description: 'Ingredients that got the basket, so the icons can be made' },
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
