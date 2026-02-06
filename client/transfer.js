const CHUNK_SIZE = 64 * 1024; // 64 KB
const MAX_BUFFER = 1 * 1024 * 1024; // 1 MB
const CONNECT_TIMEOUT = 15000; // 15 seconds

const RTC_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

if (import.meta.env.VITE_TURN_URL) {
  RTC_CONFIG.iceServers.push({
    urls: import.meta.env.VITE_TURN_URL,
    username: import.meta.env.VITE_TURN_USERNAME || '',
    credential: import.meta.env.VITE_TURN_CREDENTIAL || '',
  });
}

export class FileTransfer {
  constructor(signalingClient, localPeerId) {
    this.signaling = signalingClient;
    this.localPeerId = localPeerId;
    this.pc = null;
    this.dc = null;
    this.remotePeerId = null;
    this._pendingSend = null;
    this._incoming = null;
    this._chunks = [];
    this._receivedBytes = 0;
    this._closed = false;
    this._signalQueue = Promise.resolve();
    this._connectTimer = null;
    this._handlers = {
      'connected': [],
      'disconnected': [],
      'transfer-request': [],
      'transfer-declined': [],
      'progress': [],
      'complete': [],
      'error': [],
    };

    // Store reference so we can remove it in close()
    this._onSignal = (msg) => {
      this._enqueueSignal(msg.from, msg.data);
    };
    this.signaling.on('signal', this._onSignal);
  }

  // Serialize signal processing to prevent async races
  _enqueueSignal(from, data) {
    this._signalQueue = this._signalQueue
      .then(() => this._handleSignal(from, data))
      .catch((err) => console.warn('Signal error:', err));
  }

  async connectToPeer(peerId) {
    this.remotePeerId = peerId;
    this.pc = new RTCPeerConnection(RTC_CONFIG);
    this._setupPC();

    this.dc = this.pc.createDataChannel('file-transfer', { ordered: true });
    this._setupDC(this.dc);

    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    this.signaling.sendSignal(peerId, { type: 'offer', sdp: this.pc.localDescription });

    // Start connection timeout
    this._connectTimer = setTimeout(() => {
      if (!this.isReady && !this._closed) {
        this._emit('error', { message: 'Connection timed out. The peer may be unreachable.' });
      }
    }, CONNECT_TIMEOUT);
  }

  async _handleSignal(from, data) {
    if (this._closed) return;

    if (data.type === 'offer') {
      this.remotePeerId = from;

      // Clean up any existing PC before creating a new one
      if (this.pc) {
        this.pc.onicecandidate = null;
        this.pc.onconnectionstatechange = null;
        this.pc.ondatachannel = null;
        this.pc.close();
      }

      this.pc = new RTCPeerConnection(RTC_CONFIG);
      this._setupPC();

      this.pc.ondatachannel = (event) => {
        this.dc = event.channel;
        this._setupDC(this.dc);
      };

      await this.pc.setRemoteDescription(data.sdp);
      const answer = await this.pc.createAnswer();
      await this.pc.setLocalDescription(answer);
      this.signaling.sendSignal(from, { type: 'answer', sdp: this.pc.localDescription });

    } else if (data.type === 'answer') {
      if (!this.pc || this.pc.signalingState !== 'have-local-offer') return;
      await this.pc.setRemoteDescription(data.sdp);

    } else if (data.type === 'ice-candidate') {
      if (!this.pc || !data.candidate) return;
      try {
        await this.pc.addIceCandidate(data.candidate);
      } catch {
        // ICE candidate errors are often harmless (e.g. candidate for closed PC)
      }
    }
  }

  _setupPC() {
    this.pc.onicecandidate = (event) => {
      if (event.candidate && this.remotePeerId && !this._closed) {
        this.signaling.sendSignal(this.remotePeerId, {
          type: 'ice-candidate',
          candidate: event.candidate,
        });
      }
    };

    this.pc.onconnectionstatechange = () => {
      if (this._closed) return;
      const state = this.pc.connectionState;
      if (state === 'connected') {
        clearTimeout(this._connectTimer);
        this._emit('connected');
      } else if (state === 'failed') {
        clearTimeout(this._connectTimer);
        this._emit('error', { message: 'Peer connection failed. Try refreshing or check your network.' });
        this._emit('disconnected');
      } else if (state === 'disconnected' || state === 'closed') {
        this._emit('disconnected');
      }
    };
  }

