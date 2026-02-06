import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { FileTransfer } from '../transfer.js';

// Minimal mock for SignalingClient
function createMockSignaling() {
  const handlers = {};
  return {
    on(event, cb) {
      if (!handlers[event]) handlers[event] = [];
      handlers[event].push(cb);
    },
    off(event, cb) {
      if (!handlers[event]) return;
      handlers[event] = handlers[event].filter((h) => h !== cb);
    },
    sendSignal: vi.fn(),
    _emit(event, data) {
      (handlers[event] || []).forEach((cb) => cb(data));
    },
    _handlers: handlers,
  };
}

// Mock RTCPeerConnection
class MockRTCPeerConnection {
  constructor() {
    this.localDescription = { type: 'offer', sdp: 'mock-sdp' };
    this.connectionState = 'new';
    this.signalingState = 'stable';
    this.onicecandidate = null;
    this.onconnectionstatechange = null;
    this.ondatachannel = null;
    this._channels = [];
  }
  createDataChannel(label, opts) {
    const ch = new MockDataChannel(label);
    this._channels.push(ch);
    return ch;
  }
  async createOffer() { return { type: 'offer', sdp: 'mock-offer' }; }
  async createAnswer() { return { type: 'answer', sdp: 'mock-answer' }; }
  async setLocalDescription(desc) { this.localDescription = desc; this.signalingState = 'have-local-offer'; }
  async setRemoteDescription(desc) { this.signalingState = 'stable'; }
  async addIceCandidate() {}
  close() { this.connectionState = 'closed'; }
}

class MockDataChannel {
  constructor(label) {
    this.label = label;
    this.readyState = 'open';
    this.binaryType = 'blob';
    this.bufferedAmount = 0;
    this.onopen = null;
    this.onclose = null;
    this.onmessage = null;
    this._sent = [];
  }
  send(data) {
    this._sent.push(data);
  }
  close() {
    this.readyState = 'closed';
  }
}

