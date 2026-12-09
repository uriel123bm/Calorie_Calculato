import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import basicSsl from "@vitejs/plugin-basic-ssl";
import { VitePWA } from "vite-plugin-pwa";

// When building on Vercel, force the correct values regardless of what env
// vars are set in the Vercel dashboard (which can override .env.production).
// VERCEL is automatically set to "1" by the Vercel build environment.
const isVercel = Boolean(process.env.VERCEL);

export default defineConfig({
  define: isVercel
    ? {
        // Hard-code the correct Vercel-specific values at build time.
        // This prevents wrong VITE_API_BASE / VITE_POSTHOG_HOST values
        // set in the Vercel dashboard from breaking the production app.
        "import.meta.env.VITE_API_BASE": JSON.stringify("/_/backend"),
        "import.meta.env.VITE_POSTHOG_HOST": JSON.stringify("https://eu.i.posthog.com"),
      }
    : {},
  plugins: [
    react(),
    basicSsl(),
    VitePWA({
      // injectManifest: we supply src/sw.ts which handles push events in addition
      // to the standard Workbox precaching injected by the plugin.
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      registerType: "autoUpdate",
      includeAssets: ["icon.svg", "apple-touch-icon.png", "favicon-32.png"],
      manifest: {
        name: "מחשבון קלוריות",
        short_name: "קלוריות",
        description: "מחשב קלוריות למתכונים ומעקב יומי",
        theme_color: "#F7F9F7",
        background_color: "#F7F9F7",
        display: "standalone",
        orientation: "portrait",
        start_url: "/",
        lang: "he",
        dir: "rtl",
        icons: [
          {
            src: "/icon-192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/icon-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any maskable",
          },
        ],
        categories: ["health", "food"],
      },
      injectManifest: {
        // Keep all the same Workbox runtime caching the old generateSW config had.
        injectionPoint: "self.__WB_MANIFEST",
        rollupFormat: "iife",
        globPatterns: ["**/*.{js,css,html,ico,png,svg,woff2}"],
        // Recharts + PostHog push the main bundle past the 2 MiB default.
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024, // 4 MiB
      },
      // הפעלה ב-dev: Web Push צריך Service Worker רשום; בלי זה navigator.serviceWorker.ready לא נפתח
      devOptions: {
        enabled: true,
      },
      workbox: {
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        // Avoid serving the SPA shell when the URL is the API prefix (Vercel mounts FastAPI here).
        navigateFallbackDenylist: [/^\/_\/?backend\b/],
        // API calls must not go through workbox cache strategies.
        runtimeCaching: [
          {
            urlPattern: /\/_\/?backend\//,
            handler: "NetworkOnly",
          },
          {
            urlPattern: /\/\/(?:.*\.)?onrender\.com\//i,
            handler: "NetworkOnly",
          },
          {
            urlPattern: /^https?:\/\/127\.0\.0\.1:8000\//i,
            handler: "NetworkOnly",
          },
          {
            urlPattern: /^https?:\/\/localhost:8000\//i,
            handler: "NetworkOnly",
          },
        ],
        globPatterns: ["**/*.{js,css,html,ico,png,svg,woff2}"],
      },
    }),
  ],
  server: {
    port: 5173,
    strictPort: true,    // fail if busy — avoids silent fallback to another port
    host: true,          // expose on 0.0.0.0 — reachable from phone on same WiFi
    proxy: {
      "/ingredients": "http://127.0.0.1:8000",
      "/recipe":      "http://127.0.0.1:8000",
      "/auth":        "http://127.0.0.1:8000",
      "/sync":        "http://127.0.0.1:8000",
      "/push":        "http://127.0.0.1:8000",
      "/coach":       "http://127.0.0.1:8000",
      "/trainee":     "http://127.0.0.1:8000",
      "/coaching":    "http://127.0.0.1:8000",
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
    globals: true,
  },
});
