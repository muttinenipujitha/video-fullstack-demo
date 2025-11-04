require('dotenv').config();
const express = require('express');
const http = require('http');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { Server } = require('socket.io');
const ffmpeg = require('fluent-ffmpeg');
const mysql = require('mysql2/promise');
const mime = require('mime-types');


const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: true } });

// app.use(cors());

app.use(express.json());

// env
const PORT = process.env.PORT || 4000;
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, '..', 'uploads');

if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// db helper
let pool;
async function initDb() {
  pool = await mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    port: process.env.DB_PORT || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASS || '',
    database: process.env.DB_NAME || 'video_demo',
    waitForConnections: true,
    connectionLimit: 10,
  });
  // init tables
  await pool.query(`
    CREATE TABLE IF NOT EXISTS orgs (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB;
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      org_id BIGINT,
      email VARCHAR(255) UNIQUE,
      password_hash VARCHAR(255),
      role VARCHAR(50) DEFAULT 'viewer',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (org_id) REFERENCES orgs(id) ON DELETE SET NULL
    ) ENGINE=InnoDB;
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS videos (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      org_id BIGINT,
      user_id BIGINT,
      filename VARCHAR(1024),
      original_name VARCHAR(1024),
      mime VARCHAR(255),
      size BIGINT,
      status VARCHAR(50) DEFAULT 'uploaded',
      sensitivity_score DOUBLE DEFAULT 0,
      sensitivity_label VARCHAR(50) DEFAULT 'unknown',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (org_id) REFERENCES orgs(id) ON DELETE SET NULL
    ) ENGINE=InnoDB;
  `);
  // ensure demo org exists
  const [rows] = await pool.query('SELECT id FROM orgs LIMIT 1');
  if (rows.length === 0) {
    await pool.query('INSERT INTO orgs (name) VALUES (?)', ['Demo Org']);
  }
}
initDb().catch(err => { console.error('DB init failed', err); process.exit(1); });

// helpers
function signToken(payload) {
  return jwt.sign(payload, process.env.JWT_SECRET || 'secret', { expiresIn: '12h' });
}
async function authMiddleware(req, res, next) {
  const h = req.headers.authorization;
  if (!h) return res.status(401).json({ error: 'no token' });
  const token = h.split(' ')[1];
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    req.user = payload;
    next();
  } catch (err) { return res.status(401).json({ error: 'invalid token' }); }
}

// multer
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '.mp4';
    const name = `${Date.now()}-${Math.random().toString(36).slice(2,9)}${ext}`;
    cb(null, name);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 1024 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['video/mp4','video/webm','video/ogg','video/quicktime','video/x-matroska'];
    if (!allowed.includes(file.mimetype)) return cb(new Error('Invalid file type'), false);
    cb(null, true);
  }
});

// socket io
io.on('connection', socket => {
  console.log('socket connected', socket.id);
  socket.on('join', room => {
    socket.join(room);
  });
});

// routes
app.post('/api/auth/register', async (req, res) => {
  try {
    const { email, password, orgName, role } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'missing' });
    // find or create org
    const [orgs] = await pool.query('SELECT id FROM orgs WHERE name = ? LIMIT 1', [orgName || 'Demo Org']);
    let orgId;
    if (orgs.length) orgId = orgs[0].id;
    else {
      const [r] = await pool.query('INSERT INTO orgs (name) VALUES (?)', [orgName || 'Demo Org']);
      orgId = r.insertId;
    }
    const password_hash = bcrypt.hashSync(password, 10);
    const [resu] = await pool.query('INSERT INTO users (org_id, email, password_hash, role) VALUES (?,?,?,?)', [orgId, email, password_hash, role || 'editor']);
    const userId = resu.insertId;
    const token = signToken({ userId, orgId, role: role || 'editor', email });
    return res.json({ token });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'missing' });
    const [rows] = await pool.query('SELECT * FROM users WHERE email = ? LIMIT 1', [email]);
    if (!rows.length) return res.status(401).json({ error: 'invalid' });
    const user = rows[0];
    if (!bcrypt.compareSync(password, user.password_hash)) return res.status(401).json({ error: 'invalid' });
    const token = signToken({ userId: user.id, orgId: user.org_id, role: user.role, email: user.email });
    return res.json({ token });
  } catch (err) { console.error(err); return res.status(500).json({ error: err.message }); }
});

