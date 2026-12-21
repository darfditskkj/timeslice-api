'use strict';

const express = require('express');
const cors = require('cors');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DOWNLOAD_DIR = path.join(DATA_DIR, 'downloads');
const MAX_FILE_SIZE = Number(process.env.MAX_FILE_SIZE_MB || 500) * 1024 * 1024;
const JOB_TTL_MS = Number(process.env.JOB_TTL_MINUTES || 30) * 60 * 1000;
const MAX_CONCURRENT = Math.max(1, Number(process.env.MAX_CONCURRENT_DOWNLOADS || 1));
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || 'https://darfditskkj.github.io')
  .split(',').map(s => s.trim()).filter(Boolean);

fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });

app.use(cors({
  origin(origin, callback) {
    if (!origin || ALLOWED_ORIGINS.includes('*') || ALLOWED_ORIGINS.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error('Origem não autorizada pelo CORS.'));
  },
  methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type'],
  exposedHeaders: ['Content-Disposition', 'Content-Length']
}));
app.use(express.json({ limit: '32kb' }));

const jobs = new Map();
const queue = [];
let running = 0;

function json(res, data, status = 200) {
  return res.status(status).json({ data });
}

function error(res, message, status = 400) {
  return res.status(status).json({ error: { message } });
}

function validateUrl(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { return null; }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  const allowed = [
    'youtube.com', 'youtu.be', 'youtube-nocookie.com',
    'instagram.com',
    'twitter.com', 'x.com'
  ];
  if (!allowed.some(d => host === d || host.endsWith('.' + d))) return null;
  return u.toString();
}

function platformFromUrl(raw) {
  const host = new URL(raw).hostname.toLowerCase();
  if (host === 'youtu.be' || host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
    return { id: 'youtube', label: 'YouTube' };
  }
  if (host === 'instagram.com' || host.endsWith('.instagram.com')) {
    return { id: 'instagram', label: 'Instagram' };
  }
  return { id: 'twitter', label: 'Twitter / X' };
}

