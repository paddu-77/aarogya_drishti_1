// import { defineConfig } from "vite";
// import react from "@vitejs/plugin-react";
// const apiProxyTarget = process.env.VITE_API_PROXY_TARGET || "http://localhost:5001";
// const allowedDevHosts = String(process.env.VITE_DEV_ALLOWED_HOSTS || "")
//   .split(",")
//   .map(function (host) { return host.trim(); })
//   .filter(Boolean);
// // JSX lives in .js files (App.js, index.js) so tell esbuild to treat .js as JSX
// export default defineConfig({
//   plugins: [react({ include: /\.(js|jsx)$/ })],
//   esbuild: { loader: "jsx", include: /src\/.*\.js$/, exclude: [] },
//   optimizeDeps: { esbuildOptions: { loader: { ".js": "jsx" } } },
//   server: {
//     port: 3000,
//     host: "0.0.0.0",
//     allowedHosts: allowedDevHosts,
//     proxy: {
//       "/api": { target: apiProxyTarget, changeOrigin: true },
//     },
//   },
// });
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

function offlinePrecacheManifest() {
  let version = "v3";
  return {
    name: "offline-precache-manifest",
    generateBundle: function (_, bundle) {
      const assets = Object.values(bundle)
        .filter(function (file) {
          return (file.type === "chunk" || file.type === "asset") &&
            /\.(?:js|css|woff2?|ttf|svg|png|webp|jpe?g|ico)$/i.test(file.fileName);
        })
        .map(function (file) { return "/" + file.fileName; })
        .sort();
      version = "v" + createHash("sha256").update(assets.join("\n")).digest("hex").slice(0, 12);
      this.emitFile({
        type: "asset",
        fileName: "offline-precache-manifest.json",
        source: JSON.stringify({ assets: assets }),
      });
    },
    writeBundle: function (outputOptions) {
      const serviceWorker = path.resolve(outputOptions.dir || "dist", "sw.js");
      if (!fs.existsSync(serviceWorker)) return;
      const source = fs.readFileSync(serviceWorker, "utf8");
      fs.writeFileSync(serviceWorker, source.replace(/const VERSION = "[^"]+";/, 'const VERSION = "' + version + '";'));
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");

  const apiProxyTarget =
    env.VITE_API_PROXY_TARGET || "http://localhost:5001";

  const allowedDevHosts = String(
    env.VITE_DEV_ALLOWED_HOSTS || ""
  )
    .split(",")
    .map((host) => host.trim())
    .filter(Boolean);

  return {
    plugins: [
      react({
        include: /\.(js|jsx)$/,
      }),
      offlinePrecacheManifest(),
    ],

    // JSX is used inside .js files
    esbuild: {
      loader: "jsx",
      include: /src\/.*\.js$/,
      exclude: [],
    },

    optimizeDeps: {
      esbuildOptions: {
        loader: {
          ".js": "jsx",
        },
      },
    },

    server: {
      host: "0.0.0.0",
      port: 3000,
      strictPort: true,

      // Allow the current Cloudflare frontend hostname
      allowedHosts: allowedDevHosts,

      // Forward frontend API requests to Express
      proxy: {
        "/api": {
          target: apiProxyTarget,
          changeOrigin: true,
        },
      },
    },
  };
});