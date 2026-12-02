import { Suspense } from 'react';

import SiteNav from './site-nav';
import './fonts.css';
import './vintage.css';

export const metadata = {
  title: 'Julia',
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
