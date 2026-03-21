# ⬡ PROJECT ZENITH
### *Communication that doesn't need the Cloud.*

A high-performance, LAN-based collaboration platform. Slack-like features — Channels, Direct Messaging, File Sharing, Voice — with **zero internet dependency**.

---

## ⚡ QUICKSTART (60 seconds)

```bash
cd zenith/server
npm install
node server.js
```

Open `http://localhost:3000` in your browser.  
Share `http://<your-LAN-ip>:3000` with teammates on the same Wi-Fi.

---

## 🏗 ARCHITECTURE

```
zenith/
├── server/
│   ├── server.js        ← Node.js backend (Express + WebSocket)
│   ├── zenith.db        ← SQLite database (auto-created on first run)
│   ├── uploads/         ← Regular file storage
│   └── dead_drop/       ← Encrypted self-destructing files
└── client/
    └── index.html       ← Single-file React-free frontend
```

---

## 🌟 FEATURES

### Zero-Config Discovery
- Uses **mDNS (Bonjour)** to broadcast `zenith.local` on the LAN
- Install `bonjour-service` package for auto-discovery
- Teammates can find the server without knowing its IP

### Real-Time Channels
- **WebSocket** connections for zero-latency messaging
- Create unlimited channels (`#general`, `#ops`, `#random` pre-seeded)
- Persistent message history via SQLite — survives server restarts
- Live typing indicators

### File Sharing (LAN Speed)
- Attach any file up to 500MB
- Served directly from the LAN router — no internet roundtrip
- PDF, image, video — all supported with proper icons

### 💀 Dead Drop Mode (Hackathon Feature)
- Upload a file, get a one-time link
- **Auto-destructs 60 seconds after first download**
- Upload link itself expires after 5 minutes if not accessed
- Perfect for sensitive documents

### 🎙 Local VoIP / Huddles (WebRTC)
- Voice calls **entirely over LAN** — no STUN, no TURN, no Twilio
- Click "NETWORK" → "START HUDDLE" 
- Works between any two browsers on the same Wi-Fi

### 📡 Network Health Dashboard
- Live latency (ping) measurement for all connected peers
- WebSocket heartbeat every 5 seconds
- Color-coded: 🟢 <5ms, 🟡 <20ms, 🔴 >20ms

---

## 🔧 DEPENDENCIES

```json
{
  "express":        "HTTP server + REST API",
  "ws":             "WebSocket for real-time messaging",
  "better-sqlite3": "Persistent local database",
  "multer":         "File upload handling",
  "uuid":           "Unique IDs for messages/files/users",
  "cors":           "Cross-origin headers",
  "bonjour-service":"mDNS LAN discovery (optional)"
}
```

---

## 🛠 API REFERENCE

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/join` | Register / login by username |
| GET | `/api/channels` | List all channels |
| POST | `/api/channels` | Create a channel |
| GET | `/api/channels/:id/messages` | Get message history |
| POST | `/api/upload` | Upload a file (multipart) |
| GET | `/api/files/:id` | Download a file |
| POST | `/api/dead-drop/upload` | Upload a Dead Drop file |
| GET | `/api/dead-drop/:id` | Download (triggers 60s destruction) |
| GET | `/api/network/peers` | Get connected peers + latency |
| GET | `/api/ping` | Latency measurement endpoint |

### WebSocket Messages

**Client → Server:**
```json
{ "type": "identify",     "userId": "..." }
{ "type": "message",      "channelId": "...", "content": "...", "fileId": "..." }
{ "type": "typing",       "channelId": "..." }
{ "type": "dm",           "targetUserId": "...", "content": "..." }
{ "type": "webrtc_signal","targetUserId": "...", "signal": { ... } }
```

**Server → Client:**
```json
{ "type": "message",      "message": { ... } }
{ "type": "user_joined",  "user": { ... } }
{ "type": "user_left",    "userId": "..." }
{ "type": "online_users", "users": [ ... ] }
{ "type": "typing",       "username": "...", "channelId": "..." }
{ "type": "channel_created", "channel": { ... } }
{ "type": "webrtc_signal","from": "...", "signal": { ... } }
{ "type": "dm",           "from": "...", "fromUsername": "...", "content": "..." }
```

---

## 🔒 SECURITY NOTES

- All traffic stays on your LAN — zero external calls
- Dead Drop files are stored locally and deleted server-side
- For production use, add TLS (via `https` module or nginx reverse proxy)
- Add authentication tokens for multi-team environments

---

## 🚀 SCALING FOR HACKATHON DEMO

To show all three "kicker" features to judges:

1. **Dead Drop:** Upload any file → copy link → open in incognito → wait 60 seconds → link dies
2. **VoIP:** Open on two machines → both click NETWORK → START HUDDLE → speak
3. **Network Dashboard:** Click NETWORK → see real latency between all connected peers

---

## 📦 PRODUCTION DEPLOYMENT (Raspberry Pi / Mini PC)

```bash
# Install as a system service
npm install -g pm2
pm2 start server.js --name zenith
pm2 startup    # auto-start on boot
pm2 save
```

Your whole team connects to the Pi's IP. The Pi can run offline indefinitely.

---

*Built for high-security environments, remote research stations, and emergency response scenarios where the internet is down or untrusted.*
