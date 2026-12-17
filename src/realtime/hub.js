// Live events over WebSocket at /api/v1/ws?token=<access_token>.
// Server → app only: { type: 'message' | 'read' | 'notification', ... }. Sending always goes through the REST API,
// so nothing is lost when a socket drops; the socket only makes it appear instantly.
// The socket closes (code 4001) when the access token expires: reconnect with a fresh token.
// Connections live in this process's memory: fine for the single PM2 instance (use Redis pub/sub to scale out).
const { WebSocketServer } = require('ws');
const { verifyAccessToken } = require('../utils/tokens');
const SessionModel = require('../models/session.model');
const logger = require('../utils/logger');

const PATH = '/api/v1/ws';
const HEARTBEAT_MS = 30 * 1000;
const sockets = new Map(); // userId → Set<WebSocket>
let wss = null;
let heartbeat = null;

const add = (userId, ws) => {
  if (!sockets.has(userId)) sockets.set(userId, new Set());
  sockets.get(userId).add(ws);
};

const remove = (userId, ws) => {
  const set = sockets.get(userId);
  if (!set) return;
  set.delete(ws);
  if (!set.size) sockets.delete(userId);
};

const isOnline = (userId) => sockets.has(userId);

const send = (userId, event) => {
  const set = sockets.get(userId);
  if (!set) return;
  const json = JSON.stringify(event);
  for (const ws of set) if (ws.readyState === ws.OPEN) ws.send(json);
};

const reject = (socket, status, text) => {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
};

// Same checks as the authenticate middleware: valid token and a live session.
const authenticate = async (req) => {
  const token = new URL(req.url, 'http://localhost').searchParams.get('token');
  if (!token) return null;
  let decoded;
  try {
    decoded = verifyAccessToken(token);
  } catch {
    return null;
  }
  const session = await SessionModel.findActiveWithUser(decoded.sid, decoded.sub);
  if (!session || session.status === 'blocked') return null;
  return { id: session.id, exp: decoded.exp };
};

const attach = (server) => {
  wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 });

  server.on('upgrade', async (req, socket, head) => {
    if (new URL(req.url, 'http://localhost').pathname !== PATH) return reject(socket, 404, 'Not Found');
    let user;
    try {
      user = await authenticate(req);
    } catch (err) {
      logger.error('[ws] auth failed:', err.message);
      return reject(socket, 500, 'Internal Server Error');
    }
    if (!user) return reject(socket, 401, 'Unauthorized');

    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.isAlive = true;
      add(user.id, ws);
      const expiry = setTimeout(() => ws.close(4001, 'Token expired'), Math.max(user.exp * 1000 - Date.now(), 0));
      ws.on('pong', () => {
        ws.isAlive = true;
      });
      ws.on('message', (raw) => {
        let msg;
        try {
          msg = JSON.parse(raw);
        } catch {
          return;
        }
        if (msg && msg.type === 'ping') ws.send(JSON.stringify({ type: 'pong' }));
      });
      ws.on('close', () => {
        clearTimeout(expiry);
        remove(user.id, ws);
      });
      ws.send(JSON.stringify({ type: 'ready', user_id: user.id }));
    });
  });

  // Drops connections that stopped answering pings (phone lost network).
  heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, HEARTBEAT_MS);
  heartbeat.unref();
  return wss;
};

const close = () => {
  if (heartbeat) clearInterval(heartbeat);
  if (wss) for (const ws of wss.clients) ws.terminate();
  sockets.clear();
  wss = null;
};

module.exports = { attach, close, send, isOnline, PATH };
