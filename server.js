import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const ENTRY_FILE = path.join(__dirname, 'ian_damgo_creative_developer_portfolio.html');
const MODELS_DIR = path.resolve(__dirname, 'models');
const MAX_MODEL_BYTES = 80 * 1024 * 1024; // 80 MB

await fs.mkdir(MODELS_DIR, { recursive: true });

function sanitizeModelName(rawName) {
  const base = path.basename(String(rawName || '').trim());
  const match = base.match(/^(.+?)(\.(glb|gltf))$/i);
  if (!match) return null;
  const stem = match[1]
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 96);
  if (!stem) return null;
  return `${stem}${match[2].toLowerCase()}`;
}

function resolveModelPath(safeName) {
  const resolved = path.resolve(MODELS_DIR, safeName);
  if (!resolved.startsWith(MODELS_DIR + path.sep)) return null;
  return resolved;
}

function formatBytes(bytes) {
  if (!bytes || Number.isNaN(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

// Serve local Three.js module & addons for the 3D GLB Reader
app.use('/vendor/three', express.static(path.join(__dirname, 'node_modules/three')));

// Serve saved permanent .glb / .gltf models safely
app.use(
  '/models',
  express.static(MODELS_DIR, {
    setHeaders(res, filePath) {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (filePath.toLowerCase().endsWith('.glb')) {
        res.setHeader('Content-Type', 'model/gltf-binary');
      } else if (filePath.toLowerCase().endsWith('.gltf')) {
        res.setHeader('Content-Type', 'model/gltf+json');
      }
    }
  })
);

// List permanently saved models in /models/
app.get('/api/models', async (_req, res) => {
  try {
    const entries = await fs.readdir(MODELS_DIR, { withFileTypes: true });
    const models = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!/\.(glb|gltf)$/i.test(entry.name)) continue;
      const safe = sanitizeModelName(entry.name);
      if (!safe || safe !== entry.name) continue;
      const fullPath = resolveModelPath(safe);
      if (!fullPath) continue;
      const stat = await fs.stat(fullPath);
      models.push({
        id: `server:${safe}`,
        name: safe,
        url: `/models/${encodeURIComponent(safe)}`,
        bytes: stat.size,
        size: formatBytes(stat.size),
        savedAt: stat.mtimeMs
      });
    }
    models.sort((a, b) => b.savedAt - a.savedAt);
    res.json({ models });
  } catch (err) {
    console.error('Failed to list models:', err);
    res.status(500).json({ error: 'Unable to list saved models' });
  }
});

// Upload & permanently persist a .glb / .gltf file into /models/
app.post(
  '/api/models',
  express.raw({ type: '*/*', limit: MAX_MODEL_BYTES }),
  async (req, res) => {
    try {
      const safeName = sanitizeModelName(req.query.name);
      if (!safeName) {
        return res.status(400).json({ error: 'Only valid .glb or .gltf filenames are allowed' });
      }
      const body = req.body;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        return res.status(400).json({ error: 'Empty file upload' });
      }
      if (body.length > MAX_MODEL_BYTES) {
        return res.status(413).json({ error: 'File exceeds 50 MB limit' });
      }

      const lower = safeName.toLowerCase();
      if (lower.endsWith('.glb')) {
        if (body.length < 12 || body.toString('ascii', 0, 4) !== 'glTF') {
          return res.status(400).json({ error: 'Invalid binary GLB header' });
        }
      } else {
        try {
          const parsed = JSON.parse(body.toString('utf8'));
          if (!parsed || typeof parsed !== 'object' || typeof parsed.asset !== 'object') {
            return res.status(400).json({ error: 'Invalid GLTF JSON structure' });
          }
        } catch {
          return res.status(400).json({ error: 'Invalid GLTF JSON' });
        }
      }

      const fullPath = resolveModelPath(safeName);
      if (!fullPath) {
        return res.status(400).json({ error: 'Invalid file path' });
      }

      await fs.writeFile(fullPath, body);
      res.status(201).json({
        model: {
          id: `server:${safeName}`,
          name: safeName,
          url: `/models/${encodeURIComponent(safeName)}`,
          bytes: body.length,
          size: formatBytes(body.length),
          savedAt: Date.now()
        }
      });
    } catch (err) {
      console.error('Failed to save model:', err);
      res.status(500).json({ error: 'Unable to save model' });
    }
  }
);

// Delete a permanently saved model from /models/
app.delete('/api/models/:name', async (req, res) => {
  try {
    const safeName = sanitizeModelName(req.params.name);
    if (!safeName) {
      return res.status(400).json({ error: 'Invalid filename' });
    }
    const fullPath = resolveModelPath(safeName);
    if (!fullPath) {
      return res.status(400).json({ error: 'Invalid file path' });
    }
    await fs.unlink(fullPath).catch((err) => {
      if (err.code !== 'ENOENT') throw err;
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('Failed to delete model:', err);
    res.status(500).json({ error: 'Unable to delete model' });
  }
});

// Return real 404 for missing vendor/model/api assets instead of HTML fallback
app.use(['/vendor', '/models', '/api'], (_req, res) => {
  res.status(404).json({ error: 'Asset not found' });
});

app.get(['/', '/index.html', '/ian_damgo_creative_developer_portfolio.html'], (_req, res) => {
  res.sendFile(ENTRY_FILE);
});

app.use((_req, res) => {
  res.sendFile(ENTRY_FILE);
});

app.listen(PORT, HOST, () => {
  console.log(`Server listening at http://${HOST}:${PORT}`);
});
