import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const raiz = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: { alias: { "@": path.resolve(raiz, "./src") } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.js"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      VITE_SUPABASE_URL: "http://supabase.prueba",
      VITE_SUPABASE_ANON_KEY: "prueba",
    },
  },
});
