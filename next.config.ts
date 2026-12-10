import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // the handler reads its instruction bundle next to its own code: Node loads the package as it is, unbundled
  serverExternalPackages: ["survey-ai-server"],
  webpack: (config) => {
    // SurveyJS packages are symlinked from the sibling survey-library / survey-creator checkouts. Keep the symlinked
    // paths so their imports (react, survey-core, ...) resolve from this app's node_modules and are not duplicated.
    config.resolve.symlinks = false;
    return config;
  },
};

export default nextConfig;
