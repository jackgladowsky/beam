import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  generateRoomCode,
  generateId,
  formatFileSize,
  formatSpeed,
  getDeviceName,
  setDeviceName,
} from '../utils.js';

describe('generateRoomCode', () => {
  it('returns adjective-animal-number format', () => {
    const code = generateRoomCode();
    expect(code).toMatch(/^[a-z]+-[a-z]+-\d+$/);
  });

  it('returns different codes across calls (probabilistic)', () => {
    const codes = new Set(Array.from({ length: 20 }, () => generateRoomCode()));
    expect(codes.size).toBeGreaterThan(1);
  });
});

describe('generateId', () => {
  it('returns a UUID string', () => {
    const id = generateId();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it('returns unique values', () => {
    const a = generateId();
    const b = generateId();
    expect(a).not.toBe(b);
  });
});

describe('formatFileSize', () => {
  it('formats 0 bytes', () => {
    expect(formatFileSize(0)).toBe('0 B');
  });

  it('formats bytes', () => {
    expect(formatFileSize(500)).toBe('500 B');
  });

  it('formats kilobytes', () => {
    expect(formatFileSize(1024)).toBe('1 KB');
    expect(formatFileSize(1536)).toBe('1.5 KB');
  });

  it('formats megabytes', () => {
    expect(formatFileSize(1048576)).toBe('1 MB');
    expect(formatFileSize(10485760)).toBe('10 MB');
  });

  it('formats gigabytes', () => {
    expect(formatFileSize(1073741824)).toBe('1 GB');
  });

  it('formats terabytes', () => {
    expect(formatFileSize(1099511627776)).toBe('1 TB');
  });
});

describe('formatSpeed', () => {
  it('appends /s to formatted size', () => {
    expect(formatSpeed(1048576)).toBe('1 MB/s');
    expect(formatSpeed(500)).toBe('500 B/s');
  });
});

describe('getDeviceName / setDeviceName', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns stored name if set', () => {
    localStorage.setItem('beam-device-name', 'MyPC');
    expect(getDeviceName()).toBe('MyPC');
  });

  it('detects Mac from user agent', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'
    );
    const name = getDeviceName();
    expect(name).toBe('Mac');
  });

  it('detects Windows from user agent', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
    );
    const name = getDeviceName();
    expect(name).toBe('Windows PC');
  });

  it('detects iPhone from user agent', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X)'
    );
    const name = getDeviceName();
    expect(name).toBe('iPhone');
  });

  it('setDeviceName persists to localStorage', () => {
    setDeviceName('TestDevice');
    expect(localStorage.getItem('beam-device-name')).toBe('TestDevice');
    expect(getDeviceName()).toBe('TestDevice');
  });
});
