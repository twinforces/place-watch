/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
  outputFileTracingExcludes: {
    "*": ["./data/entities.json", "./data/seed.json", "./data/extras.json"],
  },
  outputFileTracingIncludes: {
    "/api/**/*": ["./migrations/**/*"],
  },
};

export default nextConfig;
