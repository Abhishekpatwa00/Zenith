/**
 * PROJECT ZENITH - LAN Collaboration Server
 * Zero-internet. Zero-config. Full speed.
 *
 * Dependencies: npm install express ws sql.js multer uuid cors
 * Run: node server.js
 */

const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const os = require('os');

// ── mDNS / Bonjour ────────────────────────────────────────────────────────────
let bonjour;
try {
  const { Bonjour } = require('bonjour-service');
  bonjour = new Bonjour();
} catch (e) {
  console.log('[mDNS] bonjour-service not installed – skipping LAN discovery.');
}

// ── Config ────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
const UPLOAD_DIR = path.join(__dirname, 'uploads');
const DEAD_DROP_DIR = path.join(__dirname, 'dead_drop');
const CLIENT_DIR = path.join(__dirname);
const DB_PATH = path.join(__dirname, 'zenith.db');

[UPLOAD_DIR, DEAD_DROP_DIR].forEach(d => fs.mkdirSync(d, { recursive: true }));

// ── Database (sql.js) ─────────────────────────────────────────────────────────
const initSqlJs = require('sql.js');
let db;

async function initDB() {
  const SQL = await initSqlJs();
  if (fs.existsSync(DB_PATH)) {
    db = new SQL.Database(fs.readFileSync(DB_PATH));
  } else {
    db = new SQL.Database();
  }

  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL,
      avatar_color TEXT NOT NULL, created_at INTEGER DEFAULT (strftime('%s','now'))
    );
    CREATE TABLE IF NOT EXISTS channels (
      id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL,
      description TEXT, created_at INTEGER DEFAULT (strftime('%s','now'))
    );
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, user_id TEXT NOT NULL,
      content TEXT, file_id TEXT, type TEXT DEFAULT 'text',
      created_at INTEGER DEFAULT (strftime('%s','now'))
    );
    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY, original_name TEXT NOT NULL, stored_name TEXT NOT NULL,
      mime_type TEXT, size INTEGER, uploader_id TEXT,
      created_at INTEGER DEFAULT (strftime('%s','now'))
    );
    CREATE TABLE IF NOT EXISTS dead_drop_files (
      id TEXT PRIMARY KEY, stored_name TEXT NOT NULL, original_name TEXT NOT NULL,
      expires_at INTEGER NOT NULL, read_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, completed INTEGER DEFAULT 0,
      assignee_id TEXT, created_at INTEGER DEFAULT (strftime('%s','now'))
    );
    CREATE TABLE IF NOT EXISTS activity_log (
      id TEXT PRIMARY KEY, type TEXT NOT NULL, description TEXT NOT NULL,
      created_at INTEGER DEFAULT (strftime('%s','now'))
    );
    INSERT OR IGNORE INTO channels (id, name, description) VALUES
      ('chan-general','general','Everyone here'),
      ('chan-ops','ops','Operational coordination'),
      ('chan-random','random','Off-topic chaos');
  `);
  
  // Migrate existing tables
  try { db.run("ALTER TABLE tasks ADD COLUMN assignee_id TEXT;"); } catch (e) {}
  
  saveDB();
  console.log('[DB] Initialized.');
}

function saveDB() {
  fs.writeFileSync(DB_PATH, Buffer.from(db.export()));
}

// ── DB Wrappers ───────────────────────────────────────────────────────────────
function dbRun(sql, params = []) {
  db.run(sql, params);
  saveDB();
}

function dbGet(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  if (stmt.step()) {
    const row = stmt.getAsObject();
    stmt.free();
    return row;
  }
  stmt.free();
  return undefined;
}

function dbAll(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

// ── Express App ───────────────────────────────────────────────────────────────
const app = express();
const server = http.createServer(app);

app.use(cors());
app.use(express.json());
app.use(express.static(CLIENT_DIR));

// ── Multer Storage ────────────────────────────────────────────────────────────
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename:    (req, file, cb) => cb(null, `${uuidv4()}${path.extname(file.originalname)}`),
  }),
  limits: { fileSize: 500 * 1024 * 1024 },
});

const deadDropUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, DEAD_DROP_DIR),
    filename:    (req, file, cb) => cb(null, `${uuidv4()}${path.extname(file.originalname)}`),
  }),
});

// ── API: Auth ─────────────────────────────────────────────────────────────────
app.post('/api/join', (req, res) => {
  const { username } = req.body;
  if (!username || username.trim().length < 2)
    return res.status(400).json({ error: 'Username must be at least 2 characters.' });

  const colors = ['#FF6B6B','#4ECDC4','#45B7D1','#96CEB4','#FFEAA7',
                  '#DDA0DD','#98D8C8','#F7DC6F','#BB8FCE','#85C1E9'];
  const id    = uuidv4();
  const color = colors[Math.floor(Math.random() * colors.length)];

  try {
    dbRun('INSERT INTO users (id, username, avatar_color) VALUES (?, ?, ?)',
          [id, username.trim(), color]);
    dbRun('INSERT INTO activity_log (id, type, description) VALUES (?, ?, ?)',
          [uuidv4(), 'user', `${username.trim()} joined the network`]);
    broadcast({ type: 'activity_new' });
    return res.json({ user: dbGet('SELECT * FROM users WHERE id = ?', [id]) });
  } catch {
    const existing = dbGet('SELECT * FROM users WHERE username = ?', [username.trim()]);
    if (existing) return res.json({ user: existing });
    return res.status(500).json({ error: 'Could not create user.' });
  }
});

// ── API: Channels ─────────────────────────────────────────────────────────────
app.get('/api/channels', (req, res) => {
  res.json({ channels: dbAll('SELECT * FROM channels ORDER BY created_at ASC') });
});

app.post('/api/channels', (req, res) => {
  const { name, description } = req.body;
  if (!name) return res.status(400).json({ error: 'Name required.' });
  const id = uuidv4();
  const cleanName = name.toLowerCase().replace(/\s+/g, '-');
  dbRun('INSERT INTO channels (id, name, description) VALUES (?, ?, ?)',
        [id, cleanName, description || '']);
  const channel = dbGet('SELECT * FROM channels WHERE id = ?', [id]);
  dbRun('INSERT INTO activity_log (id, type, description) VALUES (?, ?, ?)',
        [uuidv4(), 'channel', `Channel #${cleanName} created`]);
  broadcast({ type: 'channel_created', channel });
  broadcast({ type: 'activity_new' });
  res.json({ channel });
});