describe('FileTransfer', () => {
  let originalRTC;

  beforeEach(() => {
    originalRTC = globalThis.RTCPeerConnection;
    globalThis.RTCPeerConnection = MockRTCPeerConnection;
  });

  afterEach(() => {
    globalThis.RTCPeerConnection = originalRTC;
  });

  it('registers signal handler on construction', () => {
    const sig = createMockSignaling();
    const ft = new FileTransfer(sig, 'local-1');
    expect(sig._handlers['signal']).toHaveLength(1);
    ft.close();
  });

  it('removes signal handler on close', () => {
    const sig = createMockSignaling();
    const ft = new FileTransfer(sig, 'local-1');
    ft.close();
    expect(sig._handlers['signal']).toHaveLength(0);
  });

  it('isReady is falsy initially', () => {
    const sig = createMockSignaling();
    const ft = new FileTransfer(sig, 'local-1');
    expect(ft.isReady).toBeFalsy();
    ft.close();
  });

  it('connectToPeer sends offer via signaling', async () => {
    const sig = createMockSignaling();
    const ft = new FileTransfer(sig, 'local-1');
    await ft.connectToPeer('peer-2');

    expect(sig.sendSignal).toHaveBeenCalledWith('peer-2', expect.objectContaining({
      type: 'offer',
    }));
    ft.close();
  });

  it('emits connected event when data channel opens', async () => {
    const sig = createMockSignaling();
    const ft = new FileTransfer(sig, 'local-1');
    await ft.connectToPeer('peer-2');

    const handler = vi.fn();
    ft.on('connected', handler);

    // Simulate DC open
    ft.dc.onopen();
    expect(handler).toHaveBeenCalled();
    ft.close();
  });

  it('emits error on connection state failed', async () => {
    const sig = createMockSignaling();
    const ft = new FileTransfer(sig, 'local-1');
    await ft.connectToPeer('peer-2');

    const errorHandler = vi.fn();
    ft.on('error', errorHandler);

    ft.pc.connectionState = 'failed';
    ft.pc.onconnectionstatechange();

    expect(errorHandler).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('failed') })
    );
    ft.close();
  });

  it('sendFile returns null if not ready', () => {
    const sig = createMockSignaling();
    const ft = new FileTransfer(sig, 'local-1');
    const result = ft.sendFile(new File(['test'], 'test.txt'));
    expect(result).toBeNull();
    ft.close();
  });

  it('sendFile sends file-request message when ready', async () => {
    const sig = createMockSignaling();
    const ft = new FileTransfer(sig, 'local-1');
    await ft.connectToPeer('peer-2');

    // Make it ready
    ft.dc.readyState = 'open';
    const file = new File(['hello world'], 'hello.txt', { type: 'text/plain' });
    const id = ft.sendFile(file);

    expect(id).toBeTruthy();

    const sent = ft.dc._sent;
    const msg = JSON.parse(sent[sent.length - 1]);
    expect(msg.type).toBe('file-request');
    expect(msg.name).toBe('hello.txt');
    expect(msg.size).toBe(11);
    ft.close();
  });

  it('emits transfer-request on incoming file-request', async () => {
    const sig = createMockSignaling();
    const ft = new FileTransfer(sig, 'local-1');
    await ft.connectToPeer('peer-2');

    const handler = vi.fn();
    ft.on('transfer-request', handler);

    // Simulate incoming control message
    ft.dc.onmessage({ data: JSON.stringify({
      type: 'file-request',
      id: 'tx-1',
      name: 'photo.png',
      size: 12345,
    }) });

    expect(handler).toHaveBeenCalledWith({
      id: 'tx-1',
      name: 'photo.png',
      size: 12345,
    });
    ft.close();
  });

  it('acceptTransfer sends accept response', async () => {
    const sig = createMockSignaling();
    const ft = new FileTransfer(sig, 'local-1');
    await ft.connectToPeer('peer-2');
    ft.dc.readyState = 'open';

    ft.acceptTransfer('tx-1');

    const sent = ft.dc._sent;
    const msg = JSON.parse(sent[sent.length - 1]);
    expect(msg.type).toBe('file-response');
    expect(msg.id).toBe('tx-1');
    expect(msg.accepted).toBe(true);
    ft.close();
  });

  it('declineTransfer sends decline response', async () => {
    const sig = createMockSignaling();
    const ft = new FileTransfer(sig, 'local-1');
    await ft.connectToPeer('peer-2');
    ft.dc.readyState = 'open';

    ft.declineTransfer('tx-1');

    const sent = ft.dc._sent;
    const msg = JSON.parse(sent[sent.length - 1]);
    expect(msg.type).toBe('file-response');
    expect(msg.accepted).toBe(false);
    ft.close();
  });

  it('emits transfer-declined when peer declines', async () => {
    const sig = createMockSignaling();
    const ft = new FileTransfer(sig, 'local-1');
    await ft.connectToPeer('peer-2');
    ft.dc.readyState = 'open';

    // Send a file first
    ft.sendFile(new File(['data'], 'file.txt'));

    const handler = vi.fn();
    ft.on('transfer-declined', handler);

    ft.dc.onmessage({ data: JSON.stringify({
      type: 'file-response',
      id: 'tx-1',
      accepted: false,
    }) });

    expect(handler).toHaveBeenCalled();
    ft.close();
  });

  it('tracks received chunks and emits progress', async () => {
    const sig = createMockSignaling();
    const ft = new FileTransfer(sig, 'local-1');
    await ft.connectToPeer('peer-2');

    const progressHandler = vi.fn();
    ft.on('progress', progressHandler);

    // Simulate incoming file request
    ft.dc.onmessage({ data: JSON.stringify({
      type: 'file-request',
      id: 'tx-1',
      name: 'test.bin',
      size: 200,
    }) });

    // Simulate binary chunk
    const chunk = new ArrayBuffer(100);
    ft.dc.onmessage({ data: chunk });

    expect(progressHandler).toHaveBeenCalledWith({
      transferId: 'tx-1',
      bytesTransferred: 100,
      totalBytes: 200,
      direction: 'receive',
    });
    ft.close();
  });

  it('finalizes receive on file-complete', async () => {
    const sig = createMockSignaling();
    const ft = new FileTransfer(sig, 'local-1');
    await ft.connectToPeer('peer-2');

    const completeHandler = vi.fn();
    ft.on('complete', completeHandler);

    // Set up incoming transfer
    ft.dc.onmessage({ data: JSON.stringify({
      type: 'file-request',
      id: 'tx-1',
      name: 'test.txt',
      size: 5,
    }) });

    // Send chunk
    ft.dc.onmessage({ data: new TextEncoder().encode('hello').buffer });

    // Complete
    ft.dc.onmessage({ data: JSON.stringify({ type: 'file-complete', id: 'tx-1' }) });

    expect(completeHandler).toHaveBeenCalledWith(expect.objectContaining({
      transferId: 'tx-1',
      direction: 'receive',
      fileName: 'test.txt',
    }));
    expect(completeHandler.mock.calls[0][0].file).toBeInstanceOf(Blob);
    ft.close();
  });

  it('handles offer signal from remote peer', async () => {
    const sig = createMockSignaling();
    const ft = new FileTransfer(sig, 'local-1');

    // Simulate offer from peer
    sig._emit('signal', {
      from: 'peer-2',
      data: { type: 'offer', sdp: { type: 'offer', sdp: 'remote-sdp' } },
    });

    // Wait for async signal processing
    await new Promise((r) => setTimeout(r, 10));

    expect(ft.remotePeerId).toBe('peer-2');
    expect(sig.sendSignal).toHaveBeenCalledWith('peer-2', expect.objectContaining({
      type: 'answer',
    }));
    ft.close();
  });

  it('connection timeout emits error after 15s', async () => {
    vi.useFakeTimers();
    const sig = createMockSignaling();
    const ft = new FileTransfer(sig, 'local-1');

    const errorHandler = vi.fn();
    ft.on('error', errorHandler);

    // connectToPeer is async but we need setTimeout to work with fake timers
    const connectPromise = ft.connectToPeer('peer-2');
    // Flush microtasks so the async function completes
    await vi.advanceTimersByTimeAsync(0);
    await connectPromise;

    // DC is mock, readyState is 'open' by default — change it to prevent isReady
    ft.dc.readyState = 'connecting';

    // Fast-forward 15s
    await vi.advanceTimersByTimeAsync(15000);

    expect(errorHandler).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('timed out') })
    );

    ft.close();
    vi.useRealTimers();
  });

  it('close sets _closed and cleans up', async () => {
    const sig = createMockSignaling();
    const ft = new FileTransfer(sig, 'local-1');
    await ft.connectToPeer('peer-2');

    ft.close();

    expect(ft._closed).toBe(true);
    expect(ft.dc).toBeNull();
    expect(ft.pc).toBeNull();
    expect(ft.isReady).toBe(false);
  });
});
