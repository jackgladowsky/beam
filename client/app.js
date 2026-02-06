import { SignalingClient } from './signaling.js';
import { FileTransfer } from './transfer.js';
import {
  generateRoomCode,
  generateId,
  getDeviceName,
  setDeviceName,
  formatFileSize,
  formatSpeed,
} from './utils.js';

// --- Config ---
const WS_URL = import.meta.env.VITE_WS_URL || `ws://${location.hostname}:8080`;

// --- State ---
let roomCode = null;
let localPeer = null;
let remotePeer = null;
let signaling = null;
let transfer = null;
let rtcReady = false;
let currentTransferId = null;
let receivedFile = null;

// Speed tracking
let speedLastBytes = 0;
let speedLastTime = 0;
let currentSpeed = 0;

// --- DOM ---
const $ = (id) => document.getElementById(id);

// --- Init ---
(function init() {
  const match = location.pathname.match(/^\/r\/([a-z]+-[a-z]+)$/i);
  if (match) {
    roomCode = match[1].toLowerCase();
  } else {
    roomCode = generateRoomCode();
    history.replaceState(null, '', `/r/${roomCode}`);
  }

  localPeer = { id: generateId(), name: getDeviceName() };

  $('room-code').textContent = roomCode;
  $('room-badge').textContent = roomCode;
  $('device-name').textContent = localPeer.name;

  bindEvents();
  connectSignaling();
})();

// --- Events ---
function bindEvents() {
  $('copy-link-btn').addEventListener('click', copyLink);

  $('join-btn').addEventListener('click', joinRoom);
  $('join-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') joinRoom();
  });

  // Drop zone
  const dz = $('drop-zone');
  dz.addEventListener('dragover', (e) => {
    e.preventDefault();
    dz.classList.add('dragover');
  });
  dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('dragover');
    if (e.dataTransfer.files.length) sendFile(e.dataTransfer.files[0]);
  });
  dz.addEventListener('click', () => $('file-input').click());

  $('file-input').addEventListener('change', (e) => {
    if (e.target.files.length) sendFile(e.target.files[0]);
    e.target.value = '';
  });

  $('accept-btn').addEventListener('click', acceptTransfer);
  $('decline-btn').addEventListener('click', declineTransfer);
  $('download-btn').addEventListener('click', downloadFile);
  $('send-another-btn').addEventListener('click', () => {
    receivedFile = null;
    setState('connected');
  });

  // Device name editing
  $('edit-name-btn').addEventListener('click', editDeviceName);
}

function joinRoom() {
  const code = $('join-input').value.trim().toLowerCase();
  if (code && /^[a-z]+-[a-z]+$/.test(code)) {
    location.href = `/r/${code}`;
  }
}

// --- Signaling ---
async function connectSignaling() {
  signaling = new SignalingClient(WS_URL);

  try {
    await signaling.connect();
  } catch {
    showToast('Failed to connect to server');
    return;
  }

  signaling.on('room-info', (msg) => {
    if (msg.peers.length > 0) {
      remotePeer = msg.peers[0];
      setupTransfer(true); // I'm the joiner, I initiate WebRTC
      setState('connected');
    } else {
      setState('waiting');
    }
  });

  signaling.on('peer-joined', (msg) => {
    remotePeer = msg.peer;
    setupTransfer(false); // Peer joined me, they'll initiate
    setState('connected');
  });

  signaling.on('peer-left', () => {
    remotePeer = null;
    rtcReady = false;
    if (transfer) {
      transfer.close();
      transfer = null;
    }
    setState('waiting');
    showToast('Peer disconnected');
  });

  signaling.on('error', (msg) => showToast(msg.message || 'Error'));

  signaling.joinRoom(roomCode, localPeer);
}

