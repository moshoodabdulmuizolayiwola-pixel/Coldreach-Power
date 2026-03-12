import { google } from "googleapis";

export const handler = async (event, context) => {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method Not Allowed" };
  }

  const { access_token, refresh_token } = JSON.parse(event.body || "{}");

  if (!access_token && !refresh_token) {
    return {
      statusCode: 400,
      body: JSON.stringify({ error: "Missing access_token or refresh_token" }),
    };
  }

  const clientId =
    process.env.CLIENT_ID ||
    process.env.GOOGLE_CLIENT_ID ||
    "677843590105-u5icvnvdbo5vvuvrfr06gl5a8utti468.apps.googleusercontent.com";
  const clientSecret =
    process.env.CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: "OAuth credentials not configured" }),
    };
  }

  const oauth2Client = new google.auth.OAuth2(clientId, clientSecret);
  oauth2Client.setCredentials({ access_token, refresh_token });

  let newAccessToken = null;
  oauth2Client.on("tokens", (tokens) => {
    if (tokens.access_token) {
      newAccessToken = tokens.access_token;
    }
  });

  const gmail = google.gmail({ version: "v1", auth: oauth2Client });

  try {
    const response = await gmail.users.messages.list({
      userId: "me",
      q: "is:unread",
      maxResults: 10,
    });

    const messages = response.data.messages || [];
    let replyCount = 0;
    let replyDetails = [];

    // Fetch details and mark them as read
    if (messages.length > 0) {
      const messageIds = messages.map((m) => m.id);
      
      for (const msg of messages) {
        try {
          const msgData = await gmail.users.messages.get({
            userId: "me",
            id: msg.id,
            format: "metadata",
            metadataHeaders: ["Subject", "From", "Date"]
          });
          
          const headers = msgData.data.payload?.headers || [];
          const subject = headers.find(h => h.name === "Subject")?.value || "No Subject";
          const from = headers.find(h => h.name === "From")?.value || "Unknown Sender";
          const date = headers.find(h => h.name === "Date")?.value || "";
          
          replyDetails.push({
            id: msg.id,
            subject,
            from,
            date,
            snippet: msgData.data.snippet || ""
          });
        } catch (e) {
          console.error("Failed to fetch message details", e);
        }
      }

      await gmail.users.messages.batchModify({
        userId: "me",
        requestBody: {
          ids: messageIds,
          removeLabelIds: ["UNREAD"],
        },
      });
      replyCount = messages.length;
    }

    return {
      statusCode: 200,
      body: JSON.stringify({
        success: true,
        replyCount,
        replies: replyDetails,
        newAccessToken,
      }),
    };
  } catch (error) {
    console.error("Error checking replies:", error);
    return { statusCode: 500, body: JSON.stringify({ error: error.message }) };
  }
};
