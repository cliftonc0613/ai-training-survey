import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/supabaseClient';
import { checkRateLimit, RATE_LIMITS } from '@/lib/utils/rateLimit';
import { validateResumeToken, isTokenExpired } from '@/lib/utils/resume-token';
import type { QuizResponse, User } from '@/lib/types/database';

// Valid quiz IDs
const VALID_QUIZ_IDS = [
  'survey-30days',
  'survey-90days',
  'survey-180days',
  'survey-12months-final',
];

/**
 * Validates quiz response array structure
 */
function validateResponsesArray(responses: unknown): { valid: boolean; error?: string } {
  if (!Array.isArray(responses)) {
    return { valid: false, error: 'Responses must be an array' };
  }

  if (responses.length > 100) {
    return { valid: false, error: 'Too many responses' };
  }

  for (const response of responses) {
    if (typeof response !== 'object' || response === null) {
      return { valid: false, error: 'Each response must be an object' };
    }

    const resp = response as Record<string, unknown>;

    // Validate response has required fields
    if (!('questionId' in resp) || !('answer' in resp)) {
      return { valid: false, error: 'Each response must have questionId and answer' };
    }

    // Validate questionId is a string
    if (typeof resp.questionId !== 'string' || resp.questionId.length > 100) {
      return { valid: false, error: 'Invalid questionId format' };
    }

    // Validate answer is not excessively large (prevent DoS)
    const answerStr = JSON.stringify(resp.answer);
    if (answerStr.length > 10000) {
      return { valid: false, error: 'Answer too large' };
    }
  }

  return { valid: true };
}

/**
 * Authenticates user via resume token and returns user data
 */
async function authenticateUser(request: NextRequest): Promise<{ user: User | null; error?: string }> {
  const resumeToken = request.headers.get('x-resume-token');

  if (!resumeToken) {
    return { user: null, error: 'Authentication required' };
  }

  if (!validateResumeToken(resumeToken)) {
    return { user: null, error: 'Invalid session' };
  }

  if (isTokenExpired(resumeToken)) {
    return { user: null, error: 'Session expired' };
  }

  const { data, error } = await db.getUserByResumeToken(resumeToken);

  if (error || !data) {
    return { user: null, error: 'Invalid session' };
  }

  return { user: data as User };
}

