import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'" },
      ],
    }];
  },
  // Keep verification servers/build output separate from the user's running app.
  ...(process.env.CYANYI_ISOLATED_RUNTIME === "1" ? { distDir: ".backups/catalog-next", experimental: { cpus: 2 } } : {}),
};

export default nextConfig;
