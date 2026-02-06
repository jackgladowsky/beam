export class SignalingClient {
  constructor(serverUrl) {
    this.serverUrl = serverUrl;
    this.ws = null;
    this._handlers = {
      'room-info': [],
      'peer-joined': [],
      'peer-left': [],
      'signal': [],
      'error': [],
    };
  }

  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.serverUrl);
      this.ws.onopen = () => resolve();
      this.ws.onerror = (e) => reject(e);
      this.ws.onclose = () => this._emit('error', { message: 'Connection lost' });
      this.ws.onmessage = (event) => {
        let msg;
        try { msg = JSON.parse(event.data); } catch { return; }
        this._emit(msg.type, msg);
      };
    });
  }

  joinRoom(roomCode, peerInfo) {
    this._send({ type: 'join', room: roomCode, peer: peerInfo });
  }

  sendSignal(toPeerId, data) {
    this._send({ type: 'signal', to: toPeerId, data });
  }

  leave() {
    this._send({ type: 'leave' });
  }

  disconnect() {
    if (this.ws) this.ws.close();
  }

  on(event, callback) {
    if (!this._handlers[event]) this._handlers[event] = [];
    this._handlers[event].push(callback);
  }

  off(event, callback) {
    if (!this._handlers[event]) return;
    this._handlers[event] = this._handlers[event].filter((cb) => cb !== callback);
  }

  _emit(event, data) {
    (this._handlers[event] || []).forEach((cb) => cb(data));
  }

  _send(msg) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }
}
