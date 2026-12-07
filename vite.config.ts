import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig, loadEnv, Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import {
  DEFAULT_SITE_ORIGIN,
  ROUTE_DEFINITIONS,
  generateRedirectsFile,
  generateRobotsTxt,
  generateSitemapXml,
} from './src/utils/routesConfig';
import { ROUTE_METADATA, buildStructuredDataForRoute } from './src/components/Helmet';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildNoscriptForRoute(canonicalPath: string): string {
  if (canonicalPath === '/') {
    // Keep the comprehensive directory noscript on the home page
    return '';
  }
  const meta = ROUTE_METADATA[canonicalPath] || ROUTE_METADATA['/'];
  const heading = escapeHtml(meta.heading || meta.title.split(' | ')[0]);
  const intro = escapeHtml(meta.intro || meta.description);

  const stepsHtml =
    meta.steps && meta.steps.length > 0
      ? `<h2>How It Works</h2>\n        <ol>\n${meta.steps
          .map((s) => `          <li>${escapeHtml(s)}</li>`)
          .join('\n')}\n        </ol>`
      : '';

  const faqsHtml =
    meta.faqs && meta.faqs.length > 0
      ? `<h2>Frequently Asked Questions</h2>\n        <dl>\n${meta.faqs
          .map(
            (f) =>
              `          <dt><strong>${escapeHtml(f.q)}</strong></dt>\n          <dd>${escapeHtml(f.a)}</dd>`
          )
          .join('\n')}\n        </dl>`
      : '';

  return `<noscript>
      <main style="max-width: 960px; margin: 0 auto; padding: 2rem; font-family: monospace; line-height: 1.6;">
        <p><a href="/">← MONO-TRANSCODER (All 20 Local PDF &amp; Image Tools)</a></p>
        <h1>${heading}</h1>
        <p>${intro}</p>
        <p><strong>Privacy Guarantee:</strong> Your documents and photos never leave your device. All processing runs locally in your browser.</p>
        ${stepsHtml}
        ${faqsHtml}
        <hr />
        <p>
          <a href="/compress-image">Compress Image</a> |
          <a href="/compress-image-to-20kb">20KB</a> |
          <a href="/compress-image-to-50kb">50KB</a> |
          <a href="/compress-image-to-100kb">100KB</a> |
          <a href="/merge-pdf">Merge PDF</a> |
          <a href="/split-pdf">Split PDF</a> |
          <a href="/compress-pdf">Compress PDF</a> |
          <a href="/sign-document">Sign Document</a> |
          <a href="/privacy">Privacy Policy</a>
        </p>
      </main>
    </noscript>`;
}

