import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PASSWORDS_FILE = path.join(__dirname, '..', 'database', 'passwords.json');

let cachedPasswords = null;

function loadPasswordsFromFile() {
  try {
    if (fs.existsSync(PASSWORDS_FILE)) {
      const data = fs.readFileSync(PASSWORDS_FILE, 'utf8');
      return JSON.parse(data);
    }
  } catch (e) {
    console.warn('[Auth Warning] Gagal membaca passwords.json:', e.message);
  }
  return {};
}

/**
 * Mengambil kata sandi yang berlaku untuk suatu peran.
 * Membaca dari database/passwords.json jika ada, lalu fallback ke environment variables.
 * @param {'guru' | 'pengawas'} peran
 * @returns {string | null}
 */
export function getPassword(peran) {
  if (peran !== 'guru' && peran !== 'pengawas') return null;

  if (!cachedPasswords) {
    cachedPasswords = loadPasswordsFromFile();
  }

  if (cachedPasswords[peran]) {
    return cachedPasswords[peran];
  }

  if (peran === 'guru') {
    return process.env.GURU_PASSWORD || 'guru123';
  } else {
    return process.env.PENGAWAS_PASSWORD || 'pengawas123';
  }
}

/**
 * Menghasilkan hash kata sandi yang aman menggunakan scrypt + salt acak 16 byte.
 * Format: scrypt$<saltHex>$<hashHex>
 * @param {string} plainPassword
 * @returns {string}
 */
