// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { loadEnv } from "vite";
import { validateR2PublicUrl } from "./src/lib/r2-config.ts";

// wrangler.jsonc already defines R2_PUBLIC_URL=/media for this Worker binding.
 // Keep local/GitHub overrides when present, but don't make Cloudflare's build
 // environment duplicate the same runtime setting just to compile the bundle.
const r2PublicUrl = validateR2PublicUrl(
  process.env.R2_PUBLIC_URL ?? loadEnv("production", process.cwd(), "").R2_PUBLIC_URL ?? "/media",
);

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  vite: {
    define: { "import.meta.env.VITE_R2_PUBLIC_URL": JSON.stringify(r2PublicUrl) },
    // cloudflare:workers is provided by the Workers runtime, not npm.
    // Keep it external in both SSR resolution and Vite 8/Rolldown output.
    ssr: { external: ["cloudflare:workers"] },
    build: {
      rolldownOptions: {
        external: ["cloudflare:workers"],
      },
    },
  },
});
