import { NextRequest } from 'next/server';
import crypto from 'crypto';

// SECURITY: Credentials MUST be set via environment variables
// The application will refuse to authenticate if credentials are not configured
const ADMIN_USERNAME = process.env.ADMIN_USERNAME;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

/**
 * Constant-time string comparison to prevent timing attacks
 */
function secureCompare(a: string, b: string): boolean {
  if (a.length !== b.length) {
    // Compare against dummy to maintain constant time even on length mismatch
    crypto.timingSafeEqual(Buffer.from(a), Buffer.from(a));
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

export function checkAdminAuth(request: NextRequest): boolean {
  // SECURITY: Refuse authentication if credentials are not configured
  if (!ADMIN_USERNAME || !ADMIN_PASSWORD) {
    console.error('SECURITY ERROR: Admin credentials not configured. Set ADMIN_USERNAME and ADMIN_PASSWORD environment variables.');
    return false;
  }

  // Enforce minimum password requirements
  if (ADMIN_PASSWORD.length < 12) {
    console.error('SECURITY ERROR: Admin password must be at least 12 characters.');
    return false;
  }

  const authHeader = request.headers.get('authorization');

  if (!authHeader || !authHeader.startsWith('Basic ')) {
    return false;
  }

  try {
    const base64Credentials = authHeader.slice(6); // Remove 'Basic ' prefix
    const credentials = Buffer.from(base64Credentials, 'base64').toString('utf-8');
    const colonIndex = credentials.indexOf(':');

    if (colonIndex === -1) {
      return false;
    }

    const username = credentials.slice(0, colonIndex);
    const password = credentials.slice(colonIndex + 1);

    // Use constant-time comparison to prevent timing attacks
    const usernameMatch = secureCompare(username, ADMIN_USERNAME);
    const passwordMatch = secureCompare(password, ADMIN_PASSWORD);

    return usernameMatch && passwordMatch;
  } catch {
    return false;
  }
}

export function createAuthResponse() {
  return new Response('Authentication required', {
    status: 401,
    headers: {
      'WWW-Authenticate': 'Basic realm="Admin Area"',
    },
  });
}
