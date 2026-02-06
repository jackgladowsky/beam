# beam.

Peer-to-peer file transfer in the browser. No signup, no upload limits, no data stored.

## How it works

Beam connects two browsers directly using WebRTC. Files are transferred peer-to-peer — the signaling server only coordinates the initial connection, never sees your data.

1. **Create a room** — get a shareable link with a short room code
2. **Share the link** — your peer opens it in their browser (or scans the QR code)
3. **Transfer files** — drag and drop, accept, done

## Architecture

```
┌──────────┐  WebSocket   ┌──────────────────┐  WebSocket   ┌──────────┐
│ Client A │ ←──────────→ │ Signaling Server │ ←──────────→ │ Client B │
└──────────┘              └──────────────────┘              └──────────┘
      ↑                                                          ↑
      └──────────────── WebRTC DataChannel ──────────────────────┘
                        (direct P2P transfer)
```

- **Client** — Vanilla JS + Vite. Handles UI, WebRTC peer connection, and file chunking.
- **Signaling Server** — Node.js + `ws`. Relays SDP offers/answers and ICE candidates. No file data passes through.
- **STUN/TURN** — Google STUN servers by default. Optional TURN server for restrictive networks.

## Quick start

```bash
# Start the signaling server
cd signaling-server
npm install
npm start

# In another terminal, start the client
cd client
npm install
npm run dev
```

Open [http://localhost:5173](http://localhost:5173) in your browser.

## Environment variables

| Variable | Description | Default |
|----------|-------------|---------|
| `VITE_WS_URL` | Signaling server WebSocket URL | `ws://localhost:8080` |
| `VITE_TURN_URL` | TURN server URL (optional) | — |
| `VITE_TURN_USERNAME` | TURN username | — |
| `VITE_TURN_CREDENTIAL` | TURN credential | — |

Copy `.env.example` to `.env` and fill in your values.

## Deploy to Fly.io

```bash
# Install flyctl: https://fly.io/docs/hands-on/install-flyctl/
fly launch     # creates the app
fly deploy     # deploys the signaling server
```

The client is a static site — deploy to any static host (Vercel, Netlify, Cloudflare Pages) and set `VITE_WS_URL` to your Fly.io signaling server URL.

## License

MIT