export function hashPassword(plainPassword) {
  if (typeof plainPassword !== 'string' || !plainPassword) {
    throw new Error('Kata sandi tidak valid untuk di-hash.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(plainPassword, salt, 64).toString('hex');
  return `scrypt$${salt}$${derivedKey}`;
}

/**
 * Menyimpan kata sandi baru (dalam bentuk hash scrypt) ke file database/passwords.json
 * dan memperbarui cache memori. Tidak mengunggah kata sandi ke storage Blob publik.
 * @param {'guru' | 'pengawas'} peran
 * @param {string} newPassword
 * @returns {Promise<boolean>}
 */
export async function savePassword(peran, newPassword) {
  if (peran !== 'guru' && peran !== 'pengawas') {
    throw new Error('Peran tidak valid. Harus guru atau pengawas.');
  }

  if (!newPassword || typeof newPassword !== 'string' || newPassword.length < 6) {
    throw new Error('Kata sandi minimal 6 karakter.');
  }

  if (!cachedPasswords) {
    cachedPasswords = loadPasswordsFromFile();
  }

  const storedValue = newPassword.startsWith('scrypt$') ? newPassword : hashPassword(newPassword);
  cachedPasswords[peran] = storedValue;

  try {
    const dir = path.dirname(PASSWORDS_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(PASSWORDS_FILE, JSON.stringify(cachedPasswords, null, 2), 'utf8');
  } catch (e) {
    // Pada Vercel Serverless filesystem lokal read-only, abaikan error ini
  }

  return true;
}

/**
 * Placeholder sinkronisasi untuk kompatibilitas pemanggil lama.
 * Kata sandi tidak lagi disimpan/dibaca dari Vercel Blob publik demi keamanan kredensial.
 */
export async function syncPasswordsFromBlob() {
  return;
}

/**
 * Mengatur ulang cache kata sandi (digunakan terutama saat pengujian).
 */
export function resetPasswordStore() {
  cachedPasswords = {};
  if (fs.existsSync(PASSWORDS_FILE)) {
    try {
      fs.unlinkSync(PASSWORDS_FILE);
    } catch {}
  }
}

export const COOKIE_NAME = 'session';
export const SESSION_DURATION_SECONDS = 8 * 60 * 60; // 8 jam

// Memori lokal untuk membatasi percobaan login gagal per IP.
// Catatan: Pada Vercel Serverless Functions, memori ini tidak dibagikan antar instans,
// namun efektif memperlambat serangan brute-force pada instans yang sama.
const failedLoginAttempts = new Map();

/**
 * Membersihkan catatan percobaan login yang sudah lebih dari 10 menit.
 */
function cleanupExpiredAttempts() {
  const now = Date.now();
  for (const [ip, data] of failedLoginAttempts.entries()) {
    if (now - data.firstFailedAt > 10 * 60 * 1000) {
      failedLoginAttempts.delete(ip);
    }
  }
}

/**
 * Memeriksa apakah IP sedang diblokir karena terlalu banyak percobaan gagal.
 * @param {string} ip
 * @returns {{ allowed: boolean, message?: string }}
 */
export function checkLoginRateLimit(ip) {
  cleanupExpiredAttempts();
  const data = failedLoginAttempts.get(ip);
  if (!data) {
    return { allowed: true };
  }

  const now = Date.now();
  const windowMs = 10 * 60 * 1000; // 10 menit
  if (data.count >= 5) {
    const elapsed = now - data.firstFailedAt;
    if (elapsed < windowMs) {
      const sisaMenit = Math.ceil((windowMs - elapsed) / 60000);
      return {
        allowed: false,
        message: `Terlalu banyak percobaan gagal dari IP ini. Silakan coba lagi dalam ${sisaMenit} menit.`
      };
    } else {
      // Periode blokir 10 menit telah berlalu
      failedLoginAttempts.delete(ip);
      return { allowed: true };
    }
  }

  return { allowed: true };
}

/**
 * Mencatat kegagalan login dan menambahkan jeda 1 detik untuk menghambat brute-force.
 * @param {string} ip
 */
export async function recordLoginFailure(ip) {
  const now = Date.now();
  const data = failedLoginAttempts.get(ip) || { count: 0, firstFailedAt: now };
  data.count += 1;
  data.lastFailedAt = now;
  failedLoginAttempts.set(ip, data);

  // Tambahkan jeda 1 detik setiap kegagalan
  await new Promise((resolve) => setTimeout(resolve, 1000));
}

/**
 * Menghapus catatan kegagalan saat login berhasil.
 * @param {string} ip
 */
export function resetLoginRateLimit(ip) {
  failedLoginAttempts.delete(ip);
}

/**
 * Mengambil IP klien secara aman.
 * Header X-Forwarded-For / X-Real-IP hanya dipercaya jika berjalan di belakang proxy tepercaya (Vercel atau TRUST_PROXY=1).
 * @param {import('http').IncomingMessage} req
 * @returns {string}
 */
export function getClientIp(req) {
  const trustProxy = Boolean(process.env.VERCEL) || process.env.TRUST_PROXY === '1';
  if (trustProxy) {
    const forwarded = req.headers?.['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.length > 0) {
      return forwarded.split(',')[0].trim();
    }
    if (req.headers?.['x-real-ip']) {
      return String(req.headers['x-real-ip']).trim();
    }
  }
  return req.socket?.remoteAddress || '127.0.0.1';
}

/**
 * Membandingkan kata sandi secara aman dari timing attack.
 * Mendukung hash scrypt$salt$hash maupun plaintext (env var) dengan timingSafeEqual.
 * @param {string} inputPassword
 * @param {string} expectedPassword
 * @returns {boolean}
 */
export function verifyPassword(inputPassword, expectedPassword) {
  if (typeof inputPassword !== 'string' || typeof expectedPassword !== 'string') {
    return false;
  }
  if (inputPassword.length === 0 || expectedPassword.length === 0) {
    return false;
  }

  if (expectedPassword.startsWith('scrypt$')) {
    const parts = expectedPassword.split('$');
    if (parts.length !== 3 || !parts[1] || !parts[2]) {
      return false;
    }
    try {
      const salt = parts[1];
      const storedBuf = Buffer.from(parts[2], 'hex');
      const derivedBuf = crypto.scryptSync(inputPassword, salt, 64);
      if (storedBuf.length !== derivedBuf.length) {
        return false;
      }
      return crypto.timingSafeEqual(derivedBuf, storedBuf);
    } catch {
      return false;
    }
  }

  const hashA = crypto.createHash('sha256').update(inputPassword, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(expectedPassword, 'utf8').digest();

  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Menghasilkan sidik jari pendek dari kata sandi aktif peran tertentu untuk revokasi sesi otomatis
 * apabila kata sandi diubah.
 * @param {'guru' | 'pengawas'} peran
 * @returns {string}
 */
function getPasswordFingerprint(peran) {
  const currentPass = getPassword(peran) || '';
  return crypto.createHash('sha256').update(currentPass, 'utf8').digest('hex').slice(0, 12);
}

/**
 * Membuat token sesi yang ditandatangani HMAC-SHA256.
 * Format token: base64url(payload).base64url(signature)
 * @param {'guru' | 'pengawas'} peran
 * @returns {string}
 */
export function createSessionToken(peran) {
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    throw new Error('SESSION_SECRET belum dikonfigurasi di environment variables.');
  }

  const exp = Date.now() + SESSION_DURATION_SECONDS * 1000;
  const pv = getPasswordFingerprint(peran);
  const payload = JSON.stringify({ peran, exp, pv });
  const payloadB64 = Buffer.from(payload, 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');

  return `${payloadB64}.${signature}`;
}

/**
 * Memverifikasi token sesi dan mengembalikan data sesi jika valid.
 * Juga memverifikasi bahwa kata sandi peran belum diubah sejak token diterbitkan.
 * @param {string} token
 * @returns {{ peran: 'guru' | 'pengawas', exp: number, pv?: string } | null}
 */
export function verifySessionToken(token) {
  const secret = process.env.SESSION_SECRET;
  if (!secret || !token || typeof token !== 'string') {
    return null;
  }

  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }

  const [payloadB64, signature] = parts;
  const expectedSig = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');

  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expectedSig);

  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const jsonStr = Buffer.from(payloadB64, 'base64url').toString('utf8');
    const data = JSON.parse(jsonStr);

    if (!data || !data.peran || !data.exp) {
      return null;
    }

    if (data.peran !== 'guru' && data.peran !== 'pengawas') {
      return null;
    }

    if (Date.now() > data.exp) {
      return null;
    }

    if (data.pv) {
      const currentPv = getPasswordFingerprint(data.peran);
      const pvBuf = Buffer.from(String(data.pv));
      const curBuf = Buffer.from(currentPv);
      if (pvBuf.length !== curBuf.length || !crypto.timingSafeEqual(pvBuf, curBuf)) {
        return null;
      }
    }

    return data;
  } catch {
    return null;
  }
}

/**
 * Mengurai header Cookie dari permintaan.
 * @param {import('http').IncomingMessage} req
 * @returns {Record<string, string>}
 */
export function parseCookies(req) {
  const header = req.headers?.cookie;
  if (!header) return {};
  const cookies = {};
  const pairs = header.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

/**
 * Mengambil sesi yang sedang aktif dari permintaan.
 * @param {import('http').IncomingMessage} req
 * @returns {{ peran: 'guru' | 'pengawas', exp: number } | null}
 */
export function getSession(req) {
  const cookies = parseCookies(req);
  const token = cookies[COOKIE_NAME];
  if (!token) return null;
  return verifySessionToken(token);
}

/**
 * Mendeteksi apakah permintaan berjalan di atas HTTPS (atau produksi Vercel).
 * @param {import('http').IncomingMessage} [req]
 * @returns {boolean}
 */
export function isHttpsRequest(req) {
  if (!req) return true;
  if (Boolean(process.env.VERCEL)) return true;
  const proto = req.headers?.['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.length > 0) {
    return proto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return Boolean(req.socket?.encrypted || req.secure);
}

/**
 * Menghasilkan header Set-Cookie untuk login sesi baru.
 * Atribut Secure dipasang otomatis jika koneksi HTTPS agar login di HTTP LAN sekolah tetap berfungsi.
 * @param {string} token
 * @param {import('http').IncomingMessage} [req]
 * @returns {string}
 */
export function buildSessionCookie(token, req) {
  const secureFlag = isHttpsRequest(req) ? ' Secure;' : '';
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly;${secureFlag} SameSite=Strict; Max-Age=${SESSION_DURATION_SECONDS}`;
}

/**
 * Menghasilkan header Set-Cookie untuk menghapus sesi (logout).
 * @param {import('http').IncomingMessage} [req]
 * @returns {string}
 */
export function buildLogoutCookie(req) {
  const secureFlag = isHttpsRequest(req) ? ' Secure;' : '';
  return `${COOKIE_NAME}=; Path=/; HttpOnly;${secureFlag} SameSite=Strict; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}
