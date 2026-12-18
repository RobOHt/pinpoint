/// <reference types="vitest/config" />
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type HtmlTagDescriptor, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { configDefaults } from "vitest/config";

// The site is served from https://roboht.github.io/pinpoint/, so every asset URL starts with /pinpoint/.
const BASE = "/pinpoint/";

// Optional data files present at build time. The built site asks only for these, so a visitor never sees a
// 404 in the console for a file that was not published. The dev server asks for every file.
const DATA_DIR = fileURLToPath(new URL("./public/data/", import.meta.url));
const OPTIONAL_DATA = ["judge.json", "skill.json"].filter((f) => existsSync(DATA_DIR + f));

// Preload the two latin font files so headings and body text render in their final fonts on first paint.
function preloadFonts(patterns: RegExp[]): Plugin {
  let base = BASE;
  return {
    name: "pinpoint:preload-fonts",
    apply: "build",
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: "post",
      handler(_html, ctx) {
        if (!ctx.bundle) return [];
        const tags: HtmlTagDescriptor[] = [];
        for (const file of Object.keys(ctx.bundle)) {
          if (patterns.some((p) => p.test(file))) {
            tags.push({
              tag: "link",
              attrs: { rel: "preload", href: base + file, as: "font", type: "font/woff2", crossorigin: "" },
              injectTo: "head",
            });
          }
        }
        return tags;
      },
    },
  };
}

// A content security policy for the built site: scripts, styles and fonts come from the site itself,
// and the only outside host the page may contact is the Anthropic API (the optional support judge).
function contentSecurityPolicy(): Plugin {
  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self' https://api.anthropic.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
  ].join("; ");
  return {
    name: "pinpoint:csp",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler() {
        return [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: policy }, injectTo: "head-prepend" }];
      },
    },
  };
}

export default defineConfig({
  base: BASE,
  define: {
    __OPTIONAL_DATA__: JSON.stringify(OPTIONAL_DATA),
  },
  plugins: [
    react(),
    preloadFonts([/inter-latin-wght-normal.*\.woff2$/, /source-serif-4-latin-wght-normal.*\.woff2$/]),
    contentSecurityPolicy(),
  ],
  build: {
    outDir: "dist",
    target: "es2022",
    assetsInlineLimit: 0,
    sourcemap: false,
  },
  test: {
    // Logic tests run in node; tests that render components opt in with a @vitest-environment jsdom comment.
    environment: "node",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    // The verifier's parity tests use node:test and run with `node --test` (see src/verify/verify.test.ts).
    exclude: [...configDefaults.exclude, "src/verify/**"],
    css: false,
    // jsdom starts slowly when many test files run at once; role queries on a full chart can take seconds.
    testTimeout: 30_000,
  },
});