function seoAndPrerenderPlugin(): Plugin {
  const siteUrl = (process.env.VITE_SITE_URL || DEFAULT_SITE_ORIGIN).replace(/\/+$/, '');

  const writePublicSeoFiles = () => {
    const publicDir = path.resolve(__dirname, 'public');
    if (!fs.existsSync(publicDir)) {
      fs.mkdirSync(publicDir, { recursive: true });
    }
    fs.writeFileSync(path.join(publicDir, 'sitemap.xml'), generateSitemapXml(siteUrl), 'utf-8');
    fs.writeFileSync(path.join(publicDir, 'robots.txt'), generateRobotsTxt(siteUrl), 'utf-8');
    fs.writeFileSync(path.join(publicDir, '_redirects'), generateRedirectsFile(), 'utf-8');
  };

  return {
    name: 'mono-transcoder-seo-prerender',
    buildStart() {
      writePublicSeoFiles();
    },
    configureServer() {
      writePublicSeoFiles();
    },
    closeBundle() {
      const distDir = path.resolve(__dirname, 'dist');
      const templatePath = path.join(distDir, 'index.html');
      if (!fs.existsSync(templatePath)) return;

      const baseHtml = fs.readFileSync(templatePath, 'utf-8');

      // Generate route-specific HTML for all indexable routes + /404
      const routesToGenerate = [
        ...ROUTE_DEFINITIONS.filter((r) => r.indexable).map((r) => ({
          canonicalPath: r.canonicalPath,
          isNotFound: false,
        })),
        { canonicalPath: '/404', isNotFound: true },
      ];

      for (const route of routesToGenerate) {
        const meta = ROUTE_METADATA[route.canonicalPath] || ROUTE_METADATA['/'];
        const fullUrl =
          route.canonicalPath === '/' ? `${siteUrl}/` : `${siteUrl}${route.canonicalPath}`;
        const safeTitle = escapeHtml(meta.title);
        const safeDesc = escapeHtml(meta.description);
        const safeKeywords = escapeHtml(meta.keywords);

        let routeHtml = baseHtml
          .replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`)
          .replace(
            /<meta\s+name="title"\s+content="[^"]*"\s*\/?>/i,
            `<meta name="title" content="${safeTitle}" />`
          )
          .replace(
            /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
            `<meta name="description" content="${safeDesc}" />`
          )
          .replace(
            /<meta\s+name="keywords"\s+content="[^"]*"\s*\/?>/i,
            `<meta name="keywords" content="${safeKeywords}" />`
          )
          .replace(
            /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i,
            `<link rel="canonical" href="${fullUrl}" />`
          )
          .replace(
            /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i,
            `<meta property="og:url" content="${fullUrl}" />`
          )
          .replace(
            /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
            `<meta property="og:title" content="${safeTitle}" />`
          )
          .replace(
            /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
            `<meta property="og:description" content="${safeDesc}" />`
          )
          .replace(
            /<meta\s+name="twitter:url"\s+content="[^"]*"\s*\/?>/i,
            `<meta name="twitter:url" content="${fullUrl}" />`
          )
          .replace(
            /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i,
            `<meta name="twitter:title" content="${safeTitle}" />`
          )
          .replace(
            /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i,
            `<meta name="twitter:description" content="${safeDesc}" />`
          );

        if (route.isNotFound) {
          routeHtml = routeHtml.replace(
            /<meta\s+name="robots"\s+content="[^"]*"\s*\/?>/i,
            `<meta name="robots" content="noindex, nofollow" />`
          );
        }

        // Replace #schema-structured-data with route-specific single JSON-LD block
        const structuredData = buildStructuredDataForRoute(route.canonicalPath, siteUrl);
        if (structuredData) {
          const jsonString = JSON.stringify(structuredData, null, 2);
          routeHtml = routeHtml.replace(
            /<script id="schema-structured-data" type="application\/ld\+json">[\s\S]*?<\/script>/i,
            `<script id="schema-structured-data" type="application/ld+json">\n${jsonString}\n    </script>`
          );
        } else {
          routeHtml = routeHtml.replace(
            /<script id="schema-structured-data" type="application\/ld\+json">[\s\S]*?<\/script>/i,
            ''
          );
        }

        // Replace <noscript> with route-specific semantic body copy
        const customNoscript = buildNoscriptForRoute(route.canonicalPath);
        if (customNoscript) {
          routeHtml = routeHtml.replace(/<noscript>[\s\S]*?<\/noscript>/i, customNoscript);
        }

        if (route.canonicalPath === '/') {
          fs.writeFileSync(templatePath, routeHtml, 'utf-8');
        } else if (route.isNotFound) {
          fs.writeFileSync(path.join(distDir, '404.html'), routeHtml, 'utf-8');
        } else {
          const cleanSegment = route.canonicalPath.replace(/^\/+/, '');
          const routeDir = path.join(distDir, cleanSegment);
          fs.mkdirSync(routeDir, { recursive: true });
          fs.writeFileSync(path.join(routeDir, 'index.html'), routeHtml, 'utf-8');
        }
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const isProd = mode === 'production';
  return {
    plugins: [
      react(),
      tailwindcss(),
      seoAndPrerenderPlugin(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'favicon.svg',
          'favicon-32x32.png',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
        ],
        manifest: {
          id: '/',
          name: 'MONO-TRANSCODER — Private Local File Studio',
          short_name: 'MONOTRANS',
          description:
            '100% private offline-ready PDF, Image, Audio, and Video utilities that run locally on your device.',
          theme_color: '#000000',
          background_color: '#000000',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          // Precache ONLY includeAssets icons + manifest (~70KB total) so installing is instant (<1s).
          // HTML navigations use NetworkFirst so fresh deploys never serve stale hashed JS chunk references,
          // while still falling back to cached pages when offline.
          globPatterns: [],
          skipWaiting: true,
          clientsClaim: true,
          cleanupOutdatedCaches: true,
          navigateFallback: null,
          runtimeCaching: [
            {
              // Hashed Vite JS/CSS/font bundles: instant CacheFirst after first load
              urlPattern: ({ sameOrigin, url }) => sameOrigin && url.pathname.startsWith('/assets/'),
              handler: 'CacheFirst',
              options: {
                cacheName: 'mono-assets-cache',
                expiration: {
                  maxEntries: 120,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            ...(isProd
              ? [
                  {
                    // Same-origin navigations in production builds
                    urlPattern: ({
                      sameOrigin,
                      request,
                    }: {
                      sameOrigin: boolean;
                      request: Request;
                    }) => sameOrigin && request.mode === 'navigate',
                    handler: 'NetworkFirst' as const,
                    options: {
                      cacheName: 'mono-pages-cache',
                      networkTimeoutSeconds: 3,
                      expiration: {
                        maxEntries: 40,
                        maxAgeSeconds: 60 * 60 * 24 * 7,
                      },
                    },
                  },
                ]
              : []),
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
        },
      }),
    ],
    define: {
      'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      port: 3000,
      host: '0.0.0.0',
      hmr: process.env.DISABLE_HMR !== 'true',
    },
    preview: {
      port: 3000,
      host: '0.0.0.0',
    },
  };
});
