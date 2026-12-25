import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** Loads the bundle as a plain deferred script, which also works where module scripts are blocked. */
const plainScript: Plugin = {
  name: "plain-script",
  enforce: "post",
  transformIndexHtml: (html) => html.replace(/<script type="module" crossorigin/, "<script defer").replaceAll(" crossorigin", ""),
};

// "preview-page" builds a stand-alone page that runs the same estimate code in the browser instead of
// calling the Node server, so the app can be tried from a plain web page before it is hosted.
export default defineConfig(({ mode }) => {
  const preview = mode === "preview-page";
  return {
    root: "web",
    base: preview ? "./" : "/",
    plugins: preview ? [react(), plainScript] : [react()],
    resolve: preview ? { alias: [{ find: /^\.\/api\.ts$/, replacement: here("./web/src/api.preview.ts") }] } : {},
    build: {
      outDir: here(preview ? "./dist-preview" : "./dist"),
      emptyOutDir: true,
      minify: !preview,
      rollupOptions: preview
        ? { output: { format: "iife", entryFileNames: "app.js", assetFileNames: "app[extname]" } }
        : {},
    },
    server: { proxy: { "/api": "http://localhost:3001" } },
  };
});
