import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  experimental: {
    // Server Actions receive whole grids on publish; the default 1 MB is tight
    // at 50 teachers x 30 classes.
    serverActions: { bodySizeLimit: '4mb' },
  },
  typedRoutes: false,
};

export default nextConfig;
