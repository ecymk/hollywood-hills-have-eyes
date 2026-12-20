import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
const PUBLIC_DIR = path.join(__dirname, 'public');
const VIDEOS_DIR = path.join(PUBLIC_DIR, 'videos');

// Serve video assets and WebP scrub plates with explicit MIME types and byte-range support
app.use(
  '/videos',
  express.static(VIDEOS_DIR, {
    acceptRanges: true,
    etag: true,
    maxAge: '1h',
    setHeaders(res, filePath) {
      if (filePath.endsWith('.webm')) {
        res.setHeader('Content-Type', 'video/webm');
      } else if (filePath.endsWith('.mp4')) {
        res.setHeader('Content-Type', 'video/mp4');
      } else if (filePath.endsWith('.webp')) {
        res.setHeader('Content-Type', 'image/webp');
      } else if (filePath.endsWith('.jpg') || filePath.endsWith('.jpeg')) {
        res.setHeader('Content-Type', 'image/jpeg');
      } else if (filePath.endsWith('.json')) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
      }
      res.setHeader('Accept-Ranges', 'bytes');
    },
  })
);

app.use(
  express.static(PUBLIC_DIR, {
    etag: true,
    maxAge: 0,
    setHeaders(res, filePath) {
      if (filePath.endsWith('.html') || filePath.endsWith('.css') || filePath.endsWith('.js')) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    },
  })
);

app.get('/favicon.ico', (_req, res) => {
  res.status(204).end();
});

app.get('/api/media-status', (_req, res) => {
  const files = ['club-hero.webm', 'club-hero.mp4', 'club-poster.jpg', 'scrub-manifest.json'];
  const status = {};
  for (const name of files) {
    const fullPath = path.join(VIDEOS_DIR, name);
    try {
      const stat = fs.statSync(fullPath);
      status[name] = { exists: stat.isFile() && stat.size > 0, bytes: stat.size };
    } catch {
      status[name] = { exists: false, bytes: 0 };
    }
  }
  const ready =
    status['scrub-manifest.json'].exists ||
    status['club-hero.webm'].exists ||
    status['club-hero.mp4'].exists;
  res.json({ ready, files: status });
});

app.get('/healthz', (_req, res) => {
  res.status(200).json({ ok: true });
});

app.get('*', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`Hollywood Hills Have Eyes listening at http://localhost:${PORT}`);
});
