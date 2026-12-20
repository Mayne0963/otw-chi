import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  async headers() {
    return [
      {
        source: '/auth/:recovery(forgot-password|reset-password)/:path*',
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
    ];
  },
  experimental: {
    // App Router is enabled by using the /app directory
  }
};

export default nextConfig;
