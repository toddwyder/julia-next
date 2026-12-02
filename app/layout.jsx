import { Suspense } from 'react';

import SiteNav from './site-nav';
import './fonts.css';
import './vintage.css';

export const metadata = {
  title: 'Julia',
  icons: { icon: '/apothecary/julia-tab-icon.png' },
};

export const viewport = {
  themeColor: '#2D4F36',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <Suspense fallback={null}>
          <SiteNav>{children}</SiteNav>
        </Suspense>
      </body>
    </html>
  );
}
