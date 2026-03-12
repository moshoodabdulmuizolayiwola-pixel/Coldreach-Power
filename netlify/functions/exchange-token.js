import { google } from 'googleapis';

export const handler = async (event, context) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' };
  }

  try {
    const { code, redirectUri } = JSON.parse(event.body || '{}');

    if (!code || !redirectUri) {
      return { statusCode: 400, body: JSON.stringify({ error: 'Missing code or redirectUri' }) };
    }

    const clientId = process.env.CLIENT_ID || process.env.GOOGLE_CLIENT_ID || "677843590105-u5icvnvdbo5vvuvrfr06gl5a8utti468.apps.googleusercontent.com";
    const clientSecret = process.env.CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET;

    if (!clientId || !clientSecret) {
      return { statusCode: 500, body: JSON.stringify({ error: 'OAuth credentials not configured' }) };
    }

    const client = new google.auth.OAuth2(
      clientId,
      clientSecret,
      redirectUri
    );

    const { tokens } = await client.getToken(code);
    client.setCredentials(tokens);

    const oauth2 = google.oauth2({ version: 'v2', auth: client });
    const userInfo = await oauth2.userinfo.get();
    const email = userInfo.data.email;

    if (!email) {
      return { statusCode: 400, body: JSON.stringify({ error: 'Failed to retrieve email' }) };
    }

    return {
      statusCode: 200,
      body: JSON.stringify({
        email,
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token || '',
        expires_in: tokens.expiry_date
      })
    };
  } catch (error) {
    console.error('Exchange token error:', error);
    return { statusCode: 500, body: JSON.stringify({ error: error.message }) };
  }
};
