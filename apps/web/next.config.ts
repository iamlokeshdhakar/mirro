import type { NextConfig } from "next";

// Read when the site is built, so set it before building.
const apiUrl = (process.env.API_URL ?? "http://localhost:4000").replace(/\/$/, "");

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  turbopack: {
    rules: { "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" } },
  },
  // The website and the API share one address. That makes the session cookie first-party, needs
  // no CORS, and lets /api/eval/session be called on the same link the app is opened with.
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${apiUrl}/api/:path*` },
      // One static page serves every board, and the browser reads the id from the address. As a
      // [boardId] route, Next.js would treat the page as partly dynamic and ask the server for the
      // rest when it opens, which fails offline.
      { source: "/board/:boardId", destination: "/board" },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }] },
    ];
  },
};

export default nextConfig;
