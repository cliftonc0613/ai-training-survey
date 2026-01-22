import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/supabaseClient';
import { validateUserRegistration } from '@/lib/utils/validation';
import {
  generateResumeToken,
  validateResumeToken,
  isTokenExpired,
  getTokenRemainingHours,
} from '@/lib/utils/resume-token';
import { checkRateLimit, RATE_LIMITS } from '@/lib/utils/rateLimit';
import type { User } from '@/lib/types/database';

export async function POST(request: NextRequest) {
  // Apply rate limiting for registration
  const rateLimitResponse = checkRateLimit(request, RATE_LIMITS.registration);
  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  try {
    const body = await request.json();
    const { name, email, phone } = body;

    // Validate input
    const validation = validateUserRegistration({ name, email, phone });
    if (!validation.isValid) {
      return NextResponse.json(
        { error: 'Validation failed', details: validation.errors },
        { status: 400 }
      );
    }

    // Generate resume token
    const resumeToken = generateResumeToken();
    const now = new Date().toISOString();

    // Create user in database
    const { data, error } = await db.createUser({
      name: name.trim(),
      email: email.trim().toLowerCase(),
      phone: phone.trim(),
      resume_token: resumeToken,
      created_at: now,
      updated_at: now,
    });

    if (error) {
      console.error('Error creating user:', error);
      return NextResponse.json(
        { error: 'Failed to create user' },
        { status: 500 }
      );
    }

    if (!data) {
      return NextResponse.json(
        { error: 'Failed to create user' },
        { status: 500 }
      );
    }

    const userData = data as User;

    // Return user data with resume token
    return NextResponse.json(
      {
        user: {
          id: userData.id,
          name: userData.name,
          email: userData.email,
          phone: userData.phone,
          resumeToken: userData.resume_token,
          createdAt: userData.created_at,
          updatedAt: userData.updated_at,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    console.error('Unexpected error in POST /api/user:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  // Apply rate limiting - stricter for token lookups to prevent enumeration
  const rateLimitResponse = checkRateLimit(request, RATE_LIMITS.auth);
  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  try {
    const { searchParams } = new URL(request.url);
    const resumeToken = searchParams.get('resumeToken');

    if (!resumeToken) {
      return NextResponse.json(
        { error: 'Resume token is required' },
        { status: 400 }
      );
    }

    // Validate token format first (prevents unnecessary DB queries)
    if (!validateResumeToken(resumeToken)) {
      // Use generic error to prevent enumeration
      return NextResponse.json(
        { error: 'Invalid or expired session' },
        { status: 401 }
      );
    }

    // Check token expiration based on embedded timestamp
    if (isTokenExpired(resumeToken)) {
      return NextResponse.json(
        { error: 'Session has expired. Please register again.' },
        { status: 401 }
      );
    }

    // Get user by resume token
    const { data, error } = await db.getUserByResumeToken(resumeToken);

    if (error || !data) {
      // Use generic error to prevent token enumeration
      return NextResponse.json(
        { error: 'Invalid or expired session' },
        { status: 401 }
      );
    }

    const userData = data as User;

    // Calculate remaining session time
    const remainingHours = getTokenRemainingHours(resumeToken);

    // Return user data
    return NextResponse.json(
      {
        user: {
          id: userData.id,
          name: userData.name,
          email: userData.email,
          phone: userData.phone,
          resumeToken: userData.resume_token,
          createdAt: userData.created_at,
          updatedAt: userData.updated_at,
        },
        session: {
          remainingHours,
          expiresIn: remainingHours > 0 ? `${Math.floor(remainingHours / 24)} days` : 'expired',
        },
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('Unexpected error in GET /api/user:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
