import { defineConfig } from "vitest/config";
import path from "node:path";
import { workspaceFileIcons } from "./apps/desktop/scripts/workspace-file-icons";

const repoRoot = path.resolve(__dirname);

export default defineConfig({
  plugins: [workspaceFileIcons()],
  resolve: {
    alias: {
      // Keep React and its renderer on the desktop versions even if pnpm hoists the landing page versions.
      react: path.join(repoRoot, "apps/desktop/node_modules/react"),
      "react-dom": path.join(repoRoot, "apps/desktop/node_modules/react-dom"),
      "@": path.join(repoRoot, "apps/desktop/src/renderer/src"),
      "@shared": path.join(repoRoot, "apps/desktop/src/shared")
    }
  },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    // Let jsdom supply each renderer test's localStorage, even on Node versions with built-in Web Storage.
    execArgv: process.allowedNodeEnvironmentFlags.has("--no-experimental-webstorage")
      ? ["--no-experimental-webstorage"]
      : [],
    passWithNoTests: false,
    coverage: {
      reporter: ["text", "json-summary", "html"],
      reportsDirectory: "coverage",
      include: [
        "apps/desktop/src/main/security/**/*.ts",
        "apps/desktop/src/main/workspace/**/*.ts",
        "apps/desktop/src/renderer/src/stores/note-store/**/*.ts"
      ]
    }
  }
});
