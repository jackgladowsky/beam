const http = require('http');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;
const rooms = new Map();

const httpServer = http.createServer((req, res) => {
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
        console.log(`[${room}] ${peer.name} joined (${members.size}/2)`);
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
      console.log(`[${currentRoom}] peer left (${members.size}/2)`);
      if (members.size === 0) rooms.delete(currentRoom);
    }
    currentRoom = null;
    currentPeerId = null;
  }
});

httpServer.listen(PORT, () => {
  console.log(`Beam signaling server running on port ${PORT}`);
});
