// Vercel serverless function: forwards Hire-me and Contact form submissions to Telegram.
//
// Needs two environment variables in Vercel (Project → Settings → Environment Variables):
//   TELEGRAM_BOT_TOKEN  the bot's token from @BotFather (keep it here, never in the HTML)
//   TELEGRAM_CHAT_ID    the chat the bot should post into (your own user id or a group id)
//
// The browser only ever talks to /api/lead, so the token is never exposed.

const LIMIT_WINDOW_MS = 15 * 60 * 1000;
const LIMIT_MAX = 5;
const hits = new Map(); // best-effort per-instance rate limit: ip -> [timestamps]

function rateLimited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < LIMIT_WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > LIMIT_MAX;
}

function clip(value, max) {
  return String(value == null ? "" : value).trim().slice(0, max);
}

// "0801 234 5678" / "+234 801..." -> "2348012345678" for a wa.me link
function waDigits(number) {
  let d = String(number || "").replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("0")) d = "234" + d.slice(1);
  return d.length >= 8 ? d : "";
}

function buildMessage(b) {
  const lines = [];
  if (b.source === "hire") {
    lines.push("💼 New hire request", "");
    lines.push("Project: " + (clip(b.project_type, 60) || "-"));
  } else {
    lines.push("✉️ New contact message", "");
    if (b.subject) lines.push("Subject: " + clip(b.subject, 150));
  }
  lines.push("Name: " + clip(b.name, 100));
  if (b.email) lines.push("Email: " + clip(b.email, 200));
  if (b.phone) lines.push("Phone: " + clip(b.phone, 40));
  if (b.whatsapp && b.whatsapp !== b.phone) lines.push("WhatsApp: " + clip(b.whatsapp, 40));
  if (b.reach_via) lines.push("Reach via: " + clip(b.reach_via, 60));
  lines.push("", clip(b.message, 3200));
  return lines.join("\n");
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  // Only accept submissions coming from this site's own pages.
  const origin = req.headers.origin || "";
  const host = req.headers["x-forwarded-host"] || req.headers.host || "";
  if (origin && origin.replace(/^https?:\/\//, "") !== host) {
    return res.status(403).json({ ok: false, error: "Forbidden" });
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    return res.status(503).json({ ok: false, error: "Telegram is not configured" });
  }

  let b = req.body;
  if (typeof b === "string") {
    try { b = JSON.parse(b); } catch (e) { b = {}; }
  }
  b = b || {};

  // Honeypot: bots fill the hidden "website" field. Pretend it worked.
  if (b.website) return res.status(200).json({ ok: true });

  if (!clip(b.name, 100) || !clip(b.message, 5000)) {
    return res.status(400).json({ ok: false, error: "Name and message are required" });
  }

  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  if (rateLimited(ip)) {
    return res.status(429).json({ ok: false, error: "Too many requests, try again later" });
  }

  const payload = {
    chat_id: chatId,
    text: buildMessage(b),
    disable_web_page_preview: true
  };
  const wa = waDigits(b.whatsapp || (String(b.reach_via || "").includes("WhatsApp") ? b.phone : ""));
  if (wa) {
    payload.reply_markup = { inline_keyboard: [[{ text: "💬 Open WhatsApp chat", url: "https://wa.me/" + wa }]] };
  }

  try {
    const tg = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await tg.json();
    if (!data.ok) {
      console.error("Telegram rejected the message:", data.description);
      return res.status(502).json({ ok: false, error: "Telegram rejected the message" });
    }
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("Telegram request failed:", err);
    return res.status(502).json({ ok: false, error: "Could not reach Telegram" });
  }
};
