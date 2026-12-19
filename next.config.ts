import type { NextConfig } from 'next';
import { appOrigin } from './src/lib/config';

const origin = new URL(appOrigin());

const config: NextConfig = {
  poweredByHeader: false,
  allowedDevOrigins: [origin.hostname],
  agentRules: false,
  experimental: { agentUpgrade: false },
  logging: { incomingRequests: false },
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
        ...(origin.protocol === 'https:' ? [
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' }
        ] : [])
      ]
    }, {
      source: '/api/:path*',
      headers: [
        { key: 'Content-Security-Policy', value: "default-src 'none'; frame-ancestors 'none'; base-uri 'none'" },
        { key: 'Cache-Control', value: 'private, no-store' }
      ]
    }];
  }
};
export default config;

