import { defineConfig } from 'vite';

// Direct Email server (npm run server). Without it only the Direct Email tab is unavailable.
const proxy = { '/api': `http://127.0.0.1:${process.env.DIRECT_PORT || 5190}` };

export default defineConfig({
  server: {
    port: 5174,             // 5173 stays free for the official Azisly MIS
    proxy,
    // Vite's defaults, plus the folders that hold private data: the dev server must never serve them.
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/server/data/**', '**/exports/**'] },
  },
  preview: { proxy },
});