app.post('/api/videos/upload', authMiddleware, upload.single('video'), async (req, res) => {
  try {
    const f = req.file;
    if (!f) return res.status(400).json({ error: 'no file' });
    const [r] = await pool.query('INSERT INTO videos (org_id, user_id, filename, original_name, mime, size, status) VALUES (?,?,?,?,?,?,?)', [req.user.orgId, req.user.userId, f.filename, f.originalname, f.mimetype, f.size, 'processing']);
    const videoId = r.insertId;
    processVideo({ filePath: path.join(UPLOAD_DIR, f.filename), videoId });
    return res.json({ ok: true, videoId, filename: f.filename });
  } catch (err) { console.error(err); return res.status(500).json({ error: err.message }); }
});

app.get('/api/videos', authMiddleware, async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT id, original_name, filename, mime, size, status, sensitivity_label, sensitivity_score, created_at FROM videos WHERE org_id = ? ORDER BY created_at DESC', [req.user.orgId]);
    return res.json({ videos: rows });
  } catch (err) { console.error(err); return res.status(500).json({ error: err.message }); }
});

app.get('/api/videos/stream/:filename', authMiddleware, (req, res) => {
  const filename = req.params.filename;
  const filepath = path.join(UPLOAD_DIR, filename);
  if (!fs.existsSync(filepath)) return res.status(404).end();
  const stat = fs.statSync(filepath);
  const range = req.headers.range;
  if (!range) {
    res.writeHead(200, {
      'Content-Length': stat.size,
      'Content-Type': 'video/mp4',
    });
    fs.createReadStream(filepath).pipe(res);
  } else {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
    const chunkSize = (end - start) + 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': mime.lookup(filepath) || 'application/octet-stream',
    });
    fs.createReadStream(filepath, { start, end }).pipe(res);
  }
});

// simple processing: extract frames 
async function extractFrames(videoPath, outDir, fps = 1) {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
    ffmpeg(videoPath)
      .outputOptions([`-vf fps=${fps}`])
      .output(path.join(outDir, 'frame-%04d.jpg'))
      .on('end', () => resolve())
      .on('error', (err) => reject(err))
      .run();
  });
}

const { exec } = require('child_process');
async function computeSkinScoreForImage(imagePath) {
   
  const st = fs.statSync(imagePath);
  const bytes = st.size;
  
  return Math.min(1, bytes / 200000);
}

async function analyzeFramesAndScore(framesDir) {
  const files = fs.existsSync(framesDir) ? fs.readdirSync(framesDir).filter(f => f.endsWith('.jpg')) : [];
  const scores = [];
  for (const f of files) {
    try {
      const s = await computeSkinScoreForImage(path.join(framesDir, f));
      scores.push(s);
    } catch (e) {
      console.warn('frame analyze err', e.message);
    }
  }
  if (!scores.length) return { score: 0, label: 'unknown' };
  const avg = scores.reduce((a,b)=>a+b,0)/scores.length;
  const label = avg > 0.06 ? 'flagged' : 'safe';
  return { score: avg, label };
}

async function processVideo({ filePath, videoId }) {
  const framesDir = path.join(path.dirname(filePath), `${path.basename(filePath)}-frames`);
  io.to(`processing:${videoId}`).emit('progress', { step: 'extracting_frames', percent: 5, videoId });
  try {
    await extractFrames(filePath, framesDir, 1);
  } catch (e) {
    io.to(`processing:${videoId}`).emit('progress', { step: 'error', error: e.message, videoId });
    await pool.query('UPDATE videos SET status = ? WHERE id = ?', ['error', videoId]);
    return;
  }
  io.to(`processing:${videoId}`).emit('progress', { step: 'analyzing_frames', percent: 40, videoId });
  const result = await analyzeFramesAndScore(framesDir);
  await pool.query('UPDATE videos SET sensitivity_score = ?, sensitivity_label = ?, status = ? WHERE id = ?', [result.score, result.label, result.label === 'flagged' ? 'flagged' : 'ready', videoId]);
  io.to(`processing:${videoId}`).emit('progress', { step: 'done', percent: 100, label: result.label, filename: path.basename(filePath), videoId });
}


app.use('/', express.static(path.join(__dirname, '..', 'frontend')));
app.use('/uploads', express.static(UPLOAD_DIR));


server.listen(PORT, () => console.log('Server running on port', PORT));
