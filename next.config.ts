import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  webpack: (config) => {
    // SurveyJS packages are symlinked from C:\survey.js\LibAI2. Keep the symlinked paths so their
    // imports (react, survey-core, ...) resolve from this app's node_modules and are not duplicated.
    config.resolve.symlinks = false;
    return config;
  },
};

export default nextConfig;
