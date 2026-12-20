This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

Use Node.js 22 and pnpm 10.30.2. The committed pnpm lockfile is the dependency source for local development, GitHub Actions and Vercel.

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

Installation generates the Prisma client using a loopback placeholder. Build and installation do not apply migrations. Validate an isolated database first and run `pnpm prisma:deploy` separately during an authorized release.

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

## Environment

HERE credentials:
- `HERE_API_KEY` (required, server-only): used by API routes for Routing v8, Traffic, Incidents, Weather, and POIs. Never expose this key to the browser.
- `NEXT_PUBLIC_HERE_MAPS_KEY` (required for HERE JS maps in the browser): domain-restrict this key to `otw-chi-two.vercel.app` and any custom domains you host on.
- `HERE_APP_ID` (optional): reserved for legacy HERE services that still require an App ID.

Local setup: add these to `.env.local`.  
Vercel: add the same vars in Project Settings → Environment Variables (server for `HERE_API_KEY`; public for `NEXT_PUBLIC_HERE_MAPS_KEY`).  
Run Prisma migrations to add driver navigation settings + telemetry tables (`pnpm prisma migrate dev` or `pnpm prisma migrate deploy`).

Production notes: in-memory caches and rate limits are best-effort only. For production/Vercel, move route caching and rate limiting to Redis/Upstash so instances share limits and hit ratios across regions.

## Style Guide

- **Theme**: Premium minimal, dark-first OTW brand theme via CSS variables in `styles/globals.css`.
- **Core tokens**: `background`, `foreground`, `primary` (OTW red), `secondary` (OTW gold), `border`, `ring`, `surface-1/2/3`.
- **Typography**: Display = Fraunces, body = Manrope (set in `app/layout.tsx`).
- **Spacing**: 4px base unit (`--space-1` to `--space-10`).
- **Interactive palette**: Use `secondary` (gold) for primary CTAs; reserve `primary` (red) for critical or destructive actions.
- **Motion**: Use `duration-300` with `transition-colors`/`transition-opacity`; respect `prefers-reduced-motion`.
- **Accessibility**: Maintain clear focus states (`focus-visible:ring-2` + `ring`) and strong contrast.
- **Reference**: Full design system notes live in `docs/ui-design-system.md`.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to load Fraunces and Manrope for display and body typography.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
