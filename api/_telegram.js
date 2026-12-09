// Shared helper for the API functions. Files starting with "_" are not exposed as routes by Vercel.

async function sendTelegram(text, replyMarkup) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    const err = new Error("Telegram is not configured");
    err.status = 503;
    throw err;
  }

  const payload = { chat_id: chatId, text, disable_web_page_preview: true };
  if (replyMarkup) payload.reply_markup = replyMarkup;

  const res = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!data.ok) {
    const err = new Error("Telegram rejected the message: " + data.description);
    err.status = 502;
    throw err;
  }
}

// Reject requests that don't come from this site's own pages.
function sameOrigin(req) {
  const origin = req.headers.origin || "";
  const host = req.headers["x-forwarded-host"] || req.headers.host || "";
  return !origin || origin.replace(/^https?:\/\//, "") === host;
}

function readBody(req) {
  let b = req.body;
  if (typeof b === "string") {
    try { b = JSON.parse(b); } catch (e) { b = {}; }
  }
  return b || {};
}

module.exports = { sendTelegram, sameOrigin, readBody };
