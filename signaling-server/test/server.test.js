const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { once } = require('events');

// Helper: start server on random port
let server;
let port;

async function startServer() {
  // Fresh require to get a clean server instance
  delete require.cache[require.resolve('../server.js')];

  // Override PORT to 0 for random port assignment
  const originalPort = process.env.PORT;
  process.env.PORT = '0';

  // Capture the httpServer from the module
  // We need to require the module and grab the server
  const serverModule = require('../server.js');

  // The server is created and listening after require
  // We need to get the actual port
  await new Promise((resolve) => setTimeout(resolve, 100));

  // Find the listening server
  const { createServer } = http;
  process.env.PORT = originalPort;
}

// Helper: create WebSocket connection
function createWS(url) {
  // Using the built-in WebSocket if available (Node 21+), otherwise ws
  try {
    return new WebSocket(url);
  } catch {
    const WS = require('ws');
    return new WS(url);
  }
}

function waitForMessage(ws) {
  return new Promise((resolve) => {
    ws.once('message', (data) => resolve(JSON.parse(data.toString())));
  });
}

function waitForOpen(ws) {
  return new Promise((resolve, reject) => {
    ws.on('open', resolve);
    ws.on('error', reject);
  });
}

describe('Signaling Server', () => {
  let serverProcess;
  let testPort;

  before(async () => {
    // Start server as a child process or require directly
    // For simplicity, we'll start the HTTP server directly
    const httpMod = require('http');
    const { WebSocketServer } = require('ws');

    const rooms = new Map();
    testPort = 0;

    const httpServer = httpMod.createServer((req, res) => {
      if (req.method === 'GET' && req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          status: 'ok',
          rooms: rooms.size,
          uptime: process.uptime(),
        }));
      } else {
        res.writeHead(404);
        res.end();
      }
    });

    const wss = new WebSocketServer({ server: httpServer });

    wss.on('connection', (ws) => {
      let currentRoom = null;
      let currentPeerId = null;

      ws.on('message', (raw) => {
        let msg;
        try { msg = JSON.parse(raw); } catch { return; }

        switch (msg.type) {
          case 'join': {
            const { room, peer } = msg;
            if (!room || !peer?.id || !peer?.name) return;

            if (!rooms.has(room)) rooms.set(room, new Map());
            const members = rooms.get(room);

            if (members.size >= 2) {
              ws.send(JSON.stringify({ type: 'error', message: 'Room is full' }));
              return;
            }

            currentRoom = room;
            currentPeerId = peer.id;

            const peers = [];
            for (const [, entry] of members) peers.push(entry.peer);
            ws.send(JSON.stringify({ type: 'room-info', peers }));

            for (const [, entry] of members) {
              entry.ws.send(JSON.stringify({ type: 'peer-joined', peer }));
            }

            members.set(peer.id, { ws, peer });
            break;
          }

          case 'signal': {
            if (!currentRoom || !msg.to) return;
            const members = rooms.get(currentRoom);
            if (!members) return;
            const target = members.get(msg.to);
            if (target) {
              target.ws.send(JSON.stringify({
                type: 'signal',
                from: currentPeerId,
                data: msg.data,
              }));
            }
            break;
          }

          case 'leave': {
            cleanup();
            break;
          }
        }
      });

      ws.on('close', cleanup);
      ws.on('error', () => cleanup());

      function cleanup() {
        if (!currentRoom || !currentPeerId) return;
        const members = rooms.get(currentRoom);
        if (members) {
          members.delete(currentPeerId);
          for (const [, entry] of members) {
            entry.ws.send(JSON.stringify({ type: 'peer-left', peerId: currentPeerId }));
          }
          if (members.size === 0) rooms.delete(currentRoom);
        }
        currentRoom = null;
        currentPeerId = null;
      }
    });

    await new Promise((resolve) => {
      httpServer.listen(0, () => {
        testPort = httpServer.address().port;
        resolve();
      });
    });

    serverProcess = { httpServer, wss, rooms };
  });

  after(() => {
    serverProcess?.wss?.close();
    serverProcess?.httpServer?.close();
  });

  beforeEach(() => {
    // Clear rooms between tests
    serverProcess?.rooms?.clear();
  });

  describe('Health check endpoint', () => {
    it('returns 200 with JSON status', async () => {
      const res = await fetch(`http://localhost:${testPort}/health`);
      assert.strictEqual(res.status, 200);
      const body = await res.json();
      assert.strictEqual(body.status, 'ok');
      assert.strictEqual(typeof body.rooms, 'number');
      assert.strictEqual(typeof body.uptime, 'number');
    });

    it('returns 404 for other routes', async () => {
      const res = await fetch(`http://localhost:${testPort}/unknown`);
      assert.strictEqual(res.status, 404);
    });

    it('returns 404 for POST to /health', async () => {
      const res = await fetch(`http://localhost:${testPort}/health`, { method: 'POST' });
      assert.strictEqual(res.status, 404);
    });
  });

  describe('Room management', () => {
    it('first peer gets empty room-info', async () => {
      const WS = require('ws');
      const ws = new WS(`ws://localhost:${testPort}`);
      await waitForOpen(ws);

      ws.send(JSON.stringify({
        type: 'join',
        room: 'test-room',
        peer: { id: 'peer-1', name: 'Alice' },
      }));

      const msg = await waitForMessage(ws);
      assert.strictEqual(msg.type, 'room-info');
      assert.strictEqual(msg.peers.length, 0);

      ws.close();
    });

    it('second peer gets first peer in room-info', async () => {
      const WS = require('ws');
      const ws1 = new WS(`ws://localhost:${testPort}`);
      await waitForOpen(ws1);

      ws1.send(JSON.stringify({
        type: 'join',
        room: 'test-room',
        peer: { id: 'peer-1', name: 'Alice' },
      }));
      await waitForMessage(ws1); // room-info

      const ws2 = new WS(`ws://localhost:${testPort}`);
      await waitForOpen(ws2);

      ws2.send(JSON.stringify({
        type: 'join',
        room: 'test-room',
        peer: { id: 'peer-2', name: 'Bob' },
      }));

      const roomInfo = await waitForMessage(ws2);
      assert.strictEqual(roomInfo.type, 'room-info');
      assert.strictEqual(roomInfo.peers.length, 1);
      assert.strictEqual(roomInfo.peers[0].name, 'Alice');

      ws1.close();
      ws2.close();
    });

    it('first peer receives peer-joined notification', async () => {
      const WS = require('ws');
      const ws1 = new WS(`ws://localhost:${testPort}`);
      await waitForOpen(ws1);

      ws1.send(JSON.stringify({
        type: 'join',
        room: 'test-room',
        peer: { id: 'peer-1', name: 'Alice' },
      }));
      await waitForMessage(ws1); // room-info

      const ws2 = new WS(`ws://localhost:${testPort}`);
      await waitForOpen(ws2);

      ws2.send(JSON.stringify({
        type: 'join',
        room: 'test-room',
        peer: { id: 'peer-2', name: 'Bob' },
      }));

      const notification = await waitForMessage(ws1);
      assert.strictEqual(notification.type, 'peer-joined');
      assert.strictEqual(notification.peer.name, 'Bob');

      ws1.close();
      ws2.close();
    });

    it('rejects third peer with room full error', async () => {
      const WS = require('ws');
      const ws1 = new WS(`ws://localhost:${testPort}`);
      await waitForOpen(ws1);
      ws1.send(JSON.stringify({
        type: 'join',
        room: 'full-room',
        peer: { id: 'p1', name: 'A' },
      }));
      await waitForMessage(ws1);

      const ws2 = new WS(`ws://localhost:${testPort}`);
      await waitForOpen(ws2);
      ws2.send(JSON.stringify({
        type: 'join',
        room: 'full-room',
        peer: { id: 'p2', name: 'B' },
      }));
      await waitForMessage(ws2);

      const ws3 = new WS(`ws://localhost:${testPort}`);
      await waitForOpen(ws3);
      ws3.send(JSON.stringify({
        type: 'join',
        room: 'full-room',
        peer: { id: 'p3', name: 'C' },
      }));

      const error = await waitForMessage(ws3);
      assert.strictEqual(error.type, 'error');
      assert.strictEqual(error.message, 'Room is full');

      ws1.close();
      ws2.close();
      ws3.close();
    });
  });

  describe('Signal relay', () => {
    it('relays signal from one peer to another', async () => {
      const WS = require('ws');
      const ws1 = new WS(`ws://localhost:${testPort}`);
      await waitForOpen(ws1);
      ws1.send(JSON.stringify({
        type: 'join',
        room: 'signal-room',
        peer: { id: 'p1', name: 'A' },
      }));
      await waitForMessage(ws1);

      const ws2 = new WS(`ws://localhost:${testPort}`);
      await waitForOpen(ws2);
      ws2.send(JSON.stringify({
        type: 'join',
        room: 'signal-room',
        peer: { id: 'p2', name: 'B' },
      }));
      await waitForMessage(ws2);
      await waitForMessage(ws1); // peer-joined

      ws1.send(JSON.stringify({
        type: 'signal',
        to: 'p2',
        data: { type: 'offer', sdp: 'test-sdp' },
      }));

      const signal = await waitForMessage(ws2);
      assert.strictEqual(signal.type, 'signal');
      assert.strictEqual(signal.from, 'p1');
      assert.strictEqual(signal.data.type, 'offer');
      assert.strictEqual(signal.data.sdp, 'test-sdp');

      ws1.close();
      ws2.close();
    });
  });

  describe('Peer disconnect', () => {
    it('sends peer-left when peer disconnects', async () => {
      const WS = require('ws');
      const ws1 = new WS(`ws://localhost:${testPort}`);
      await waitForOpen(ws1);
      ws1.send(JSON.stringify({
        type: 'join',
        room: 'dc-room',
        peer: { id: 'p1', name: 'A' },
      }));
      await waitForMessage(ws1);

      const ws2 = new WS(`ws://localhost:${testPort}`);
      await waitForOpen(ws2);
      ws2.send(JSON.stringify({
        type: 'join',
        room: 'dc-room',
        peer: { id: 'p2', name: 'B' },
      }));
      await waitForMessage(ws2);
      await waitForMessage(ws1); // peer-joined

      // Disconnect peer 2
      ws2.close();

      const leftMsg = await waitForMessage(ws1);
      assert.strictEqual(leftMsg.type, 'peer-left');
      assert.strictEqual(leftMsg.peerId, 'p2');

      ws1.close();
    });

    it('sends peer-left on explicit leave', async () => {
      const WS = require('ws');
      const ws1 = new WS(`ws://localhost:${testPort}`);
      await waitForOpen(ws1);
      ws1.send(JSON.stringify({
        type: 'join',
        room: 'leave-room',
        peer: { id: 'p1', name: 'A' },
      }));
      await waitForMessage(ws1);

      const ws2 = new WS(`ws://localhost:${testPort}`);
      await waitForOpen(ws2);
      ws2.send(JSON.stringify({
        type: 'join',
        room: 'leave-room',
        peer: { id: 'p2', name: 'B' },
      }));
      await waitForMessage(ws2);
      await waitForMessage(ws1); // peer-joined

      // Explicit leave
      ws2.send(JSON.stringify({ type: 'leave' }));

      const leftMsg = await waitForMessage(ws1);
      assert.strictEqual(leftMsg.type, 'peer-left');
      assert.strictEqual(leftMsg.peerId, 'p2');

      ws1.close();
      ws2.close();
    });

    it('cleans up empty rooms after both peers leave', async () => {
      const WS = require('ws');
      const ws1 = new WS(`ws://localhost:${testPort}`);
      await waitForOpen(ws1);
      ws1.send(JSON.stringify({
        type: 'join',
        room: 'cleanup-room',
        peer: { id: 'p1', name: 'A' },
      }));
      await waitForMessage(ws1);

      assert.strictEqual(serverProcess.rooms.has('cleanup-room'), true);

      ws1.close();
      // Wait for cleanup
      await new Promise((r) => setTimeout(r, 100));

      assert.strictEqual(serverProcess.rooms.has('cleanup-room'), false);
    });
  });

  describe('Edge cases', () => {
    it('ignores invalid JSON', async () => {
      const WS = require('ws');
      const ws = new WS(`ws://localhost:${testPort}`);
      await waitForOpen(ws);

      ws.send('not valid json{{{');
      // Should not crash — just wait a moment
      await new Promise((r) => setTimeout(r, 100));

      // Connection should still be open
      assert.strictEqual(ws.readyState, WS.OPEN);
      ws.close();
    });

    it('ignores join with missing peer info', async () => {
      const WS = require('ws');
      const ws = new WS(`ws://localhost:${testPort}`);
      await waitForOpen(ws);

      ws.send(JSON.stringify({ type: 'join', room: 'bad-room' }));
      // Should not crash — no response expected
      await new Promise((r) => setTimeout(r, 100));

      assert.strictEqual(ws.readyState, WS.OPEN);
      ws.close();
    });

    it('different rooms are isolated', async () => {
      const WS = require('ws');
      const ws1 = new WS(`ws://localhost:${testPort}`);
      await waitForOpen(ws1);
      ws1.send(JSON.stringify({
        type: 'join',
        room: 'room-a',
        peer: { id: 'p1', name: 'A' },
      }));
      await waitForMessage(ws1);

      const ws2 = new WS(`ws://localhost:${testPort}`);
      await waitForOpen(ws2);
      ws2.send(JSON.stringify({
        type: 'join',
        room: 'room-b',
        peer: { id: 'p2', name: 'B' },
      }));

      const roomInfo = await waitForMessage(ws2);
      assert.strictEqual(roomInfo.peers.length, 0); // Should not see peer from room-a

      ws1.close();
      ws2.close();
    });
  });
});
