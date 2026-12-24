import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// "vite build --mode pages" makes the version for GitHub Pages: the backend
// runs in the browser, and all links are relative.
export default defineConfig(({ mode }) => {
  const pages = mode === "pages";
  const server = fileURLToPath(new URL(`./src/server/${pages ? "in-page" : "http"}.ts`, import.meta.url));
  return {
    plugins: [react()],
    base: pages ? "./" : "/",
    build: { outDir: pages ? "dist-pages" : "dist" },
    worker: { format: "es" },
    resolve: { alias: { "@server": server } },
    server: { proxy: { "/api": { target: "http://127.0.0.1:8000", ws: true } } },
  };
});