app.delete('/api/channels/:id', (req, res) => {
  dbRun('DELETE FROM channels WHERE id = ?', [req.params.id]);
  broadcast({ type: 'channel_deleted', id: req.params.id });
  res.json({ success: true });
});

// ── API: Activity ─────────────────────────────────────────────────────────────
app.get('/api/activity', (req, res) => {
  res.json({ activity: dbAll('SELECT * FROM activity_log ORDER BY created_at DESC LIMIT 50') });
});

// ── API: Tasks ────────────────────────────────────────────────────────────────
app.get('/api/tasks', (req, res) => {
  res.json({ 
    tasks: dbAll(`
      SELECT t.*, u.username as assignee_name, u.avatar_color as assignee_color
      FROM tasks t 
      LEFT JOIN users u ON u.id = t.assignee_id 
      ORDER BY t.created_at ASC
    `)
  });
});

app.post('/api/tasks', (req, res) => {
  const { title, assignee_id } = req.body;
  if (!title) return res.status(400).json({ error: 'Title required.' });
  const id = uuidv4();
  dbRun('INSERT INTO tasks (id, title, completed, assignee_id) VALUES (?, ?, 0, ?)', [id, title, assignee_id || null]);
  const task = dbGet(`
    SELECT t.*, u.username as assignee_name, u.avatar_color as assignee_color
    FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id WHERE t.id = ?
  `, [id]);
  dbRun('INSERT INTO activity_log (id, type, description) VALUES (?, ?, ?)',
        [uuidv4(), 'task', `Task "${title}" created`]);
  broadcast({ type: 'task_created', task });
  broadcast({ type: 'activity_new' });
  res.json({ task });
});

app.put('/api/tasks/:id', (req, res) => {
  const { completed } = req.body;
  if (completed === undefined) return res.status(400).json({ error: 'Completed status required.' });
  dbRun('UPDATE tasks SET completed = ? WHERE id = ?', [completed ? 1 : 0, req.params.id]);
  const task = dbGet('SELECT * FROM tasks WHERE id = ?', [req.params.id]);
  if (!task) return res.status(404).json({ error: 'Task not found.' });
  broadcast({ type: 'task_updated', task });
  res.json({ task });
});

