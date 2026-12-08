/**
 * Isolate Jest from the developer .env Redis target.
 * Live API processes on :5001/:5002 already own the local Redis connection;
 * integration tests should use the in-process memory store so /ready is
 * deterministic and suites do not race the shared socket.
 */
import dotenv from "dotenv";

process.env.NODE_ENV = process.env.NODE_ENV || "test";
if (process.env.JEST_USE_REAL_REDIS !== "1") {
  process.env.REDIS_ENABLED = "false";
}

dotenv.config();
