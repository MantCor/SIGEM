import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const raiz = path.dirname(fileURLToPath(import.meta.url));

// La planta trabaja con la hora de Chile; el servidor de GitHub, con la de Londres.
process.env.TZ = "America/Santiago";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(raiz, "./src") } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.{js,jsx}"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      VITE_SUPABASE_URL: "http://supabase.prueba",
      VITE_SUPABASE_ANON_KEY: "prueba",
    },
  },
});
