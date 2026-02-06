import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SignalingClient } from '../signaling.js';

// Mock WebSocket
class MockWebSocket {
  static OPEN = 1;
  static instances = [];

  constructor(url) {
    this.url = url;
    this.readyState = MockWebSocket.OPEN;
    this.onopen = null;
    this.onclose = null;
    this.onerror = null;
    this.onmessage = null;
    this._sent = [];
    MockWebSocket.instances.push(this);
    // Auto-trigger onopen synchronously via Promise.resolve (microtask)
    Promise.resolve().then(() => this.onopen?.());
  }

  send(data) {
    this._sent.push(JSON.parse(data));
  }

  close() {
    this.readyState = 3;
    this.onclose?.();
  }

  // Test helper: simulate incoming message
  _receive(msg) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
}

describe('SignalingClient', () => {
  let original;

  beforeEach(() => {
    original = globalThis.WebSocket;
    globalThis.WebSocket = MockWebSocket;
    MockWebSocket.instances = [];
  });

  afterEach(() => {
    globalThis.WebSocket = original;
    vi.useRealTimers();
  });

  it('connects to the server URL', async () => {
    const client = new SignalingClient('ws://localhost:8080');
    await client.connect();
    expect(MockWebSocket.instances[0].url).toBe('ws://localhost:8080');
  });

  it('sends join message with room and peer info', async () => {
    const client = new SignalingClient('ws://localhost:8080');
    await client.connect();
    const peer = { id: 'abc', name: 'Mac' };
    client.joinRoom('swift-otter', peer);

    const ws = MockWebSocket.instances[0];
    expect(ws._sent).toContainEqual({
      type: 'join',
      room: 'swift-otter',
      peer: { id: 'abc', name: 'Mac' },
    });
  });

  it('saves room code and peer info for reconnect', async () => {
    const client = new SignalingClient('ws://localhost:8080');
    await client.connect();
    client.joinRoom('swift-otter', { id: 'abc', name: 'Mac' });
    expect(client._roomCode).toBe('swift-otter');
    expect(client._peerInfo).toEqual({ id: 'abc', name: 'Mac' });
  });

  it('clears saved room on leave', async () => {
    const client = new SignalingClient('ws://localhost:8080');
    await client.connect();
    client.joinRoom('swift-otter', { id: 'abc', name: 'Mac' });
    client.leave();
    expect(client._roomCode).toBeNull();
    expect(client._peerInfo).toBeNull();
  });

  it('sends signal messages', async () => {
    const client = new SignalingClient('ws://localhost:8080');
    await client.connect();
    client.sendSignal('peer-123', { type: 'offer', sdp: 'test' });

    const ws = MockWebSocket.instances[0];
    expect(ws._sent).toContainEqual({
      type: 'signal',
      to: 'peer-123',
      data: { type: 'offer', sdp: 'test' },
    });
  });

  it('emits events on incoming messages', async () => {
    const client = new SignalingClient('ws://localhost:8080');
    await client.connect();

    const handler = vi.fn();
    client.on('room-info', handler);

    const ws = MockWebSocket.instances[0];
    ws._receive({ type: 'room-info', peers: [] });

    expect(handler).toHaveBeenCalledWith({ type: 'room-info', peers: [] });
  });

  it('removes event handlers with off()', async () => {
    const client = new SignalingClient('ws://localhost:8080');
    await client.connect();

    const handler = vi.fn();
    client.on('peer-joined', handler);
    client.off('peer-joined', handler);

    const ws = MockWebSocket.instances[0];
    ws._receive({ type: 'peer-joined', peer: { id: '1', name: 'A' } });

    expect(handler).not.toHaveBeenCalled();
  });

  it('sets intentionalClose on disconnect', async () => {
    const client = new SignalingClient('ws://localhost:8080');
    await client.connect();
    client.disconnect();
    expect(client._intentionalClose).toBe(true);
  });

  it('does not send when ws is not open', async () => {
    const client = new SignalingClient('ws://localhost:8080');
    await client.connect();
    const ws = MockWebSocket.instances[0];
    ws.readyState = 3; // CLOSED
    ws._sent = [];

    client.sendSignal('peer-1', { type: 'offer' });
    expect(ws._sent).toHaveLength(0);
  });

  describe('reconnection', () => {
    it('emits reconnecting event on unexpected close', async () => {
      const client = new SignalingClient('ws://localhost:8080');
      await client.connect();

      const handler = vi.fn();
      client.on('reconnecting', handler);

      // Simulate unexpected close (call onclose directly, not via .close() which is intentional)
      const ws = MockWebSocket.instances[0];
      ws.onclose();

      expect(handler).toHaveBeenCalledWith({ attempt: 1 });
    });

    it('does not reconnect on intentional close', async () => {
      const client = new SignalingClient('ws://localhost:8080');
      await client.connect();

      const handler = vi.fn();
      client.on('reconnecting', handler);

      // Use disconnect() which sets _intentionalClose
      client._intentionalClose = true;
      const ws = MockWebSocket.instances[0];
      ws.onclose();

      expect(handler).not.toHaveBeenCalled();
    });

    it('emits reconnect-failed after max attempts', async () => {
      const client = new SignalingClient('ws://localhost:8080');
      await client.connect();

      const failHandler = vi.fn();
      client.on('reconnect-failed', failHandler);

      // Set attempts to max
      client._reconnectAttempts = 5;
      const ws = MockWebSocket.instances[0];
      ws.onclose();

      expect(failHandler).toHaveBeenCalled();
    });

    it('increments reconnect attempts', async () => {
      const client = new SignalingClient('ws://localhost:8080');
      await client.connect();

      expect(client._reconnectAttempts).toBe(0);

      // Trigger unexpected close
      const ws = MockWebSocket.instances[0];
      ws.onclose();

      expect(client._reconnectAttempts).toBe(1);
    });
  });
});
