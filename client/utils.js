const adjectives = [
  'swift', 'calm', 'bold', 'warm', 'cool', 'bright', 'wild', 'free', 'kind', 'wise',
  'glad', 'keen', 'brave', 'fair', 'pure', 'soft', 'true', 'quick', 'safe', 'noble',
  'proud', 'happy', 'lucky', 'gentle', 'quiet', 'sharp', 'clever', 'eager', 'agile', 'alert',
  'brisk', 'clear', 'crisp', 'epic', 'grand', 'hardy', 'jolly', 'merry', 'neat', 'prime',
  'rapid', 'sleek', 'snug', 'spry', 'sunny', 'tidy', 'vast', 'vivid', 'witty', 'zesty',
];

const animals = [
  'otter', 'tiger', 'falcon', 'panda', 'wolf', 'eagle', 'fox', 'bear', 'hawk', 'dove',
  'swan', 'lynx', 'hare', 'deer', 'seal', 'wren', 'crow', 'lark', 'moth', 'crab',
  'finch', 'crane', 'robin', 'trout', 'gecko', 'cobra', 'bison', 'moose', 'koala', 'lemur',
  'raven', 'whale', 'shark', 'heron', 'ibis', 'kiwi', 'llama', 'macaw', 'quail', 'sloth',
  'badger', 'ferret', 'parrot', 'osprey', 'jackal', 'marten', 'condor', 'toucan', 'salmon', 'mantis',
];

export function generateRoomCode() {
  const adj = adjectives[Math.floor(Math.random() * adjectives.length)];
  const animal = animals[Math.floor(Math.random() * animals.length)];
  const num = Math.floor(Math.random() * 100);
  return `${adj}-${animal}-${num}`;
}

export function generateId() {
  return crypto.randomUUID();
}

export function formatFileSize(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

export function formatSpeed(bytesPerSecond) {
  return formatFileSize(bytesPerSecond) + '/s';
}

export function getDeviceName() {
  const stored = localStorage.getItem('beam-device-name');
  if (stored) return stored;

  const ua = navigator.userAgent;
  let name = 'Device';
  if (ua.includes('iPhone')) name = 'iPhone';
  else if (ua.includes('iPad')) name = 'iPad';
  else if (ua.includes('Android')) name = 'Android';
  else if (ua.includes('Mac')) name = 'Mac';
  else if (ua.includes('Windows')) name = 'Windows PC';
  else if (ua.includes('Linux')) name = 'Linux';

  localStorage.setItem('beam-device-name', name);
  return name;
}

export function setDeviceName(name) {
  localStorage.setItem('beam-device-name', name);
}