  _setupDC(channel) {
    channel.binaryType = 'arraybuffer';

    channel.onopen = () => {
      if (!this._closed) {
        clearTimeout(this._connectTimer);
        this._emit('connected');
      }
    };

    channel.onmessage = (event) => {
      if (this._closed) return;
      if (typeof event.data === 'string') {
        this._onControl(JSON.parse(event.data));
      } else {
        this._onChunk(event.data);
      }
    };

    channel.onclose = () => {
      if (!this._closed) this._emit('disconnected');
    };
  }

  _onControl(msg) {
    switch (msg.type) {
      case 'file-request':
        this._incoming = { id: msg.id, name: msg.name, size: msg.size };
        this._emit('transfer-request', this._incoming);
        break;
      case 'file-response':
        if (msg.accepted && this._pendingSend) {
          this._startSending();
        } else {
          this._emit('transfer-declined', { transferId: msg.id });
          this._pendingSend = null;
        }
        break;
      case 'file-complete':
        this._finalizeReceive();
        break;
    }
  }

  _onChunk(data) {
    this._chunks.push(data);
    this._receivedBytes += data.byteLength;

    if (this._incoming) {
      this._emit('progress', {
        transferId: this._incoming.id,
        bytesTransferred: this._receivedBytes,
        totalBytes: this._incoming.size,
        direction: 'receive',
      });
    }
  }

  get isReady() {
    return !this._closed && this.dc && this.dc.readyState === 'open';
  }

  sendFile(file) {
    if (!this.isReady) return null;
    const id = crypto.randomUUID();
    this._pendingSend = { id, file };

    this.dc.send(JSON.stringify({
      type: 'file-request',
      id,
      name: file.name,
      size: file.size,
    }));

    return id;
  }

  acceptTransfer(transferId) {
    if (!this.isReady) return;
    this._chunks = [];
    this._receivedBytes = 0;
    this.dc.send(JSON.stringify({ type: 'file-response', id: transferId, accepted: true }));
  }

  declineTransfer(transferId) {
    if (!this.isReady) return;
    this._incoming = null;
    this.dc.send(JSON.stringify({ type: 'file-response', id: transferId, accepted: false }));
  }

  async _startSending() {
    const { file, id } = this._pendingSend;
    let offset = 0;

    while (offset < file.size) {
      if (!this.isReady) return;

      while (this.dc.bufferedAmount > MAX_BUFFER) {
        await new Promise((r) => setTimeout(r, 20));
        if (!this.isReady) return;
      }

      const end = Math.min(offset + CHUNK_SIZE, file.size);
      const buffer = await file.slice(offset, end).arrayBuffer();
      this.dc.send(buffer);
      offset = end;

      this._emit('progress', {
        transferId: id,
        bytesTransferred: offset,
        totalBytes: file.size,
        direction: 'send',
      });
    }

    while (this.dc && this.dc.bufferedAmount > 0) {
      await new Promise((r) => setTimeout(r, 20));
    }

    if (!this.isReady) return;
    this.dc.send(JSON.stringify({ type: 'file-complete', id }));
    this._emit('complete', { transferId: id, direction: 'send' });
    this._pendingSend = null;
  }

  _finalizeReceive() {
    const blob = new Blob(this._chunks);
    const { id, name, size } = this._incoming;

    this._emit('complete', {
      transferId: id,
      direction: 'receive',
      file: blob,
      fileName: name,
      fileSize: size,
    });

    this._chunks = [];
    this._receivedBytes = 0;
    this._incoming = null;
  }

  on(event, callback) {
    if (!this._handlers[event]) this._handlers[event] = [];
    this._handlers[event].push(callback);
  }

  _emit(event, data) {
    (this._handlers[event] || []).forEach((cb) => cb(data));
  }

  close() {
    this._closed = true;
    clearTimeout(this._connectTimer);
    this.signaling.off('signal', this._onSignal);
    if (this.dc) this.dc.close();
    if (this.pc) this.pc.close();
    this.dc = null;
    this.pc = null;
  }
}
