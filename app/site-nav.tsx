'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import KeepOffline from './keep-offline';
import vintage from './layout.module.css';
import styles from './apothecary.module.css';

// A destination with no `href` is not built yet. `covers` says which addresses make it the current one.
type Destination = { label: string; href?: string; covers?: (pathname: string) => boolean };

const destinations: Destination[] = [
  { label: 'Library', href: '/recipes', covers: path => path === '/recipes' || path.startsWith('/recipes/') },
  { label: 'Lab' },
  { label: 'Menus' },
  { label: 'Prep List' },
  { label: 'Shopping List', href: '/shopping', covers: path => path === '/shopping' },
  { label: 'Settings', href: '/settings', covers: path => path === '/settings' || path.startsWith('/settings/') || path === '/icons-todo' },
];

export function RecipeCommands({ className = '' }) {
  return (
    <div className={`${styles.commands} ${className}`}>
      <Link href="/recipes/import" className={styles.importButton}>Import</Link>
      <Link href="/recipes/new" className={styles.addButton}>Add recipe</Link>
    </div>
  );
}

export default function SiteNav({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [notice, setNotice] = useState('');
  const current = destinations.find(destination => destination.covers?.(pathname));
  if (!current) return (
    <>
      {pathname === '/' ? <KeepOffline /> : null}
      <header className={`vintage-column ${vintage.masthead}`}>
        <Link href="/" className={vintage.logo}><Image src="/assets/vintage-logo.png" alt="Julia" width={144} height={70} priority /></Link>
        <p className={vintage.cookbook}>❧ The Julia Cookbook ☙</p>
        <p className={vintage.established}>established 1961</p>
        <span className={vintage.flourish} aria-hidden="true" />
      </header>
      <div className="vintage-column"><nav aria-label="Main" className={vintage.nav}><Link href="/recipes" className={vintage.tab}>Library</Link><Link href="/shopping" className={vintage.tab}>Shopping List</Link></nav></div>
      {children}
    </>
  );
  return (
    <div className={styles.shell}>
      <header className={styles.masthead}>
        <Link href="/" className={styles.logo}><Image src="/apothecary/julia-logo.png" alt="Julia" width={770} height={244} priority /></Link>
        <nav aria-label="Main" className={styles.nav}>
          {destinations.map(destination => {
            const { label, href } = destination;
            return href
              ? <Link key={label} href={href} className={destination === current ? styles.active : undefined} aria-current={destination === current ? 'page' : undefined}>{label}</Link>
              : <button key={label} type="button" aria-disabled="true" title={`${label} is not available yet.`} onClick={() => setNotice(`${label} is not available yet.`)}>{label}</button>;
          })}
        </nav>
        <RecipeCommands className={styles.desktopCommands} />
      </header>
      {notice ? <div role="status" className={styles.navNotice}><span>{notice}</span><button type="button" onClick={() => setNotice('')}>Dismiss</button></div> : null}
      {children}
    </div>
  );
}
