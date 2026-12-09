// Vercel serverless function: sends a Telegram alert for a successful Paystack payment
// (e-book purchase or Support tip).
//
// The browser only sends the payment reference. This function asks Paystack itself whether
// that payment really succeeded before alerting, so nobody can fake a "payment" alert.
//
// Needs, in Vercel → Settings → Environment Variables:
//   PAYSTACK_SECRET_KEY  the live secret key (sk_live_...) of the same Paystack account
//                        as the public key in index.html
//   TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID  (already used by /api/lead)

const { sendTelegram, sameOrigin, readBody } = require("./_telegram");

const alerted = new Set(); // best-effort de-duplication per instance

function naira(kobo) {
  const whole = Number(kobo) % 100 === 0;
  return "₦" + (Number(kobo) / 100).toLocaleString("en-NG", {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2
  });
}

function field(metadata, name) {
  const fields = (metadata && metadata.custom_fields) || [];
  const f = fields.find((x) => x.variable_name === name);
  return f && f.value && f.value !== "N/A" ? String(f.value) : "";
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  if (!sameOrigin(req)) return res.status(403).json({ ok: false, error: "Forbidden" });

  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) return res.status(503).json({ ok: false, error: "Paystack is not configured" });

  const reference = String(readBody(req).reference || "").trim();
  if (!/^[A-Za-z0-9_.=-]{4,100}$/.test(reference)) {
    return res.status(400).json({ ok: false, error: "Invalid reference" });
  }
  if (alerted.has(reference)) return res.status(200).json({ ok: true, duplicate: true });

  let tx;
  try {
    const verify = await fetch("https://api.paystack.co/transaction/verify/" + encodeURIComponent(reference), {
      headers: { Authorization: "Bearer " + secret }
    });
    const data = await verify.json().catch(() => ({}));
    if (verify.status === 401) {
      console.error("Paystack rejected PAYSTACK_SECRET_KEY:", data.message);
      return res.status(502).json({ ok: false, error: "Paystack rejected the secret key" });
    }
    if (!data.status) {
      return res.status(400).json({ ok: false, error: "Payment not found", detail: data.message || "" });
    }
    tx = data.data;
  } catch (err) {
    console.error("Paystack verify failed:", err);
    return res.status(502).json({ ok: false, error: "Could not reach Paystack" });
  }

  if (!tx || tx.status !== "success") {
    return res.status(400).json({ ok: false, error: "Payment not successful" });
  }

  const isEbook = reference.startsWith("ebook_");
  const name = field(tx.metadata, "name");
  const item = field(tx.metadata, "ebook");
  const lines = [
    isEbook ? "💰 New e-book sale" : "💛 New support payment",
    "",
    "Amount: " + naira(tx.amount) + (tx.currency && tx.currency !== "NGN" ? " " + tx.currency : "")
  ];
  if (item) lines.push("E-book: " + item);
  if (name) lines.push("Name: " + name);
  if (tx.customer && tx.customer.email) lines.push("Email: " + tx.customer.email);
  if (tx.channel) lines.push("Paid with: " + tx.channel);
  lines.push("Ref: " + reference);

  try {
    await sendTelegram(lines.join("\n"));
    alerted.add(reference);
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error(err.message);
    return res.status(err.status || 502).json({ ok: false, error: err.message });
  }
};
