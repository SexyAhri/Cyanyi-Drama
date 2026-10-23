import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep verification servers/build output separate from the user's running app.
  ...(process.env.CYANYI_ISOLATED_RUNTIME === "1" ? { distDir: ".backups/catalog-next", experimental: { cpus: 2 } } : {}),
};

export default nextConfig;
