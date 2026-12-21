import type { Metadata, Viewport } from 'next';
import { NeonAuthUIProvider } from '@neondatabase/auth/react';
import { authClient } from '@/lib/auth/client';
import { Fraunces, Manrope } from 'next/font/google';
import '../styles/globals.css';
import OtwCookieConsent from '@/components/ui/otw/OtwCookieConsent';
import { ThemeProvider } from '@/components/theme-provider';
import ErrorEventRedirector from '@/components/error/ErrorEventRedirector';
import DeploymentUpdateChecker from '@/components/system/DeploymentUpdateChecker';
import GlobalPageLogo from '@/components/branding/GlobalPageLogo';
import AnalyticsProvider from '@/components/analytics/AnalyticsProvider';
import { Toaster } from '@/components/ui/toaster';

const manrope = Manrope({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-sans',
});

const fraunces = Fraunces({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-display',
});

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#0c0c0c',
};

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || 'https://ontheeway.com'),
  title: {
    default: 'OTW Delivery & Dispatch',
    template: '%s | OTW',
  },
  description: 'Fort Wayne delivery and dispatch support for food, catering, local pickups, and business handoffs.',
  alternates: { canonical: '/' },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${manrope.variable} ${fraunces.variable}`} suppressHydrationWarning>
      <head>
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <link rel="manifest" href="/manifest.webmanifest" />
        <link rel="icon" href="/icons/otw-192.svg" />
        <link rel="apple-touch-icon" href="/icons/otw-192.svg" />
      </head>
      <body className="min-h-screen bg-background text-foreground antialiased relative font-sans">
        {process.env.OTW_SYNTHETIC_STAGING === 'true' ? (
          <div role="note" className="border-b border-border bg-muted px-4 py-3 text-center text-sm font-medium text-foreground">
            Test environment. Requests and payments are simulated; no real service will be dispatched.
          </div>
        ) : null}
        <NeonAuthUIProvider
          authClient={authClient}
          redirectTo="/dashboard"
          emailOTP
        >
          <ThemeProvider
            attribute="class"
            defaultTheme="dark"
            enableSystem
            disableTransitionOnChange
          >
            <DeploymentUpdateChecker />
            <ErrorEventRedirector />
            <GlobalPageLogo />
            <AnalyticsProvider />
            {children}
            <Toaster />
            <OtwCookieConsent />
          </ThemeProvider>
        </NeonAuthUIProvider>
      </body>
    </html>
  );
}
