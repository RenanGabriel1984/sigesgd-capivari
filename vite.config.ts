import { vlyPlugin } from "@vly-ai/integrations";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import path from "path";
import { defineConfig } from "vite";

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    vlyPlugin(),
    tailwindcss(),
    VitePWA({
      // Preview/desenvolvimento: SEM service worker. Um SW antigo no navegador
      // servia o app shell precacheado (index.html + bundle velho) e ignorava o
      // deploy novo. No preview o HTML vem sempre da rede; o sw.js publicado é
      // o autodestrutivo de public/sw.js, que remove a versão antiga dos
      // clientes. Produção segue com o PWA habilitado.
      disable:
        String(process.env.VITE_APP_ENV ?? "").trim().toLowerCase() === "development" ||
        String(process.env.VITE_APP_ENV ?? "").trim().toLowerCase() === "desenvolvimento",
      // autoUpdate: a nova versão do service worker assume imediatamente
      // (skipWaiting + clientsClaim) e o cache desatualizado é apagado —
      // nenhuma versão antiga do app fica presa apresentando dados antigos.
      registerType: "autoUpdate",
      includeAssets: ["/logo.svg"],
      manifest: {
        name: "Gestão de Estoque SGGD",
        short_name: "Estoque SGGD",
        description: "Sistema Integrado de Gestão da Secretaria de Gestão e Governo Digital — Capivari",
        start_url: "/",
        display: "standalone",
        background_color: "#ffffff",
        theme_color: "#0f172a",
        lang: "pt-BR",
        icons: [
          {
            src: "/logo.svg",
            sizes: "any",
            type: "image/svg+xml",
            purpose: "any",
          },
          {
            src: "/logo.svg",
            sizes: "any",
            type: "image/svg+xml",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        // O index.html NÃO entra no precache e não há navigateFallback: era
        // exatamente esse par que mantinha o app shell antigo preso no service
        // worker e servia o bundle velho mesmo depois do deploy. Sem eles, toda
        // navegação vai à rede e recebe o index.html/bundles novos.
        globPatterns: ["**/*.{js,css,ico,svg,png,woff2}"],
        // Undefined explícito: o vite-plugin-pwa aplica navigateFallback
        // "index.html" por padrão, o que recriaria a rota de navegação para um
        // HTML que já não está no precache.
        navigateFallback: undefined,
        // /sw-update.js força a atualização nas janelas que ainda estão sob um
        // service worker antigo (ver public/sw-update.js).
        importScripts: ["/sw-update.js"],
        // IMPORTANTE: nenhum runtimeCaching. Dados de produtos, estoque,
        // organizações, solicitações, movimentações, entradas, lotes e
        // usuários (Convex) NUNCA passam pelo cache do service worker —
        // o cliente Convex fala direto com o deployment em tempo real.
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
    // Force a single copy of React across all packages (including vlyPlugin).
    // Without this, @vly-ai/integrations can resolve its own React copy, which
    // triggers "Invalid hook call" errors at runtime.
    dedupe: ["react", "react/jsx-runtime", "react-dom", "react-dom/client"],
  },
  build: {
    // Enable source maps for better debugging (disable in production if needed)
    sourcemap: false,
    // Optimize chunk splitting
    rollupOptions: {
      output: {
        // Manual chunk splitting for better caching and lazy loading
        manualChunks: {
          // Vendor chunks for large libraries
          'react-vendor': ['react', 'react-dom', 'react-router'],
          'convex-vendor': ['convex'],
          // Large UI library chunks
          'radix-ui': [
            '@radix-ui/react-accordion',
            '@radix-ui/react-alert-dialog',
            '@radix-ui/react-avatar',
            '@radix-ui/react-checkbox',
            '@radix-ui/react-collapsible',
            '@radix-ui/react-context-menu',
            '@radix-ui/react-dialog',
            '@radix-ui/react-dropdown-menu',
            '@radix-ui/react-hover-card',
            '@radix-ui/react-label',
            '@radix-ui/react-menubar',
            '@radix-ui/react-navigation-menu',
            '@radix-ui/react-popover',
            '@radix-ui/react-progress',
            '@radix-ui/react-radio-group',
            '@radix-ui/react-scroll-area',
            '@radix-ui/react-select',
            '@radix-ui/react-separator',
            '@radix-ui/react-slider',
            '@radix-ui/react-switch',
            '@radix-ui/react-tabs',
            '@radix-ui/react-toggle',
            '@radix-ui/react-toggle-group',
            '@radix-ui/react-tooltip',
          ],
          // Heavy optional libraries - separate chunks for better lazy loading
          'framer-motion': ['framer-motion'],
          'charts': ['recharts'],
          'forms': ['react-hook-form', '@hookform/resolvers', 'zod'],
        },
        // Optimize chunk size
        chunkFileNames: 'assets/[name]-[hash].js',
        entryFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash].[ext]',
      },
    },
    // Increase chunk size warning limit for better chunking
    chunkSizeWarningLimit: 1000,
    // Target modern browsers for better optimization
    target: 'esnext',
    // Minify options - using esbuild (faster than terser)
    minify: 'esbuild',
  },
  // Optimize dependencies
  optimizeDeps: {
    // Only scan the app entry HTML; avoids crawling unrelated *.html files
    // if a legacy snapshot accidentally contains leaked package folders.
    entries: ['index.html'],
    include: [
      'react',
      'react/jsx-runtime',
      'react-dom',
      'react-dom/client',
      'react-router',
      '@convex-dev/auth/react',
      'framer-motion',
    ],
  },
  // Performance hints
  server: {
    // Bind to all interfaces so WebContainer's server-ready event fires.
    host: true,
    port: 5173,
    // Keep HMR on, but disable full-screen error overlay
    hmr: {
      overlay: false,
    },
  },
});
