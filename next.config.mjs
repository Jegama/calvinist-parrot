// Crawlers must be able to fetch the generic page to see noindex. Reading a transcript
// is a separate, token-bearing POST that the page makes only after a reader acts.
const shareHeaders = [
  { key: 'X-Robots-Tag', value: 'noindex, nofollow, nosnippet' },
  { key: 'Cache-Control', value: 'private, no-store' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'cultofthepartyparrot.com',
        port: '',
        pathname: '/parrots/**',
      },
    ],
  },
  async headers() {
    return [{
      source: '/share/conversation',
      headers: shareHeaders,
    }, {
      source: '/api/web/shared/:path*',
      headers: shareHeaders,
    }, {
      source: '/api/web/chats/:chatId/share',
      headers: shareHeaders,
    }, {
      source: '/:page(reset-password|verify-email)',
      headers: [
        { key: 'Cache-Control', value: 'private, no-store' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
      ],
    }, {
      source: '/admin/analytics',
      headers: [{ key: 'Cache-Control', value: 'private, no-store' }],
    }, {
      source: '/auth/mcp/consent/:path*',
      headers: [
        { key: 'Cache-Control', value: 'private, no-store' },
        { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
        { key: 'Referrer-Policy', value: 'same-origin' },
      ],
    }];
  },
  async rewrites() {
    return [
      {
        source: '/api/bible/:path*',
        destination: 'https://bible.helloao.org/api/:path*',
      },
    ];
  },
  outputFileTracingIncludes: {
    '/': ['./node_modules/.prisma/client/**/*'],
    '/api/**': ['./node_modules/.prisma/client/**/*'],
  },
}

export default nextConfig
