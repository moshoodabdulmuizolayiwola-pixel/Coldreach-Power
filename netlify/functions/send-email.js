import { google } from 'googleapis';

export const handler = async (event, context) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' };
  }

  const { to, subject, body, access_token, refresh_token } = JSON.parse(event.body || '{}');

  if (!access_token && !refresh_token) {
    return { statusCode: 400, body: JSON.stringify({ error: 'Missing access_token or refresh_token' }) };
  }

  // 2. Setup OAuth2 client
  const clientId = process.env.CLIENT_ID || process.env.GOOGLE_CLIENT_ID || "677843590105-u5icvnvdbo5vvuvrfr06gl5a8utti468.apps.googleusercontent.com";
  const clientSecret = process.env.CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET;
  
  if (!clientId || !clientSecret) {
    return { statusCode: 500, body: JSON.stringify({ error: 'CLIENT_ID/GOOGLE_CLIENT_ID and CLIENT_SECRET/GOOGLE_CLIENT_SECRET must be set in environment variables.' }) };
  }
  const oauth2Client = new google.auth.OAuth2(
    clientId,
    clientSecret
  );

  oauth2Client.setCredentials({
    access_token,
    refresh_token,
  });

  let newAccessToken = null;
  oauth2Client.on('tokens', (tokens) => {
    if (tokens.access_token) {
      newAccessToken = tokens.access_token;
    }
  });

  // 3. Send email via Gmail API
  const gmail = google.gmail({ version: 'v1', auth: oauth2Client });

  const rawMessage = [
    `To: ${to}`,
    'Content-Type: text/html; charset=utf-8',
    'MIME-Version: 1.0',
    `Subject: ${subject}`,
    '',
    body
  ].join('\r\n');

  const encodedMessage = Buffer.from(rawMessage).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  try {
    await gmail.users.messages.send({
      userId: 'me',
      requestBody: {
        raw: encodedMessage,
      },
    });

    return { statusCode: 200, body: JSON.stringify({ success: true, newAccessToken }) };
  } catch (error) {
    console.error('Error sending email:', error);
    return { statusCode: 500, body: JSON.stringify({ error: error.message }) };
  }
};