// ── API: Messages ─────────────────────────────────────────────────────────────
app.get('/api/channels/:channelId/messages', (req, res) => {
  const limit = parseInt(req.query.limit) || 100;
  const messages = dbAll(`
    SELECT m.id, m.channel_id, m.user_id, m.content, m.file_id, m.type, m.created_at,
           u.username, u.avatar_color,
           f.original_name AS file_name, f.size AS file_size, f.mime_type
    FROM messages m
    JOIN users u ON u.id = m.user_id
    LEFT JOIN files f ON f.id = m.file_id
    WHERE m.channel_id = ?
    ORDER BY m.created_at DESC LIMIT ?
  `, [req.params.channelId, limit]).reverse();
  res.json({ messages });
});

// ── API: Files ────────────────────────────────────────────────────────────────
app.get('/api/files/all', (req, res) => {
  res.json({
    files: dbAll(`
      SELECT f.*, u.username as uploader_name 
      FROM files f 
      LEFT JOIN users u ON u.id = f.uploader_id 
      ORDER BY f.created_at DESC LIMIT 100
    `)
  });
});

app.post('/api/upload', upload.single('file'), (req, res) => {
  const { originalname, filename, mimetype, size } = req.file;
  const id = uuidv4();
  const userId = req.body.userId || null;
  dbRun('INSERT INTO files (id, original_name, stored_name, mime_type, size, uploader_id) VALUES (?, ?, ?, ?, ?, ?)',
        [id, originalname, filename, mimetype, size, userId]);
  
  const file = dbGet('SELECT f.*, u.username as uploader_name FROM files f LEFT JOIN users u ON u.id = f.uploader_id WHERE f.id = ?', [id]);
  
  if (file.uploader_name) {
    dbRun('INSERT INTO activity_log (id, type, description) VALUES (?, ?, ?)',
          [uuidv4(), 'file', `${file.uploader_name} uploaded ${originalname}`]);
    broadcast({ type: 'activity_new' });
  }

  res.json({ file });
});

app.get('/api/files/:fileId', (req, res) => {
  const file = dbGet('SELECT * FROM files WHERE id = ?', [req.params.fileId]);
  if (!file) return res.status(404).json({ error: 'File not found.' });
  res.download(path.join(UPLOAD_DIR, file.stored_name), file.original_name);
});

// ── API: Dead Drop ────────────────────────────────────────────────────────────
app.post('/api/dead-drop/upload', deadDropUpload.single('file'), (req, res) => {
  const id        = uuidv4();
  const expiresAt = Date.now() + 5 * 60 * 1000;
  dbRun('INSERT INTO dead_drop_files (id, stored_name, original_name, expires_at) VALUES (?, ?, ?, ?)',
        [id, req.file.filename, req.file.originalname, expiresAt]);
  res.json({ id, expires_at: expiresAt });
});

app.get('/api/dead-drop/:id', (req, res) => {
  const record = dbGet('SELECT * FROM dead_drop_files WHERE id = ?', [req.params.id]);
  if (!record) return res.status(404).json({ error: 'Dead drop not found or already destroyed.' });
  if (Date.now() > record.expires_at) {
    fs.unlink(path.join(DEAD_DROP_DIR, record.stored_name), () => {});
    dbRun('DELETE FROM dead_drop_files WHERE id = ?', [record.id]);
    return res.status(410).json({ error: 'Dead drop has expired.' });
  }
  if (!record.read_at) {
    dbRun('UPDATE dead_drop_files SET read_at = ? WHERE id = ?', [Date.now(), record.id]);
    setTimeout(() => {
      fs.unlink(path.join(DEAD_DROP_DIR, record.stored_name), () => {});
      dbRun('DELETE FROM dead_drop_files WHERE id = ?', [record.id]);
      console.log(`[DeadDrop] 💥 Auto-destroyed: ${record.original_name}`);
    }, 60_000);
  }
  res.download(path.join(DEAD_DROP_DIR, record.stored_name), record.original_name);
});

// ── API: Network ──────────────────────────────────────────────────────────────
app.get('/api/network/peers', (req, res) => {
  const peers = [...wss.clients]
    .map(c => ({ id: c.peerId, username: c.username, connectedAt: c.connectedAt, latency: c.lastLatency || null }))
    .filter(p => p.id);
  res.json({ peers, serverTime: Date.now() });
});

