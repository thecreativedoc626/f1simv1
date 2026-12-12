import { defineConfig, Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { cpSync, renameSync, readFileSync, writeFileSync, rmSync } from 'node:fs';

// Source entry is game.html; the build is a single self-contained dist/index.html
// (+ dist/pwa for the Home Screen icon/manifest). `npm run release` also copies it to
// the repo root so GitHub Pages works even with "Deploy from a branch".
const finish = (): Plugin => ({
  name: 'finish',
  closeBundle() {
    renameSync('dist/game.html', 'dist/index.html');
    // PWA tags are injected after the build so Vite doesn't rewrite/hash their paths
    const tags = '<link rel="manifest" href="./pwa/manifest.webmanifest" />\n<link rel="apple-touch-icon" href="./pwa/icons/apple-touch-icon.png" />\n<link rel="icon" type="image/png" sizes="192x192" href="./pwa/icons/icon-192.png" />\n';
    const html = readFileSync('dist/index.html', 'utf8').replace('</title>', '</title>\n' + tags);
    writeFileSync('dist/index.html', html);
    rmSync('dist/assets', { recursive: true, force: true });
    cpSync('pwa', 'dist/pwa', { recursive: true });
  },
});

export default defineConfig({
  base: './',
  publicDir: false,
  plugins: [viteSingleFile(), finish()],
  build: { target: 'es2020', assetsInlineLimit: 100000000, chunkSizeWarningLimit: 4000, rollupOptions: { input: 'game.html' } },
  server: { host: true, open: '/game.html' },
});
