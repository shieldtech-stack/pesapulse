import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* Static export: the app is a client-side SPA backed directly by Supabase,
   * so it can be hosted on Cloudflare Pages (and any static host). */
  output: "export",

  experimental: {
    agentFeedback: true,
  },

  allowedDevOrigins: ["100.126.45.78", "127.0.0.1", "localhost"],

  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

import('@opennextjs/cloudflare').then(m => m.initOpenNextCloudflareForDev());
