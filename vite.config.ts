import { defineConfig } from "vitest/config";

// base "./" keeps every path relative, so the same build works at a domain root
// or under a GitHub Pages project path like /vocal-trainer/.
export default defineConfig({
  base: "./",
  build: { target: "es2020" },
  test: { environment: "node" },
});