export async function POST(request: NextRequest) {
  // Apply rate limiting
  const rateLimitResponse = checkRateLimit(request, RATE_LIMITS.quiz);
  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  try {
    // Authenticate user
    const { user, error: authError } = await authenticateUser(request);
    if (!user) {
      return NextResponse.json(
        { error: authError || 'Authentication required' },
        { status: 401 }
      );
    }

    const body = await request.json();
    const { quizId, responses, progress, completedAt } = body;

    // Validate required fields
    if (!quizId || !responses) {
      return NextResponse.json(
        { error: 'Missing required fields: quizId, responses' },
        { status: 400 }
      );
    }

    // Validate quiz ID
    if (!VALID_QUIZ_IDS.includes(quizId)) {
      return NextResponse.json(
        { error: 'Invalid quiz ID' },
        { status: 400 }
      );
    }

    // Validate responses array structure
    const responsesValidation = validateResponsesArray(responses);
    if (!responsesValidation.valid) {
      return NextResponse.json(
        { error: responsesValidation.error },
        { status: 400 }
      );
    }

    // Validate progress
    const validProgress = typeof progress === 'number' && progress >= 0 && progress <= 100
      ? progress
      : 0;

    const now = new Date().toISOString();
    const isComplete = validProgress === 100 || !!completedAt;

    // Create quiz response using authenticated user's ID (prevents IDOR)
    const { data, error } = await db.createQuizResponse({
      quiz_id: quizId,
      user_id: user.id, // Use authenticated user's ID, not from request body
      responses: responses,
      started_at: now,
      completed_at: isComplete ? (completedAt || now) : null,
      progress: validProgress,
      synced: true,
      created_at: now,
      updated_at: now,
    });

    if (error) {
      console.error('Error creating quiz response:', error);
      return NextResponse.json(
        { error: 'Failed to submit quiz' },
        { status: 500 }
      );
    }

    if (!data) {
      return NextResponse.json(
        { error: 'Failed to create quiz response' },
        { status: 500 }
      );
    }

    const quizResponse = data as QuizResponse;

    return NextResponse.json(
      {
        quizResponse: {
          id: quizResponse.id,
          quizId: quizResponse.quiz_id,
          userId: quizResponse.user_id,
          responses: quizResponse.responses,
          startedAt: quizResponse.started_at,
          completedAt: quizResponse.completed_at,
          progress: quizResponse.progress,
          synced: quizResponse.synced,
          createdAt: quizResponse.created_at,
          updatedAt: quizResponse.updated_at,
        },
        message: isComplete ? 'Quiz submitted successfully' : 'Progress saved',
      },
      { status: 201 }
    );
  } catch (error) {
    console.error('Unexpected error in POST /api/quiz:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  // Apply rate limiting
  const rateLimitResponse = checkRateLimit(request, RATE_LIMITS.api);
  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  try {
    const { searchParams } = new URL(request.url);
    const requestUserId = searchParams.get('userId');

    // If userId is provided, return user's quiz responses (requires authentication)
    if (requestUserId) {
      // Authenticate user
      const { user, error: authError } = await authenticateUser(request);
      if (!user) {
        return NextResponse.json(
          { error: authError || 'Authentication required' },
          { status: 401 }
        );
      }

      // IDOR protection: Only allow users to access their own responses
      if (user.id !== requestUserId) {
        return NextResponse.json(
          { error: 'Access denied' },
          { status: 403 }
        );
      }

      const { data, error } = await db.getQuizResponsesByUser(user.id);

      if (error) {
        console.error('Error fetching quiz responses:', error);
        return NextResponse.json(
          { error: 'Failed to fetch quiz responses' },
          { status: 500 }
        );
      }

      if (!data || data.length === 0) {
        return NextResponse.json(
          {
            quizResponses: [],
            count: 0,
          },
          { status: 200 }
        );
      }

      const quizResponses = data.map((response: QuizResponse) => ({
        id: response.id,
        quizId: response.quiz_id,
        userId: response.user_id,
        responses: response.responses,
        startedAt: response.started_at,
        completedAt: response.completed_at,
        progress: response.progress,
        synced: response.synced,
        createdAt: response.created_at,
        updatedAt: response.updated_at,
      }));

      return NextResponse.json(
        {
          quizResponses,
          count: quizResponses.length,
        },
        { status: 200 }
      );
    }

    // Otherwise, return list of available quizzes (public endpoint)
    const quizzes = [
      {
        id: 'survey-30days',
        title: '30-Day Follow-Up Survey',
        description: 'Track your progress 30 days after course completion',
        estimatedTime: '8 minutes',
        questionCount: 17,
      },
      {
        id: 'survey-90days',
        title: '90-Day Progress Check-In',
        description: 'Assess your career progress and job search status',
        estimatedTime: '12 minutes',
        questionCount: 29,
      },
      {
        id: 'survey-180days',
        title: '6-Month Impact Assessment',
        description: 'Measure long-term career progression and skill application',
        estimatedTime: '15 minutes',
        questionCount: 16,
      },
      {
        id: 'survey-12months-final',
        title: '12-Month Final Assessment',
        description: 'Comprehensive evaluation of your career transformation',
        estimatedTime: '10 minutes',
        questionCount: 21,
      },
    ];

    return NextResponse.json(
      {
        quizzes,
        count: quizzes.length,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('Unexpected error in GET /api/quiz:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  // Apply rate limiting
  const rateLimitResponse = checkRateLimit(request, RATE_LIMITS.quiz);
  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  try {
    // Authenticate user
    const { user, error: authError } = await authenticateUser(request);
    if (!user) {
      return NextResponse.json(
        { error: authError || 'Authentication required' },
        { status: 401 }
      );
    }

    const body = await request.json();
    const { id, responses, progress, completedAt } = body;

    if (!id) {
      return NextResponse.json(
        { error: 'Missing required field: id' },
        { status: 400 }
      );
    }

    // Verify the response exists and belongs to the authenticated user (IDOR protection)
    const { data: existingResponse, error: fetchError } = await db.getQuizResponse(id);

    if (fetchError || !existingResponse) {
      return NextResponse.json(
        { error: 'Quiz response not found' },
        { status: 404 }
      );
    }

    const existing = existingResponse as QuizResponse;

    // IDOR protection: Verify ownership
    if (existing.user_id !== user.id) {
      return NextResponse.json(
        { error: 'Access denied' },
        { status: 403 }
      );
    }

    // Validate responses if provided
    if (responses !== undefined) {
      const responsesValidation = validateResponsesArray(responses);
      if (!responsesValidation.valid) {
        return NextResponse.json(
          { error: responsesValidation.error },
          { status: 400 }
        );
      }
    }

    // Validate progress
    const validProgress = typeof progress === 'number' && progress >= 0 && progress <= 100
      ? progress
      : existing.progress;

    const now = new Date().toISOString();
    const isComplete = validProgress === 100 || !!completedAt;

    const { data, error } = await db.updateQuizResponse(id, {
      responses: responses ?? existing.responses,
      completed_at: isComplete ? (completedAt || now) : null,
      progress: validProgress,
      synced: true,
      updated_at: now,
    });

    if (error) {
      console.error('Error updating quiz response:', error);
      return NextResponse.json(
        { error: 'Failed to update quiz response' },
        { status: 500 }
      );
    }

    if (!data) {
      return NextResponse.json(
        { error: 'Failed to update quiz response' },
        { status: 500 }
      );
    }

    const updatedResponse = data as QuizResponse;

    return NextResponse.json(
      {
        quizResponse: {
          id: updatedResponse.id,
          quizId: updatedResponse.quiz_id,
          userId: updatedResponse.user_id,
          responses: updatedResponse.responses,
          startedAt: updatedResponse.started_at,
          completedAt: updatedResponse.completed_at,
          progress: updatedResponse.progress,
          synced: updatedResponse.synced,
          createdAt: updatedResponse.created_at,
          updatedAt: updatedResponse.updated_at,
        },
        message: isComplete ? 'Quiz updated and completed' : 'Progress updated',
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('Unexpected error in PUT /api/quiz:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
