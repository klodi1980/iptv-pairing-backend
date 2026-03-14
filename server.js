const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const Database = require("better-sqlite3");

const app = express();
app.use(helmet());
app.use(cors());
app.use(express.json());
app.use(express.static(__dirname));

// === DB ===
const db = new Database("pairing.db");

// Table: devices
db.exec(`
CREATE TABLE IF NOT EXISTS devices (
  device_id TEXT PRIMARY KEY,
  pair_code TEXT,
  status TEXT DEFAULT 'pending',
  host TEXT,
  username TEXT,
  password TEXT,
  created_at INTEGER,
  updated_at INTEGER,
  expires_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_pair_code ON devices(pair_code);
`);

function now() { return Date.now(); }
function genCode() {
  // 6 shifra si string: 552123 (në UI mund ta shfaqësh "552 123")
  return String(Math.floor(100000 + Math.random() * 900000));
}

const CODE_TTL_MS = 60 * 60 * 1000; // 10 min

// Endpoint 1: App kërkon kod
app.post("/api/get-pair-code", (req, res) => {
  const { deviceId } = req.body || {};
  if (!deviceId) return res.status(400).json({ error: "deviceId required" });

  const code = genCode();
  const t = now();

  const stmt = db.prepare(`
    INSERT INTO devices (device_id, pair_code, status, created_at, updated_at, expires_at)
    VALUES (?, ?, 'pending', ?, ?, ?)
    ON CONFLICT(device_id) DO UPDATE SET
      pair_code=excluded.pair_code,
      status='pending',
      updated_at=excluded.updated_at,
      expires_at=excluded.expires_at
  `);

  stmt.run(deviceId, code, t, t, t + CODE_TTL_MS);

  res.json({
    pairCode: code,
    expiresInSec: Math.floor(CODE_TTL_MS / 1000),
  });
});

// Endpoint 2: Web aktivizon me code + creds
app.post("/api/activate", (req, res) => {
  const { pairCode, host, username, password } = req.body || {};
  if (!pairCode || !host || !username || !password) {
    return res.status(400).json({ error: "pairCode, host, username, password required" });
  }

  const row = db.prepare(`SELECT * FROM devices WHERE pair_code=?`).get(String(pairCode));
  if (!row) return res.status(404).json({ error: "Invalid code" });
  if (row.expires_at && now() > row.expires_at) return res.status(410).json({ error: "Code expired" });

  db.prepare(`
    UPDATE devices
    SET host=?, username=?, password=?, status='active', updated_at=?
    WHERE pair_code=?
  `).run(host, username, password, now(), String(pairCode));

  res.json({ success: true });
});

// Endpoint 3: App kontrollon nëse u aktivizua
app.get("/api/check-sync/:deviceId", (req, res) => {
  const deviceId = req.params.deviceId;
  const row = db.prepare(`SELECT * FROM devices WHERE device_id=?`).get(deviceId);
  if (!row) return res.status(404).json({ status: "not_found" });

  if (row.status !== "active" && row.expires_at && now() > row.expires_at) {
    return res.json({ status: "expired" });
  }
  if (row.status !== "active") return res.json({ status: "pending" });

  res.json({
    status: "active",
    host: row.host,
    username: row.username,
    password: row.password,
  });
});

const PORT = process.env.PORT || 8088;
app.listen(PORT, () => console.log(`Pairing API running on http://localhost:${PORT}`));
