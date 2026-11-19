import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // The desktop app ships .next/standalone: a self-contained server.js plus only
  // the node_modules it needs.
  output: 'standalone',
  experimental: {
    // Server Actions receive whole grids on publish; the default 1 MB is tight
    // at 50 teachers x 30 classes.
    serverActions: { bodySizeLimit: '4mb' },
  },
  // Prisma loads its query engine by path at run time, which file tracing
  // cannot see. Include the generated client (it holds the engine for every
  // platform in `binaryTargets`); electron/after-pack.cjs drops the ones a given
  // build does not need.
  outputFileTracingIncludes: {
    '/**': ['./node_modules/.prisma/client/**/*', './node_modules/@prisma/client/**/*'],
  },
  typedRoutes: false,
};

export default nextConfig;
