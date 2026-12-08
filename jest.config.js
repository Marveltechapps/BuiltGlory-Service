export default {
  testEnvironment: "node",
  // ESM setup: force memory Redis before dotenv fills REDIS_URL from .env
  setupFiles: ["<rootDir>/src/tests/jest.setup.js"],
  testMatch: ["**/src/tests/**/*.test.js"],
  collectCoverageFrom: ["src/**/*.js", "!src/server.js", "!src/docs/**", "!src/tests/**"],
  coverageDirectory: "coverage",
  coverageReporters: ["text-summary", "json-summary", "lcov"]
};