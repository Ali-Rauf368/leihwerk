const api = process.env.API_URL ?? "http://127.0.0.1:4810";
export default {
  experimental: { proxyTimeout: 300_000 }, // AI answers can take longer than the default 30 seconds
  reactStrictMode: true,
  transpilePackages: ["@leihwerk/core"],
  compress: false, // gzip would buffer the live event stream
  // The browser only ever talks to this origin, so the session cookie stays first-party and no CORS is needed.
  async rewrites() { return [{ source: "/api/:path*", destination: `${api}/api/:path*` }]; },
};