// --- WebRTC ---
function setupTransfer(initiator) {
  // Clean up previous transfer to remove stale signal handlers
  if (transfer) {
    transfer.close();
    transfer = null;
  }
  rtcReady = false;

  transfer = new FileTransfer(signaling, localPeer.id);

  if (initiator) {
    transfer.connectToPeer(remotePeer.id);
  }

  transfer.on('connected', () => {
    rtcReady = true;
    $('drop-zone').classList.remove('disabled');
  });

  transfer.on('disconnected', () => {
    rtcReady = false;
    $('drop-zone').classList.add('disabled');
  });

  transfer.on('transfer-request', (req) => {
    currentTransferId = req.id;
    $('request-from').textContent = remotePeer?.name || 'Peer';
    $('request-file-name').textContent = req.name;
    $('request-file-size').textContent = formatFileSize(req.size);
    setState('request');
  });

  transfer.on('transfer-declined', () => {
    showToast('Transfer was declined');
    setState('connected');
  });

  transfer.on('progress', (p) => {
    // Switch from "awaiting response" to progress bar on first progress event
    $('awaiting-response').style.display = 'none';
    $('progress-area').style.display = '';

    const pct = Math.round((p.bytesTransferred / p.totalBytes) * 100);
    const speed = calcSpeed(p.bytesTransferred);
    $('progress-fill').style.width = `${pct}%`;
    $('progress-percent').textContent = `${pct}%`;
    $('progress-speed').textContent = speed > 0 ? formatSpeed(speed) : '';
  });

  transfer.on('complete', (c) => {
    if (c.direction === 'receive') {
      receivedFile = { blob: c.file, name: c.fileName };
      $('complete-message').textContent = 'File received!';
      $('download-btn').style.display = '';
    } else {
      $('complete-message').textContent = 'File sent!';
      $('download-btn').style.display = 'none';
    }
    resetSpeed();
    setState('complete');
  });
}

// --- Actions ---
function sendFile(file) {
  if (!transfer?.isReady) {
    showToast('Connection not ready');
    return;
  }

  currentTransferId = transfer.sendFile(file);

  $('transfer-file-name').textContent = file.name;
  $('transfer-file-size').textContent = formatFileSize(file.size);
  $('awaiting-response').style.display = '';
  $('progress-area').style.display = 'none';

  setState('transferring');
}

function acceptTransfer() {
  if (transfer?.isReady && currentTransferId) {
    transfer.acceptTransfer(currentTransferId);

    $('transfer-file-name').textContent = $('request-file-name').textContent;
    $('transfer-file-size').textContent = $('request-file-size').textContent;
    $('awaiting-response').style.display = 'none';
    $('progress-area').style.display = '';
    $('progress-fill').style.width = '0%';
    $('progress-percent').textContent = '0%';
    $('progress-speed').textContent = '';

    setState('transferring');
  }
}

function declineTransfer() {
  if (transfer?.isReady && currentTransferId) {
    transfer.declineTransfer(currentTransferId);
    currentTransferId = null;
    setState('connected');
  }
}

function downloadFile() {
  if (!receivedFile) return;
  const url = URL.createObjectURL(receivedFile.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = receivedFile.name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// --- UI State ---
function setState(name) {
  document.querySelectorAll('.state').forEach((el) => el.classList.remove('active'));
  $((`state-${name}`)).classList.add('active');

  if (name === 'connected') {
    $('peer-name').textContent = remotePeer?.name || 'Peer';
    $('room-badge').textContent = roomCode;
  }
}

// --- Device Name ---
function editDeviceName() {
  const span = $('device-name');
  const current = span.textContent;
  const input = document.createElement('input');
  input.type = 'text';
  input.value = current;
  input.className = 'name-edit-input';
  span.replaceWith(input);
  input.focus();
  input.select();

  const save = () => {
    const val = input.value.trim() || current;
    setDeviceName(val);
    localPeer.name = val;
    const newSpan = document.createElement('span');
    newSpan.id = 'device-name';
    newSpan.textContent = val;
    input.replaceWith(newSpan);
  };

  input.addEventListener('blur', save);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') input.blur();
    if (e.key === 'Escape') { input.value = current; input.blur(); }
  });
}

// --- Speed ---
function calcSpeed(bytes) {
  const now = performance.now();
  if (speedLastTime === 0) {
    speedLastTime = now;
    speedLastBytes = bytes;
    return 0;
  }
  const dt = (now - speedLastTime) / 1000;
  if (dt < 0.3) return currentSpeed;
  const raw = (bytes - speedLastBytes) / dt;
  currentSpeed = currentSpeed === 0 ? raw : currentSpeed * 0.7 + raw * 0.3;
  speedLastBytes = bytes;
  speedLastTime = now;
  return currentSpeed;
}

function resetSpeed() {
  speedLastBytes = 0;
  speedLastTime = 0;
  currentSpeed = 0;
}

// --- Utils ---
function copyLink() {
  navigator.clipboard.writeText(`${location.origin}/r/${roomCode}`).then(() => {
    showToast('Link copied!');
  });
}

let toastTimer = null;
function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2500);
}