app.get('/api/ping', (req, res) => res.json({ pong: Date.now() }));

// ── WebSocket ─────────────────────────────────────────────────────────────────
const wss = new WebSocket.Server({ server });

function broadcast(data, excludeClient = null) {
  const payload = JSON.stringify(data);
  wss.clients.forEach(client => {
    if (client !== excludeClient && client.readyState === WebSocket.OPEN)
      client.send(payload);
  });
}

wss.on('connection', (ws) => {
  ws.peerId      = uuidv4();
  ws.connectedAt = Date.now();
  ws.isAlive     = true;

  ws.on('pong', () => { ws.isAlive = true; ws.lastLatency = Date.now() - ws.pingTime; });

  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }

    switch (msg.type) {
      case 'identify': {
        const user = dbGet('SELECT * FROM users WHERE id = ?', [msg.userId]);
        if (!user) break;
        ws.userId = user.id; ws.username = user.username;
        broadcast({ type: 'user_joined', user }, ws);
        const online = [...wss.clients].filter(c => c.userId).map(c => ({ id: c.userId, username: c.username }));
        ws.send(JSON.stringify({ type: 'online_users', users: online }));
        break;
      }
      case 'message': {
        if (!ws.userId) break;
        const id = uuidv4();
        dbRun('INSERT INTO messages (id, channel_id, user_id, content, file_id, type) VALUES (?, ?, ?, ?, ?, ?)',
              [id, msg.channelId, ws.userId, msg.content || null, msg.fileId || null, msg.fileId ? 'file' : 'text']);
        const full = dbGet(`
          SELECT m.id, m.channel_id, m.user_id, m.content, m.file_id, m.type, m.created_at,
                 u.username, u.avatar_color,
                 f.original_name AS file_name, f.size AS file_size, f.mime_type
          FROM messages m
          JOIN users u ON u.id = m.user_id
          LEFT JOIN files f ON f.id = m.file_id
          WHERE m.id = ?`, [id]);
        broadcast({ type: 'message', message: full });
        break;
      }
      case 'typing':
        broadcast({ type: 'typing', userId: ws.userId, username: ws.username, channelId: msg.channelId }, ws);
        break;
      case 'webrtc_signal': {
        const target = [...wss.clients].find(c => c.userId === msg.targetUserId);
        if (target?.readyState === WebSocket.OPEN)
          target.send(JSON.stringify({ type: 'webrtc_signal', from: ws.userId, signal: msg.signal }));
        break;
      }
      case 'dm': {
        const target = [...wss.clients].find(c => c.userId === msg.targetUserId);
        const payload = { type: 'dm', from: ws.userId, fromUsername: ws.username, content: msg.content, timestamp: Date.now() };
        if (target?.readyState === WebSocket.OPEN) target.send(JSON.stringify(payload));
        ws.send(JSON.stringify(payload));
        break;
      }
    }
  });

  ws.on('close', () => {
    if (ws.userId) broadcast({ type: 'user_left', userId: ws.userId, username: ws.username });
  });
});

const heartbeat = setInterval(() => {
  wss.clients.forEach(ws => {
    if (!ws.isAlive) return ws.terminate();
    ws.isAlive = false; ws.pingTime = Date.now(); ws.ping();
  });
}, 5000);

wss.on('close', () => clearInterval(heartbeat));

// ── Boot ──────────────────────────────────────────────────────────────────────
initDB().then(() => {
  server.listen(PORT, '0.0.0.0', () => {
    const localIP = Object.values(os.networkInterfaces()).flat()
      .find(i => i.family === 'IPv4' && !i.internal)?.address || 'localhost';

    console.log('\n╔══════════════════════════════════════╗');
    console.log('║      PROJECT ZENITH  ⬡  ONLINE       ║');
    console.log('╚══════════════════════════════════════╝');
    console.log(`  Local:   http://localhost:${PORT}`);
    console.log(`  LAN:     http://${localIP}:${PORT}`);
    if (bonjour) {
      bonjour.publish({ name: 'Zenith LAN Hub', type: 'http', port: PORT });
      console.log('  mDNS:    zenith.local (broadcasting on LAN)');
    }
    console.log('');
  });
});
