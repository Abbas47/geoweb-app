import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // DuckDB is a native module and must not be bundled.
  serverExternalPackages: ['@duckdb/node-api'],
  outputFileTracingIncludes: { '/api/query': ['./data/*.geojson'] },
  poweredByHeader: false,
  // Do not write AGENTS.md into the project.
  agentRules: false,
  experimental: { agentUpgrade: false },
  devIndicators: { position: 'bottom-right' }, // the default place covers the question box
};

export default nextConfig;
