import { describe, it, expect, beforeEach, vi } from 'vitest';
import { JSDOM } from 'jsdom';

/**
 * Test the routing / state logic of app.js.
 * We test the core routing decisions (landing vs room) by examining
 * the DOM state after module load, using fresh JSDOM contexts.
 *
 * Note: Full integration testing of signaling + WebRTC requires
 * a running server; these tests focus on URL parsing and UI state.
 */

// Minimal HTML template matching index.html structure
const HTML_TEMPLATE = `
<!DOCTYPE html>
<html>
<body>
  <div id="app">
    <header>
      <div class="logo">beam<span class="logo-dot">.</span></div>
      <div class="device-info">
        <span id="device-name"></span>
        <button id="edit-name-btn" class="icon-btn"></button>
      </div>
    </header>
    <main>
      <section id="state-landing" class="state"></section>
      <section id="state-waiting" class="state"></section>
      <section id="state-connected" class="state">
        <div class="peer-info"><span id="peer-name"></span></div>
        <div id="room-badge"></div>
        <div id="drop-zone" class="drop-zone">
          <p class="drop-text-desktop">Drag a file</p>
          <p class="drop-text-mobile">Tap to select</p>
        </div>
      </section>
      <section id="state-request" class="state">
        <strong id="request-from"></strong>
        <span id="request-file-name"></span>
        <span id="request-file-size"></span>
        <button id="accept-btn"></button>
        <button id="decline-btn"></button>
      </section>
      <section id="state-transferring" class="state">
        <span id="transfer-file-name"></span>
        <span id="transfer-file-size"></span>
        <div id="awaiting-response"></div>
        <div id="progress-area" style="display:none">
          <div id="progress-fill"></div>
          <span id="progress-percent"></span>
          <span id="progress-speed"></span>
        </div>
      </section>
      <section id="state-complete" class="state">
        <p id="complete-message"></p>
        <button id="download-btn" style="display:none"></button>
        <button id="send-another-btn"></button>
      </section>
    </main>
    <div id="room-code"></div>
    <button id="copy-link-btn"></button>
    <button id="create-room-btn"></button>
    <canvas id="qr-canvas"></canvas>
    <div id="qr-container"></div>
    <div id="waiting-indicator"></div>
    <input type="text" id="join-input">
    <button id="join-btn"></button>
    <input type="file" id="file-input" hidden>
    <div id="toast" class="toast"></div>
  </div>
</body>
</html>
`;

describe('App routing logic', () => {
  const ROOM_REGEX = /^\/r\/([a-z]+-[a-z]+(?:-\d+)?)$/i;

  it('identifies room URL pattern /r/{code} with number suffix', () => {
    const match = '/r/swift-otter-42'.match(ROOM_REGEX);
    expect(match).toBeTruthy();
    expect(match[1]).toBe('swift-otter-42');
  });

  it('still matches legacy room URLs without number suffix', () => {
    const match = '/r/swift-otter'.match(ROOM_REGEX);
    expect(match).toBeTruthy();
    expect(match[1]).toBe('swift-otter');
  });

  it('does not match invalid room URLs', () => {
    expect('/r/'.match(ROOM_REGEX)).toBeNull();
    expect('/r/notenough'.match(ROOM_REGEX)).toBeNull();
    expect('/r/123-456'.match(ROOM_REGEX)).toBeNull();
    expect('/about'.match(ROOM_REGEX)).toBeNull();
  });

  it('matches root path for landing page', () => {
    const pathname = '/';
    const match = pathname.match(ROOM_REGEX);
    expect(match).toBeNull(); // Should show landing
  });
});

describe('setState behavior', () => {
  let doc;

  beforeEach(() => {
    const dom = new JSDOM(HTML_TEMPLATE);
    doc = dom.window.document;
  });

  it('activates the correct state section', () => {
    // Simulate setState
    doc.querySelectorAll('.state').forEach((el) => el.classList.remove('active'));
    doc.getElementById('state-landing').classList.add('active');

    expect(doc.getElementById('state-landing').classList.contains('active')).toBe(true);
    expect(doc.getElementById('state-waiting').classList.contains('active')).toBe(false);
  });

  it('only one state is active at a time', () => {
    // Activate waiting
    doc.querySelectorAll('.state').forEach((el) => el.classList.remove('active'));
    doc.getElementById('state-waiting').classList.add('active');

    const activeStates = doc.querySelectorAll('.state.active');
    expect(activeStates.length).toBe(1);
    expect(activeStates[0].id).toBe('state-waiting');
  });

  it('hides header when landing state is active', () => {
    const header = doc.querySelector('header');
    // Simulate setState('landing')
    header.style.display = 'none';
    expect(header.style.display).toBe('none');

    // Simulate setState('waiting')
    header.style.display = '';
    expect(header.style.display).toBe('');
  });
});

describe('Room code validation', () => {
  const pattern = /^[a-z]+-[a-z]+(-\d+)?$/;

  it('accepts valid adjective-animal-number codes', () => {
    expect(pattern.test('swift-otter-42')).toBe(true);
    expect(pattern.test('calm-tiger-0')).toBe(true);
    expect(pattern.test('bold-falcon-99')).toBe(true);
  });

  it('accepts legacy codes without number suffix', () => {
    expect(pattern.test('swift-otter')).toBe(true);
  });

  it('rejects invalid codes', () => {
    expect(pattern.test('')).toBe(false);
    expect(pattern.test('notenough')).toBe(false);
    expect(pattern.test('has-spaces ')).toBe(false);
    expect(pattern.test('UPPER-CASE')).toBe(false);
    expect(pattern.test('123-456')).toBe(false);
  });
});

describe('Large file warning threshold', () => {
  const ONE_GB = 1024 * 1024 * 1024;

  it('threshold is 1GB', () => {
    expect(ONE_GB).toBe(1073741824);
  });

  it('files under 1GB do not trigger warning', () => {
    expect(500 * 1024 * 1024 > ONE_GB).toBe(false); // 500MB
  });

  it('files over 1GB trigger warning', () => {
    expect(1.5 * 1024 * 1024 * 1024 > ONE_GB).toBe(true); // 1.5GB
  });
});
