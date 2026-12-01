import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import path from "path";
import { defineConfig, loadEnv } from "vite";

const packageInfo = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as { version: string };

function resolveBuildId(env: Record<string, string>): string {
  const fromEnvironment =
    process.env.GITHUB_SHA ??
    env.VITE_APP_BUILD ??
    process.env.SOURCE_VERSION ??
    process.env.COMMIT_SHA;
  if (fromEnvironment) return fromEnvironment.slice(0, 7);

  try {
    return execFileSync("git", ["rev-parse", "--short=7", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "local";
  }
}

const PWA_DISABLED_APP_ENVS = new Set([
  "development",
  "desenvolvimento",
  "dev",
  "preview",
  "preview-deployment",
  "homolog",
  "homologacao",
  "staging",
  "municipal",
]);

export default defineConfig(({ mode }) => {
  // Vite does not automatically place .env values in process.env while loading
  // this file. loadEnv makes the preview policy work for both panel secrets and
  // checked-in local environment files, without exposing non-VITE secrets.
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const appEnv = String(process.env.VITE_APP_ENV ?? env.VITE_APP_ENV ?? "")
    .trim()
    .toLowerCase();
  const normalizedMode = mode.trim().toLowerCase();
  const disablePwa =
    normalizedMode !== "production" || PWA_DISABLED_APP_ENVS.has(appEnv);
  const appBuildId = resolveBuildId(env);

  return {
    define: {
      __APP_VERSION__: JSON.stringify(packageInfo.version),
      __APP_BUILD__: JSON.stringify(appBuildId),
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        // Preview, homologação e hospedagem municipal não registram service
        // worker. Isso evita cache persistente no preview e deixa a hospedagem
        // municipal sem PWA. A produção Freebuff mantém o comportamento PWA atual.
        // O ambiente "preview" também é reconhecido, inclusive vindo de .env.
        disable: disablePwa,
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
          // O index.html NÃO entra no precache e não há navigateFallback:
          // nenhuma navegação fica presa ao app shell de uma versão anterior.
          globPatterns: ["**/*.{js,css,ico,svg,png,woff2}"],
          navigateFallback: undefined,
          // Nenhum runtimeCaching: dados de estoque e usuários nunca passam
          // pelo cache do service worker; Convex usa conexão em tempo real.
          cleanupOutdatedCaches: true,
        },
      }),
    ],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
      dedupe: ["react", "react/jsx-runtime", "react-dom", "react-dom/client"],
    },
    build: {
      sourcemap: false,
      rollupOptions: {
        output: {
          manualChunks: {
            "react-vendor": ["react", "react-dom", "react-router"],
            "convex-vendor": ["convex"],
            "radix-ui": [
              "@radix-ui/react-accordion",
              "@radix-ui/react-alert-dialog",
              "@radix-ui/react-avatar",
              "@radix-ui/react-checkbox",
              "@radix-ui/react-collapsible",
              "@radix-ui/react-context-menu",
              "@radix-ui/react-dialog",
              "@radix-ui/react-dropdown-menu",
              "@radix-ui/react-hover-card",
              "@radix-ui/react-label",
              "@radix-ui/react-menubar",
              "@radix-ui/react-navigation-menu",
              "@radix-ui/react-popover",
              "@radix-ui/react-progress",
              "@radix-ui/react-radio-group",
              "@radix-ui/react-scroll-area",
              "@radix-ui/react-select",
              "@radix-ui/react-separator",
              "@radix-ui/react-slider",
              "@radix-ui/react-switch",
              "@radix-ui/react-tabs",
              "@radix-ui/react-toggle",
              "@radix-ui/react-toggle-group",
              "@radix-ui/react-tooltip",
            ],
            "framer-motion": ["framer-motion"],
            charts: ["recharts"],
            forms: ["react-hook-form", "@hookform/resolvers", "zod"],
          },
          chunkFileNames: "assets/[name]-[hash].js",
          entryFileNames: "assets/[name]-[hash].js",
          assetFileNames: "assets/[name]-[hash].[ext]",
        },
      },
      chunkSizeWarningLimit: 1000,
      target: "esnext",
      minify: "esbuild",
    },
    optimizeDeps: {
      entries: ["index.html"],
      include: [
        "react",
        "react/jsx-runtime",
        "react-dom",
        "react-dom/client",
        "react-router",
        "@convex-dev/auth/react",
        "framer-motion",
      ],
    },
    server: {
      host: true,
      port: 5173,
      hmr: {
        overlay: false,
      },
    },
  };
});
