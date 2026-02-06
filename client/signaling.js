const RECONNECT_DELAYS = [1000, 2000, 4000, 8000, 10000];
const MAX_RECONNECT_ATTEMPTS = 5;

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
      'reconnecting': [],
      'reconnect-failed': [],
    };
    this._reconnectAttempts = 0;
    this._intentionalClose = false;
    this._roomCode = null;
    this._peerInfo = null;
    this._reconnectTimer = null;
  }

  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.serverUrl);
      this.ws.onopen = () => {
        this._reconnectAttempts = 0;
        resolve();
      };
      this.ws.onerror = (e) => reject(e);
      this.ws.onclose = () => {
        if (!this._intentionalClose) {
          this._scheduleReconnect();
        }
      };
      this.ws.onmessage = (event) => {
        let msg;
        try { msg = JSON.parse(event.data); } catch { return; }
        this._emit(msg.type, msg);
      };
    });
  }

  _scheduleReconnect() {
    if (this._reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      this._emit('reconnect-failed', {});
      return;
    }

    const delay = RECONNECT_DELAYS[Math.min(this._reconnectAttempts, RECONNECT_DELAYS.length - 1)];
    this._reconnectAttempts++;
    this._emit('reconnecting', { attempt: this._reconnectAttempts });

    this._reconnectTimer = setTimeout(async () => {
      try {
        await this.connect();
        // Re-join saved room on successful reconnect
        if (this._roomCode && this._peerInfo) {
          this.joinRoom(this._roomCode, this._peerInfo);
        }
      } catch {
        // connect() failed, onclose will fire and trigger another reconnect
      }
    }, delay);
  }

  joinRoom(roomCode, peerInfo) {
    this._roomCode = roomCode;
    this._peerInfo = peerInfo;
    this._send({ type: 'join', room: roomCode, peer: peerInfo });
  }

  sendSignal(toPeerId, data) {
    this._send({ type: 'signal', to: toPeerId, data });
  }

  leave() {
    this._roomCode = null;
    this._peerInfo = null;
    this._send({ type: 'leave' });
  }

  disconnect() {
    this._intentionalClose = true;
    clearTimeout(this._reconnectTimer);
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
