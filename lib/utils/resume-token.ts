// Resume token generator for quiz session recovery
import crypto from 'crypto';

// Token expiration time in hours (30 days)
const TOKEN_EXPIRATION_HOURS = 24 * 30;

/**
 * Generates a cryptographically secure random string
 * Uses Node.js crypto module for server-side and Web Crypto API for client-side
 */
function generateSecureRandomString(length: number): string {
  const characters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const charactersLength = characters.length;

  // Server-side: Use Node.js crypto module
  if (typeof window === 'undefined') {
    const randomBytes = crypto.randomBytes(length);
    let result = '';
    for (let i = 0; i < length; i++) {
      result += characters.charAt(randomBytes[i] % charactersLength);
    }
    return result;
  }

  // Client-side: Use Web Crypto API
  if (typeof window !== 'undefined' && window.crypto && window.crypto.getRandomValues) {
    const randomValues = new Uint8Array(length);
    window.crypto.getRandomValues(randomValues);
    let result = '';
    for (let i = 0; i < length; i++) {
      result += characters.charAt(randomValues[i] % charactersLength);
    }
    return result;
  }

  // Should never reach here in modern environments
  throw new Error('No cryptographically secure random number generator available');
}

/**
 * Generates a unique resume token for user sessions
 * Format: TIMESTAMP-RANDOM (16+ chars random part for ~83 bits of entropy)
 * Example: LQXZ8G-AB12CD34XY98ZW76
 */
export function generateResumeToken(): string {
  const timestamp = Date.now().toString(36).toUpperCase();
  // Increased to 16 chars for better security (~83 bits entropy)
  const randomPart = generateSecureRandomString(16);
  return `${timestamp}-${randomPart}`;
}

/**
 * Validates a resume token format
 */
export function validateResumeToken(token: string): boolean {
  if (!token || typeof token !== 'string') {
    return false;
  }

  // Expected format: XXXXXXXX-XXXXXXXXXXXXXXXX (timestamp + 16 char random)
  // Also accept legacy format with 8 char random part
  const tokenRegex = /^[A-Z0-9]+-[A-Z0-9]{8,}$/;
  return tokenRegex.test(token) && token.length >= 16;
}

/**
 * Formats a resume token for display (adds spacing for readability)
 * Example: LQXZ8G-AB12CD34XY98ZW76 -> LQXZ-8GAB-12CD-34XY-98ZW-76
 */
export function formatResumeTokenForDisplay(token: string): string {
  if (!validateResumeToken(token)) {
    return token;
  }

  // Remove existing hyphens and add new ones every 4 characters
  const cleaned = token.replace(/-/g, '');
  const parts: string[] = [];

  for (let i = 0; i < cleaned.length; i += 4) {
    parts.push(cleaned.slice(i, i + 4));
  }

  return parts.join('-');
}

/**
 * Extracts timestamp from resume token
 */
export function getTokenTimestamp(token: string): Date | null {
  if (!validateResumeToken(token)) {
    return null;
  }

  try {
    const timestampPart = token.split('-')[0];
    const timestamp = parseInt(timestampPart, 36);
    const date = new Date(timestamp);

    // Validate the date is reasonable (not in the future, not before 2020)
    const now = new Date();
    const minDate = new Date('2020-01-01');

    if (date > now || date < minDate) {
      return null;
    }

    return date;
  } catch {
    return null;
  }
}

/**
 * Checks if a resume token has expired
 * Default expiration: 30 days
 */
export function isTokenExpired(
  token: string,
  expirationHours: number = TOKEN_EXPIRATION_HOURS
): boolean {
  const timestamp = getTokenTimestamp(token);
  if (!timestamp) {
    return true;
  }

  const now = new Date();
  const hoursSinceCreation = (now.getTime() - timestamp.getTime()) / (1000 * 60 * 60);

  return hoursSinceCreation > expirationHours;
}

/**
 * Gets the remaining validity time for a token in hours
 * Returns -1 if token is invalid or expired
 */
export function getTokenRemainingHours(
  token: string,
  expirationHours: number = TOKEN_EXPIRATION_HOURS
): number {
  const timestamp = getTokenTimestamp(token);
  if (!timestamp) {
    return -1;
  }

  const now = new Date();
  const hoursSinceCreation = (now.getTime() - timestamp.getTime()) / (1000 * 60 * 60);
  const remainingHours = expirationHours - hoursSinceCreation;

  return remainingHours > 0 ? Math.floor(remainingHours) : -1;
}
