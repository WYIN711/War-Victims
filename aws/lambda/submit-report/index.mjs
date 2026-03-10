import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import { randomUUID } from 'node:crypto';

const client = new DynamoDBClient({});
const ddb = DynamoDBDocumentClient.from(client);
const TABLE_NAME = process.env.TABLE_NAME;

const VALID_REPORT_TYPES = ['correction', 'new_data', 'feedback'];
const VALID_CONFLICTS = ['gaza', 'russia-ukraine', 'iran', 'other'];

const corsHeaders = {
  'Access-Control-Allow-Origin': process.env.ALLOWED_ORIGIN || '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export async function handler(event) {
  // Handle CORS preflight
  if (event.requestContext?.http?.method === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders };
  }

  try {
    const body = JSON.parse(event.body || '{}');

    // Validate required fields
    const errors = [];
    if (!body.reportType || !VALID_REPORT_TYPES.includes(body.reportType)) {
      errors.push(`reportType must be one of: ${VALID_REPORT_TYPES.join(', ')}`);
    }
    if (!body.conflict || !VALID_CONFLICTS.includes(body.conflict)) {
      errors.push(`conflict must be one of: ${VALID_CONFLICTS.join(', ')}`);
    }
    if (!body.details || typeof body.details !== 'string' || body.details.trim().length < 10) {
      errors.push('details must be at least 10 characters');
    }
    if (body.details && body.details.length > 5000) {
      errors.push('details must not exceed 5000 characters');
    }
    if (body.sourceUrl && body.sourceUrl.length > 2048) {
      errors.push('sourceUrl must not exceed 2048 characters');
    }
    if (body.email && body.email.length > 320) {
      errors.push('email must not exceed 320 characters');
    }

    if (errors.length > 0) {
      return {
        statusCode: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: errors.join('; ') }),
      };
    }

    const ip =
      event.requestContext?.http?.sourceIp ||
      event.headers?.['x-forwarded-for']?.split(',')[0]?.trim() ||
      'unknown';

    const item = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      reportType: body.reportType,
      conflict: body.conflict,
      details: body.details.trim(),
      status: 'pending',
      ip,
    };

    if (body.victimName && typeof body.victimName === 'string' && body.victimName.trim()) {
      item.victimName = body.victimName.trim();
    }
    if (body.sourceUrl && typeof body.sourceUrl === 'string' && body.sourceUrl.trim()) {
      item.sourceUrl = body.sourceUrl.trim();
    }
    if (body.email && typeof body.email === 'string' && body.email.trim()) {
      item.email = body.email.trim();
    }

    await ddb.send(
      new PutCommand({
        TableName: TABLE_NAME,
        Item: item,
      })
    );

    return {
      statusCode: 201,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Report submitted', id: item.id }),
    };
  } catch (err) {
    console.error('Error processing report:', err);
    return {
      statusCode: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Internal server error' }),
    };
  }
}