function runYtDlp(args, onLine, onExit) {
  const bin = process.env.PYTHON_BIN || 'python3';
  const child = spawn(bin, ['-m', 'yt_dlp', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  let stdout = '';
  child.stdout.on('data', chunk => {
    const s = chunk.toString();
    stdout += s;
    if (stdout.length > 5_000_000) stdout = stdout.slice(-5_000_000);
    s.split(/\r?\n/).forEach(line => line && onLine && onLine(line));
  });
  child.stderr.on('data', chunk => {
    const s = chunk.toString();
    stderr += s;
    if (stderr.length > 20_000) stderr = stderr.slice(-20_000);
    s.split(/\r?\n/).forEach(line => line && onLine && onLine(line));
  });
  child.on('error', err => onExit(err, 1, stdout, stderr));
  child.on('close', (code, signal) => onExit(null, code ?? 1, stdout, stderr, signal));
  return child;
}

function cleanTitle(value) {
  return String(value || 'video')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/\s+/g, ' ').trim().slice(0, 100) || 'video';
}

function formatDuration(seconds) {
  const n = Number(seconds) || 0;
  return Math.max(0, Math.floor(n));
}

function probeVideo(url) {
  return new Promise((resolve, reject) => {
    runYtDlp(['--dump-single-json', '--no-warnings', '--no-playlist', '--skip-download', url],
      null,
      (err, code, stdout, stderr) => {
        if (err || code !== 0) return reject(new Error(stderr.trim().split('\n').slice(-2).join(' ') || 'Não foi possível analisar esse link.'));
        try { resolve(JSON.parse(stdout.trim().split(/\r?\n/).filter(Boolean).pop())); }
        catch { reject(new Error('O yt-dlp retornou dados inválidos.')); }
      });
  });
}

function availableQualities(info) {
  const heights = [...new Set((info.formats || [])
    .map(f => Number(f.height)).filter(h => Number.isFinite(h) && h > 0))]
    .sort((a, b) => b - a);
  const buckets = [];
  for (const h of heights) {
    const bucket = h >= 1800 ? '2160' : h >= 1250 ? '1440' : h >= 900 ? '1080' : h >= 600 ? '720' : h >= 420 ? '480' : '360';
    if (!buckets.includes(bucket)) buckets.push(bucket);
  }
  return buckets.length ? buckets : ['720', '480', '360'];
}

app.get('/', (_req, res) => json(res, {
  service: 'TimeSlice API',
  version: '1.0.0',
  status: 'online'
}));

app.get('/health', (_req, res) => json(res, { status: 'ok' }));

app.get('/api/download/capabilities', (_req, res) => json(res, {
  platforms: ['youtube', 'instagram', 'twitter'],
  limits: { maxFileSizeBytes: MAX_FILE_SIZE, maxConcurrentDownloads: MAX_CONCURRENT },
  cookiesConfigured: Boolean(process.env.YTDLP_COOKIES_BASE64)
}));

app.post('/api/download/probe', async (req, res) => {
  const url = validateUrl(req.body?.url);
  if (!url) return error(res, 'Link inválido ou plataforma não suportada. Use YouTube, Instagram ou X/Twitter.');
  try {
    const info = await probeVideo(url);
    const platform = platformFromUrl(url);
    return json(res, {
      source: 'timeslice-api',
      url,
      platform: platform.id,
      platformLabel: platform.label,
      title: info.title || 'Vídeo sem título',
      author: info.uploader || info.channel || '',
      durationSec: formatDuration(info.duration),
      thumbnailUrl: info.thumbnail || null,
      hasMultipleItems: false,
      isLive: Boolean(info.is_live),
      qualities: availableQualities(info)
    });
  } catch (e) {
    return error(res, e.message || 'Falha ao analisar o link.', 422);
  }
});

function buildYtDlpArgs(job) {
  const quality = job.quality === 'best' ? 'best' : String(Number(job.quality) || 720);
  const format = job.mode === 'audio'
    ? 'bestaudio/best'
    : `bestvideo[height<=${quality}]+bestaudio/best[height<=${quality}]/best`;
  const args = [
    '--no-warnings', '--no-playlist', '--newline',
    '--progress', '--progress-delta', '1',
    '--max-filesize', String(MAX_FILE_SIZE),
    '-f', format,
    '-o', path.join(DOWNLOAD_DIR, `${job.id}.%(ext)s`),
    '--print', 'after_move:filepath'
  ];

  if (job.mode === 'audio') {
    const audioFormat = ['mp3', 'm4a', 'wav', 'opus'].includes(job.audioFormat) ? job.audioFormat : 'mp3';
    args.push('-x', '--audio-format', audioFormat);
    if (audioFormat !== 'wav') args.push('--audio-quality', `${Math.min(320, Math.max(32, Number(job.audioBitrate) || 192))}K`);
  } else if (['mp4', 'webm', 'mkv'].includes(job.container)) {
    args.push('--merge-output-format', job.container);
  }
  if (process.env.YTDLP_COOKIES_BASE64) {
    const cookiePath = path.join(DATA_DIR, 'cookies.txt');
    if (!fs.existsSync(cookiePath)) {
      fs.writeFileSync(cookiePath, Buffer.from(process.env.YTDLP_COOKIES_BASE64, 'base64'));
    }
    args.push('--cookies', cookiePath);
  }
  args.push(job.url);
  return args;
}

function startNext() {
  while (running < MAX_CONCURRENT && queue.length) {
    const job = queue.shift();
    if (!job || job.status === 'cancelled') continue;
    running++;
    job.status = 'downloading';
    job.stage = 'Conectando ao servidor de mídia...';
    job.startedAt = Date.now();

    const args = buildYtDlpArgs(job);
    let outputPath = '';
    job.child = runYtDlp(args, line => {
      const destination = line.match(/^(.+\.(?:mp4|webm|mkv|mp3|m4a|wav|opus))$/i);
      if (destination && fs.existsSync(destination[1])) outputPath = destination[1];

      const pct = line.match(/(\d+(?:\.\d+)?)%/);
      if (pct) {
        job.progress = Math.min(99, Math.max(job.progress, Number(pct[1])));
        job.stage = 'Baixando mídia...';
      }
      const speed = line.match(/ at\s+([^\s]+)/);
      const eta = line.match(/ETA\s+([^\s]+)/);
      const size = line.match(/of\s+([^\s]+)/);
      if (speed) job.speed = speed[1];
      if (eta) job.eta = eta[1];
      if (size) job.totalSizeText = size[1];
      if (/Merging formats|Fixing|ExtractAudio|Destination:/i.test(line)) job.stage = 'Processando arquivo...';
    }, (err, code, stdout, stderr) => {
      running = Math.max(0, running - 1);
      job.child = null;
      if (job.status === 'cancelled') {
        cleanupJobFiles(job.id);
      } else if (err || code !== 0) {
        job.status = 'error';
        job.error = (stderr || err?.message || 'Falha no yt-dlp.').trim().split('\n').slice(-3).join(' ').slice(0, 500);
        cleanupJobFiles(job.id);
      } else {
        const printed = stdout.trim().split(/\r?\n/).filter(Boolean).pop();
        if (printed && fs.existsSync(printed)) outputPath = printed;
        if (!outputPath || !fs.existsSync(outputPath)) {
          const found = fs.readdirSync(DOWNLOAD_DIR).find(n => n.startsWith(job.id + '.'));
          if (found) outputPath = path.join(DOWNLOAD_DIR, found);
        }
        if (!outputPath || !fs.existsSync(outputPath)) {
          job.status = 'error';
          job.error = 'O download terminou, mas o arquivo final não foi encontrado.';
        } else {
          const stat = fs.statSync(outputPath);
          if (stat.size > MAX_FILE_SIZE) {
            job.status = 'error';
            job.error = 'O arquivo excede o limite configurado.';
            fs.rmSync(outputPath, { force: true });
          } else {
            job.status = 'completed';
            job.progress = 100;
            job.stage = 'Concluído';
            job.filePath = outputPath;
            job.downloadName = cleanTitle(job.title || path.basename(outputPath, path.extname(outputPath))) + path.extname(outputPath);
            job.outputSize = stat.size;
            job.completedAt = Date.now();
          }
        }
      }
      startNext();
    });
  }
}

function cleanupJobFiles(id) {
  for (const name of fs.readdirSync(DOWNLOAD_DIR)) {
    if (name.startsWith(id + '.')) fs.rmSync(path.join(DOWNLOAD_DIR, name), { force: true });
  }
}

app.post('/api/download/jobs', (req, res) => {
  const url = validateUrl(req.body?.url);
  if (!url) return error(res, 'Link inválido ou plataforma não suportada.');
  const mode = req.body?.mode === 'audio' ? 'audio' : 'video';
  const id = crypto.randomUUID();
  const job = {
    id, url, mode,
    quality: ['best', '2160', '1440', '1080', '720', '480', '360'].includes(String(req.body?.quality)) ? String(req.body.quality) : 'best',
    container: String(req.body?.container || 'mp4').toLowerCase(),
    audioFormat: String(req.body?.audioFormat || 'mp3').toLowerCase(),
    audioBitrate: Number(req.body?.audioBitrate) || 192,
    title: cleanTitle(req.body?.title || 'TimeSlice'),
    status: 'queued', progress: 0, stage: 'Na fila...', createdAt: Date.now()
  };
  jobs.set(id, job);
  queue.push(job);
  startNext();
  return json(res, { jobId: id }, 202);
});

app.get('/api/download/jobs/:id', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return error(res, 'Download não encontrado ou expirado.', 404);
  const queuePosition = job.status === 'queued' ? queue.indexOf(job) + 1 : 0;
  return json(res, {
    jobId: job.id,
    status: job.status,
    progress: job.progress || 0,
    stage: job.stage || '',
    queuePosition,
    speed: job.speed || '',
    eta: job.eta || '',
    totalSizeText: job.totalSizeText || '',
    outputSize: job.outputSize || 0,
    downloadName: job.downloadName || '',
    downloadUrl: job.status === 'completed' ? `/api/download/jobs/${job.id}/file` : null,
    error: job.error || ''
  });
});

app.get('/api/download/jobs/:id/file', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job || job.status !== 'completed' || !job.filePath || !fs.existsSync(job.filePath)) {
    return error(res, 'Arquivo não disponível ou expirado.', 404);
  }
  res.download(job.filePath, job.downloadName);
});

app.delete('/api/download/jobs/:id', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return json(res, { cancelled: true });
  job.status = 'cancelled';
  if (job.child) job.child.kill('SIGTERM');
  const index = queue.indexOf(job);
  if (index >= 0) queue.splice(index, 1);
  cleanupJobFiles(job.id);
  return json(res, { cancelled: true });
});

function prune() {
  const now = Date.now();
  for (const [id, job] of jobs) {
    const reference = job.completedAt || job.createdAt;
    if (now - reference > JOB_TTL_MS && !['queued', 'downloading'].includes(job.status)) {
      cleanupJobFiles(id);
      jobs.delete(id);
    }
  }
}
setInterval(prune, 60_000).unref();

app.use((err, _req, res, _next) => {
  console.error(err);
  if (res.headersSent) return;
  error(res, err.message || 'Erro interno do servidor.', 500);
});

app.listen(PORT, HOST, () => {
  console.log(`TimeSlice API ouvindo em http://${HOST}:${PORT}`);
});
