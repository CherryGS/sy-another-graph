import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// SiYuan resolves relative images against the Git tag online and the plugin
// directory after installation. Keep both trees identical for these assets.
function marketplaceDocs(): Plugin {
  const root = resolve(import.meta.dirname, "../..");
  return {
    name: "marketplace-docs",
    buildStart() {
      const read = (path: string) => {
        this.addWatchFile(path);
        return readFileSync(path);
      };
      const manifest = JSON.parse(
        read(resolve(import.meta.dirname, "public/plugin.json")).toString(),
      );
      const repo = `${manifest.url}/blob/v${manifest.version}/`;
      for (const fileName of new Set<string>(Object.values(manifest.readme))) {
        // Text links should open rendered documents, including the language switch.
        const source = read(resolve(root, fileName))
          .toString()
          .replace(/(?<!!)\[([^\]\n]+)\]\(([\w./-]+)\)/g, `[$1](${repo}$2)`);
        this.emitFile({ type: "asset", fileName, source });
      }
      const screenshots = readdirSync(resolve(root, "screenshots"))
        .filter((name) => name.endsWith(".jpg"))
        .map((name) => `screenshots/${name}`);
      for (const fileName of ["preview.jpg", ...screenshots]) {
        this.emitFile({ type: "asset", fileName, source: read(resolve(root, fileName)) });
      }
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), marketplaceDocs()],
  build: {
    emptyOutDir: mode !== "development",
    lib: {
      entry: resolve(import.meta.dirname, "src/bootstrap/host.ts"),
      formats: ["cjs"],
      fileName: () => "index.js",
    },
    rolldownOptions: {
      external: ["siyuan"],
      output: { exports: "default" },
    },
  },
}));
