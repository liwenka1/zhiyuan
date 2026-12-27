import { resolve } from "path";
import { readdirSync, readFileSync } from "node:fs";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import pkg from "./package.json";
import { workspaceFileIcons } from "./scripts/workspace-file-icons";

const pdfAssets = resolve(__dirname, "node_modules/pdfjs-dist");
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        "@shared": resolve(__dirname, "src/shared")
      }
    },
    build: {
      rollupOptions: {
        output: {
          format: "es" // 输出 ESM 格式
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        "@shared": resolve(__dirname, "src/shared")
      }
    },
    build: {
      rollupOptions: {
        output: {
          format: "cjs", // CommonJS 格式
          entryFileNames: "[name].cjs" // 输出 .cjs 文件
        }
      }
    }
  },
  renderer: {
    worker: { format: "es" },
    // Pre-bundle shared editor modules and worker-only imports before the first renderer request.
    // Discovering them during startup otherwise invalidates the module graph mid-load.
    optimizeDeps: {
      include: [
        "react/compiler-runtime",
        "@codemirror/commands",
        "@codemirror/merge",
        "papaparse",
        "@e965/xlsx",
        "fflate",
        "officeparser/slim",
        "office-oxide-wasm/web"
      ]
    },
    build: {
      // Keep fonts as separate files so they can load under the renderer's CSP.
      assetsInlineLimit: (filePath) => (/\.(woff2?|ttf)$/i.test(filePath) ? false : undefined)
    },
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
      __PDF_DEV_PATH__: JSON.stringify("/@fs/" + pdfAssets.replaceAll("\\", "/") + "/")
    },
    resolve: {
      alias: {
        "@office-wasm": resolve(__dirname, "node_modules/office-oxide-wasm/web"),
        "@renderer": resolve(__dirname, "src/renderer/src"),
        "@": resolve(__dirname, "src/renderer/src"),
        "@shared": resolve(__dirname, "src/shared")
      }
    },
    plugins: [
      workspaceFileIcons(),
      {
        name: "local-pdf-assets",
        apply: "build",
        generateBundle() {
          for (const dir of ["cmaps", "wasm", "standard_fonts", "iccs"]) {
            for (const name of readdirSync(resolve(pdfAssets, dir))) {
              this.emitFile({
                type: "asset",
                fileName: `pdf-assets/${dir}/${name}`,
                source: readFileSync(resolve(pdfAssets, dir, name))
              });
            }
          }
        }
      },
      react({
        babel: {
          plugins: [["babel-plugin-react-compiler", {}]]
        }
      }),
      tailwindcss()
    ]
  }
});
