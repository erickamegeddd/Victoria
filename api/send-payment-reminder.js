// api/send-payment-reminder.js
// Handles manual send (POST), auto-send cron (GET ?action=cron), and toggle (GET/POST ?action=toggle)

const SUPABASE_URL = "https://vuqflofuzhybutkkzroa.supabase.co";
const ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZ1cWZsb2Z1emh5YnV0a2t6cm9hIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYwNDE3NTYsImV4cCI6MjEwMTYxNzc1Nn0.46kKCy_3cY7oKuONb9e2e18yKVNui3oSOzySK33fMFE";

import nodemailer from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer/index.js";
import { ImapFlow } from "imapflow";
import { requireCaller } from "./_auth.js";

const SIGNATURE_HTML = `<div style="margin-top:24px"><table cellpadding="0" cellspacing="0" border="0" style="font-size:medium;color:rgb(34,34,34);line-height:1.4;border-collapse:collapse"><tbody><tr valign="middle"><td width="130" style="width:130px;padding:0px 20px 0px 0px;text-align:center;vertical-align:middle"><img src="https://previews.dropbox.com/p/thumb/ADR1r4vCnNjfG6fK503kj2bHG8b7vGn7jqOmRKzDgu0bm8xER8W1M1_r1Vh0QOF0rZ1EVyDrO_TFGmB-YOF9KAONK6_gjz3MIIlls3Qt3oPbhGn6d0YctHAmKc2z2KL5VvjtcvEHR7174MjkTyllB3dc9Rtb48L7abU1H9NctIXLnyFzWt2-Cxe7vaQhOVa-FGmCcBlmTWqDbadZz3sHJ-jIouMzz8d8tFR_2fy-wSwIhQ/p.png" alt="Elm-Payments_Logo-Stacked_for-Email-Signature_White-Background.png" width="96" height="61"></td><td width="1" style="width:1px;background:rgb(66,75,82);font-size:0px;line-height:0"> </td><td style="padding:0px 0px 0px 20px;font-size:14px;vertical-align:middle;white-space:nowrap"><div style="font-size:18px;font-weight:bold;color:rgb(130,0,196);letter-spacing:0.2px">Ericka Meged</div><div style="font-size:13px;color:rgb(85,85,85);padding:2px 0px 9px">Elm Payments - <a href="https://elmpayments.com/" style="color:rgb(130,0,196);text-decoration:none" target="_blank">elmpayments.com</a></div><table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse"><tbody><tr><td style="padding:2px 12px 2px 0px;color:rgb(119,119,119)">Phone</td><td style="padding:2px 0px"><a href="tel:+17029305480" style="color:rgb(34,34,34);text-decoration:none" target="_blank">+1 702-930-5480</a></td></tr><tr><td style="padding:2px 12px 2px 0px;color:rgb(119,119,119)">Email</td><td style="padding:2px 0px"><a href="mailto:residuals@elmpayments.com" style="color:rgb(130,0,196);text-decoration:none" target="_blank">residuals@elmpayments.com</a></td></tr><tr><td style="padding:2px 12px 2px 0px;color:rgb(119,119,119)">Telegram</td><td style="padding:2px 0px"><a href="https://t.me/erickameged" style="color:rgb(130,0,196);text-decoration:none" target="_blank">erickameged</a></td></tr></tbody></table></td></tr></tbody></table></div>`;

function buildReminderHtml(body, amt) {
  // Everything after "\n--\n" is the old plain-text signature; the HTML signature (Ericka, residuals@elmpayments.com) replaces it.
  const msgOnly = body.split("\n--\n")[0].trim();
  const htmlBody = msgOnly
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\n/g, "<br>")
    .replace(`$${amt}`, `<strong>$${amt}</strong>`);
  return `<div style="font-family:'Trebuchet MS',Trebuchet,sans-serif;font-size:small;line-height:1.7;color:#333">
    <p style="margin:0 0 16px 0">${htmlBody}</p>
    ${SIGNATURE_HTML}
  </div>`;
}

function buildAutoBody(isoName, amount, reportMonth, dueDate) {
  const monthLabel = new Date(reportMonth.slice(0, 7) + "-01T12:00:00Z")
    .toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const amt = (amount || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const due = new Date(dueDate + "T12:00:00Z")
    .toLocaleString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  return `Hi ${isoName},

This is an inquiry regarding your outstanding ${monthLabel} residual payment of $${amt}, which was due on ${due}.

Please communicate the status of this payment as soon as possible.

Thank you for your prompt attention to this matter.

Best,
Ericka

--
Ericka Meged
Elm Payments - elmpayments.com
Phone +1 702-930-5480
Email residuals@elmpayments.com
Telegram erickameged`;
}

async function handleToggleGet(res) {
  const SVC = process.env.SUPABASE_SERVICE_KEY;
  const sbH = { apikey: SVC, Authorization: `Bearer ${SVC}` };
  try {
    const r = await fetch(
      `${SUPABASE_URL}/rest/v1/app_settings?key=eq.auto_send_enabled&select=value`,
      { headers: sbH }
    );
    if (!r.ok) return res.json({ enabled: true });
    const data = await r.json();
    const enabled = !Array.isArray(data) || data.length === 0 || data[0].value !== "false";
    return res.json({ enabled });
  } catch (_) {
    return res.json({ enabled: true });
  }
}

async function handleTogglePost(req, res) {
  const SVC = process.env.SUPABASE_SERVICE_KEY;
  const sbH = {
    apikey: SVC,
    Authorization: `Bearer ${SVC}`,
    "Content-Type": "application/json",
  };
  const { enabled } = req.body || {};
  const value = enabled === false ? "false" : "true";
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/app_settings`, {
      method: "POST",
      headers: { ...sbH, Prefer: "resolution=merge-duplicates" },
      body: JSON.stringify({ key: "auto_send_enabled", value }),
    });
    if (!r.ok) {
      const err = await r.text();
      return res.status(500).json({ ok: false, error: err });
    }
    return res.json({ ok: true, enabled: value === "true" });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}

// Days after month-end that each ISO pays. Keep in sync with src/utils/paymentDue.ts (PAYMENT_DUE_RULES).
const DUE_DAYS = {"Group ISO":0,"AltoPay":30,"Authorize.Net":5,"Expitrans":31,"Pepper Pay":13,"Total-Apps":13,"Finns":16,"CC Bill":15,"Maverick":15,"Simply Payment Group":17,"PayArc":17,"Mitigator":18,"Quantum":19,"GET":20,"MerchantE Fresno":22,"MerchantE Synovous":22,"Nexio":21,"Nuvei":20,"Vendara":20,"Worldpay":20,"Worldpay (Vantiv)":20,"Fraud Deflect":24,"The HiRisk Processor":27,"HiRisk":27,"Cardworks":25,"Celero":25,"Celero (Finical)":25,"SignaPay":25,"Payliance":29,"Taluspay":28,"NMI":29,"Coastal Pay":30,"First Direct Financial":30,"Merchant Industry":30,"Netevia":30,"Kurv (Payment Cloud)":30,"Seamless Chex":30,"RAC":35,"Card Insight":35,"E-Fitness Today":45,"Midmetrics":16,"MidMetrics":16,"Revitpay":40,"Seamless Chex Paynote":30,"Approvely":46,"USAG":45};

// Every ISO-month with a positive residual total needs a pending iso_payments row (with EXP:date|), or the Outreach
// page and auto-reminders never see it as overdue. Creates the missing ones for the last 4 report months.
async function ensurePendingPayments(sbH) {
  const ME_FRESNO = "ebabea6f-2ab6-460d-a47e-362fb9e7d15a"; // merged under Synovous
  const etToday = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date()); // Eastern calendar date
  const now = new Date(etToday + "T00:00:00Z");
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 4, 1)).toISOString().slice(0, 10);
  const get = async (p) => { const r = await fetch(`${SUPABASE_URL}/rest/v1/${p}`, { headers: sbH }); const j = await r.json(); return Array.isArray(j) ? j : []; };
  const [isos, pays, res] = await Promise.all([
    get("isos?select=id,name&status=eq.active&limit=500"),
    get(`iso_payments?select=iso_id,report_month&report_month=gte.${from}&limit=5000`),
    get(`residuals?select=iso_id,report_month,paydiversenet&report_month=gte.${from}&limit=50000`),
  ]);
  const have = new Set(pays.map((p) => p.iso_id + "|" + p.report_month));
  const totals = {};
  res.forEach((r) => { const k = r.iso_id + "|" + r.report_month; totals[k] = (totals[k] || 0) + (Number(r.paydiversenet) || 0); });
  const lc = Object.fromEntries(Object.entries(DUE_DAYS).map(([k, v]) => [k.toLowerCase(), v]));
  const toAdd = [];
  for (const iso of isos) {
    const days = lc[String(iso.name).toLowerCase()];
    if (days == null || iso.id === ME_FRESNO) continue;
    for (const [k, t] of Object.entries(totals)) {
      const [iid, month] = k.split("|");
      if (iid !== iso.id || have.has(k) || t <= 0.005) continue;
      const end = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0) + days * 86400000).toISOString().slice(0, 10);
      toAdd.push({ iso_id: iso.id, report_month: month, expected_amount: Math.round(t * 100) / 100, notes: `EXP:${end}|`, status: "pending" });
    }
  }
  if (toAdd.length) {
    await fetch(`${SUPABASE_URL}/rest/v1/iso_payments`, { method: "POST", headers: { ...sbH, Prefer: "return=minimal" }, body: JSON.stringify(toAdd) });
  }
  return toAdd.length;
}

async function handleCron(req, res) {
  // Auth check — Vercel sets Authorization: Bearer {CRON_SECRET} on cron calls
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const auth = req.headers["authorization"] || "";
    if (auth !== `Bearer ${cronSecret}`) {
      return res.status(401).json({ error: "Unauthorized" });
    }
  }

  const SVC = process.env.SUPABASE_SERVICE_KEY;
  const sbH = {
    apikey: SVC,
    Authorization: `Bearer ${SVC}`,
    "Content-Type": "application/json",
  };

  let created = 0;
  try { created = await ensurePendingPayments(sbH); } catch (_) { /* never block reminders */ }

  // Check if auto-send is enabled (default: enabled if table/row missing)
  try {
    const sr = await fetch(
      `${SUPABASE_URL}/rest/v1/app_settings?key=eq.auto_send_enabled&select=value`,
      { headers: sbH }
    );
    if (sr.ok) {
      const settings = await sr.json();
      if (Array.isArray(settings) && settings[0]?.value === "false") {
        return res.json({ ok: true, skipped: true, reason: "Auto-send is disabled", created_payment_rows: created });
      }
    }
  } catch (_) { /* table not yet created — treat as enabled */ }

  // Cutoff = today minus 2 days
  const cutoff = new Date(new Date(new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date()).slice(0, 10) + "T00:00:00Z").getTime() - 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10); // Eastern today minus 2 days

  // Fetch Sep 2026+ payments with no received amount
  const pr = await fetch(
    `${SUPABASE_URL}/rest/v1/iso_payments?select=id,iso_id,report_month,notes,email_sent,status,isos(id,name,email)&received_amount=is.null&report_month=gte.2026-01-01&limit=300`,
    { headers: sbH }
  );
  if (!pr.ok) return res.status(500).json({ ok: false, error: "Failed to fetch payments" });
  const payments = await pr.json();
  if (!Array.isArray(payments)) return res.status(500).json({ ok: false, error: "Unexpected response" });

  // MerchantE Fresno + Synovous are one account: Fresno rows never send; Synovous rows skip months where either side was paid
  const ME_FRESNO = "ebabea6f-2ab6-460d-a47e-362fb9e7d15a", ME_SYN = "c97162d5-d5c2-4c02-8068-d33cd6958567";
  const mePaid = new Set();
  try {
    const mr = await fetch(`${SUPABASE_URL}/rest/v1/iso_payments?select=report_month&received_amount=not.is.null&iso_id=in.(${ME_FRESNO},${ME_SYN})&limit=500`, { headers: sbH });
    const mj = await mr.json();
    if (Array.isArray(mj)) mj.forEach((x) => mePaid.add(x.report_month));
  } catch (_) { /* unmerged fallback */ }

  // Filter: overdue 2+ days, not already sent, has ISO email
  const eligible = payments.filter((p) => {
    if (p.iso_id === ME_FRESNO) return false;
    if (p.iso_id === ME_SYN && mePaid.has(p.report_month)) return false;
    if (p.email_sent || String(p.notes || "").includes("[DISMISSED]")) return false;
    if (!p.isos?.email) return false;
    const m = p.notes?.match(/^EXP:(\d{4}-\d{2}-\d{2})\|/);
    return m && m[1] <= cutoff;
  });

  if (eligible.length === 0) {
    return res.json({ ok: true, sent: 0, message: "Nothing to send" });
  }

  // Fetch residuals in batch
  const isoIds = [...new Set([...eligible.map((p) => p.iso_id), ...(eligible.some((p) => p.iso_id === ME_SYN) ? [ME_FRESNO] : [])])].join(",");
  const months = [...new Set(eligible.map((p) => p.report_month))].join(",");
  const rr = await fetch(
    `${SUPABASE_URL}/rest/v1/residuals?select=iso_id,report_month,paydiversenet&iso_id=in.(${isoIds})&report_month=in.(${months})&limit=5000`,
    { headers: sbH }
  );
  const residuals = rr.ok ? await rr.json() : [];
  const resMap = {};
  if (Array.isArray(residuals)) {
    residuals.forEach((r) => {
      const k = `${r.iso_id}|${r.report_month}`;
      resMap[k] = (resMap[k] || 0) + (r.paydiversenet || 0);
    });
  }

  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD },
  });

  const results = [];
  const errors = [];

  for (const p of eligible) {
    try {
      const dueDate = p.notes.match(/^EXP:(\d{4}-\d{2}-\d{2})\|/)[1];
      const amount = Math.round(((resMap[`${p.iso_id}|${p.report_month}`] || 0) + (p.iso_id === ME_SYN ? (resMap[`${ME_FRESNO}|${p.report_month}`] || 0) : 0)) * 100) / 100;
      if (amount <= 0) continue;

      const isoName = p.isos.name;
      const isoEmail = String(p.isos.email).split(/[,;\s]+/).filter((x) => x.includes("@"))[0]; // first = primary; others are backups
      if (!isoEmail) continue;
      const body = buildAutoBody(isoName, amount, p.report_month, dueDate);
      const monthLabel = new Date(p.report_month.slice(0, 7) + "-01T12:00:00Z")
        .toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
      const amt = amount.toLocaleString("en-US", { minimumFractionDigits: 2 });
      const subject = `Payment Reminder — ${isoName} Residuals ${monthLabel} ($${amt} past due)`;

      await transporter.sendMail({
        from: `PayDiverse Payments <${process.env.GMAIL_USER}>`,
        to: isoEmail,
        subject,
        text: body,
        html: buildReminderHtml(body, amt),
      });

      await fetch(`${SUPABASE_URL}/rest/v1/email_logs`, {
        method: "POST",
        headers: sbH,
        body: JSON.stringify({ payment_id: p.id, to_email: isoEmail, from_email: process.env.GMAIL_USER, subject }),
      });

      await fetch(`${SUPABASE_URL}/rest/v1/iso_payments?id=eq.${p.id}`, {
        method: "PATCH",
        headers: { ...sbH, Prefer: "return=minimal" },
        body: JSON.stringify({ email_sent: true, email_sent_at: new Date().toISOString() }),
      });

      results.push({ id: p.id, iso: isoName, email: isoEmail, amount });
    } catch (e) {
      errors.push({ id: p.id, error: e.message });
    }
  }

  return res.json({ ok: true, sent: results.length, results, errors });
}


// New-ticket notification — POST ?action=ticket {id}; content is read from the tickets table, never from the request
async function handleTicketNotify(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  const GMAIL_USER = process.env.GMAIL_USER;
  const GMAIL_PASS = process.env.GMAIL_APP_PASSWORD;
  if (!GMAIL_USER || !GMAIL_PASS) return res.status(500).json({ ok: false, error: "Gmail not configured" });
  const id = String(req.body?.id || "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ ok: false, error: "Invalid id" });
  const r = await fetch(`${SUPABASE_URL}/rest/v1/tickets?id=eq.${id}&select=*`, {
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}` }
  });
  const rows = await r.json().catch(() => []);
  const t = Array.isArray(rows) ? rows[0] : null;
  if (!t) return res.status(404).json({ ok: false, error: "Ticket not found" });
  if (Date.now() - new Date(t.created_at).getTime() > 10 * 60 * 1000) return res.status(409).json({ ok: false, error: "Ticket too old to notify" });
  const esc = v => String(v || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");
  try {
    const transporter = nodemailer.createTransport({ service: "gmail", auth: { user: GMAIL_USER, pass: GMAIL_PASS } });
    await transporter.sendMail({
      from: `Victoria Tickets <${GMAIL_USER}>`,
      to: "ericka@paydiverse.com",
      subject: `[Victoria Ticket #${t.ticket_no}] ${t.type} - ${t.page}: ${t.title}`,
      text: `${t.type} on ${t.page} (${t.priority})\nFrom: ${t.submitted_by}\n\n${t.title}\n\n${t.description}${Array.isArray(t.attachments) && t.attachments.length ? "\n\nAttachments:\n" + t.attachments.join("\n") : ""}\n\nhttps://paydiverse-victoria.vercel.app/home/tickets`,
      html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#222"><p><b>${esc(t.type)}</b> on <b>${esc(t.page)}</b> &middot; Priority: ${esc(t.priority)}<br>From: ${esc(t.submitted_by)}</p><h3 style="margin:8px 0">#${t.ticket_no} ${esc(t.title)}</h3><p>${esc(t.description)}</p>${(Array.isArray(t.attachments) ? t.attachments : []).map(u => /\.(mp4|webm|mov)(\?|$)/i.test(u) ? `<p>Video: <a href="${esc(u)}">${esc(u)}</a></p>` : `<p><a href="${esc(u)}"><img src="${esc(u)}" style="max-width:480px;border:1px solid #ddd;border-radius:6px"></a></p>`).join("")}<p><a href="https://paydiverse-victoria.vercel.app/home/tickets">Open in Victoria</a></p></div>`
    });
    return res.status(200).json({ ok: true });
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e && e.message || e) });
  }
}

// Ticket cleanup — POST ?action=ticket-cleanup {id}; deletes video attachments once a ticket is Done (verified in the DB, not trusted from the request)
async function handleTicketCleanup(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  const SVC = process.env.SUPABASE_SERVICE_KEY;
  if (!SVC) return res.status(500).json({ ok: false, error: "Service key not configured" });
  const id = String(req.body?.id || "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ ok: false, error: "Invalid id" });
  const H = { apikey: SVC, Authorization: `Bearer ${SVC}`, "Content-Type": "application/json" };
  const r = await fetch(`${SUPABASE_URL}/rest/v1/tickets?id=eq.${id}&select=id,status,attachments,response`, { headers: H });
  const rows = await r.json().catch(() => []);
  const t = Array.isArray(rows) ? rows[0] : null;
  if (!t) return res.status(404).json({ ok: false, error: "Ticket not found" });
  if (t.status !== "Done") return res.status(409).json({ ok: false, error: "Ticket is not Done" });
  const all = Array.isArray(t.attachments) ? t.attachments : [];
  const isVid = u => /\.(mp4|webm|mov)(\?|$)/i.test(u);
  const vids = all.filter(isVid);
  if (!vids.length) return res.status(200).json({ ok: true, removed: 0 });
  const prefix = `${SUPABASE_URL}/storage/v1/object/public/ticket-attachments/`;
  const names = vids.filter(u => u.startsWith(prefix)).map(u => decodeURIComponent(u.slice(prefix.length).split("?")[0]));
  if (names.length) {
    const d = await fetch(`${SUPABASE_URL}/storage/v1/object/ticket-attachments`, { method: "DELETE", headers: H, body: JSON.stringify({ prefixes: names }) });
    if (!d.ok) return res.status(500).json({ ok: false, error: "Storage delete failed" });
  }
  const note = `[${vids.length} video${vids.length > 1 ? "s" : ""} removed automatically when this ticket was marked Done]`;
  await fetch(`${SUPABASE_URL}/rest/v1/tickets?id=eq.${id}`, {
    method: "PATCH", headers: H,
    body: JSON.stringify({ attachments: all.filter(u => !isVid(u)), response: t.response ? `${t.response}\n${note}` : note })
  });
  return res.status(200).json({ ok: true, removed: names.length });
}

// ISO contacts — POST ?action=iso-contacts {iso_id, contacts:[{name,email,phone}]}. Admin login required.
// Replaces the ISO's contact lines in iso_contacts, then keeps isos.email (ordered, de-duplicated) and the
// PHONE:/CONTACT: tags in isos.notes in step with the first lines so Outreach and the cron keep working.
async function handleIsoContacts(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  const caller = await requireCaller(req, res);
  if (!caller) return;
  const SVC = process.env.SUPABASE_SERVICE_KEY;
  if (!SVC) return res.status(500).json({ ok: false, error: "Service key not configured" });
  const id = String(req.body?.iso_id || "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ ok: false, error: "Invalid ISO" });
  const raw = Array.isArray(req.body?.contacts) ? req.body.contacts : null;
  if (!raw || raw.length > 40) return res.status(400).json({ ok: false, error: "Invalid contacts" });
  const clean = (v) => String(v || "").replace(/\|/g, "/").replace(/\s+/g, " ").trim().slice(0, 200);
  const contacts = [];
  for (const c of raw) {
    const row = { name: clean(c?.name), email: clean(c?.email), phone: clean(c?.phone) };
    if (!row.name && !row.email && !row.phone) continue;
    if (row.email && !/^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(row.email)) return res.status(400).json({ ok: false, error: "Not a valid email: " + row.email });
    contacts.push(row);
  }
  const H = { apikey: SVC, Authorization: `Bearer ${SVC}`, "Content-Type": "application/json" };
  const cur = await fetch(`${SUPABASE_URL}/rest/v1/isos?id=eq.${id}&select=id,notes`, { headers: H });
  const isoRows = await cur.json().catch(() => []);
  const iso = Array.isArray(isoRows) ? isoRows[0] : null;
  if (!iso) return res.status(404).json({ ok: false, error: "ISO not found" });
  const oldR = await fetch(`${SUPABASE_URL}/rest/v1/iso_contacts?iso_id=eq.${id}&select=id`, { headers: H });
  const oldIds = ((await oldR.json().catch(() => [])) || []).map((x) => x.id);
  // Insert the new lines first, then remove the old ones, so a failure never leaves the ISO with no contacts
  if (contacts.length) {
    const ins = await fetch(`${SUPABASE_URL}/rest/v1/iso_contacts`, {
      method: "POST", headers: { ...H, Prefer: "return=minimal" },
      body: JSON.stringify(contacts.map((c, i) => ({ iso_id: id, ...c, sort_order: i })))
    });
    if (!ins.ok) return res.status(500).json({ ok: false, error: "Contacts were not saved" });
  }
  if (oldIds.length) {
    await fetch(`${SUPABASE_URL}/rest/v1/iso_contacts?id=in.(${oldIds.join(",")})`, { method: "DELETE", headers: H });
  }
  const seen = new Set();
  const emails = contacts.map((c) => c.email).filter((e) => e && !seen.has(e.toLowerCase()) && seen.add(e.toLowerCase()));
  const phone = (contacts.find((c) => c.phone) || {}).phone || "";
  const name = (contacts.find((c) => c.name) || {}).name || "";
  const rest = String(iso.notes || "").replace(/(PHONE|CONTACT):[^|]*\|?/g, "").replace(/^\|+/, "");
  let notes = rest && !rest.endsWith("|") ? rest + "|" : rest;
  if (phone) notes += "PHONE:" + phone + "|";
  if (name) notes += "CONTACT:" + name + "|";
  const r = await fetch(`${SUPABASE_URL}/rest/v1/isos?id=eq.${id}`, {
    method: "PATCH", headers: { ...H, Prefer: "return=representation" },
    body: JSON.stringify({ email: emails.join(", ") || null, notes: notes || null })
  });
  const out = await r.json().catch(() => []);
  if (!r.ok || !Array.isArray(out) || !out.length) return res.status(500).json({ ok: false, error: "ISO email was not updated" });
  return res.status(200).json({ ok: true, count: contacts.length, email: out[0].email });
}

// ISO source + portal link — POST ?action=iso-source {iso_id, source, url}. Admin login required.
// Signed-in users cannot UPDATE the isos table (RLS silently matches 0 rows), so the write is done here with the service key.
const ISO_SOURCES = ["Portal", "Portal - VPN", "Email", "Sheet", "Unknown/New"];
async function handleIsoSource(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  const caller = await requireCaller(req, res);
  if (!caller) return;
  const SVC = process.env.SUPABASE_SERVICE_KEY;
  if (!SVC) return res.status(500).json({ ok: false, error: "Service key not configured" });
  const id = String(req.body?.iso_id || "");
  const source = String(req.body?.source || "").trim();
  const url = String(req.body?.url || "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ ok: false, error: "Invalid ISO" });
  if (source && !ISO_SOURCES.includes(source)) return res.status(400).json({ ok: false, error: "Invalid source" });
  if (url && !/^https?:\/\//i.test(url)) return res.status(400).json({ ok: false, error: "Link must start with http:// or https://" });
  const H = { apikey: SVC, Authorization: `Bearer ${SVC}`, "Content-Type": "application/json" };
  const cur = await fetch(`${SUPABASE_URL}/rest/v1/isos?id=eq.${id}&select=id,notes`, { headers: H });
  const rows = await cur.json().catch(() => []);
  const iso = Array.isArray(rows) ? rows[0] : null;
  if (!iso) return res.status(404).json({ ok: false, error: "ISO not found" });
  const rest = String(iso.notes || "").replace(/SOURCE:[^|]*\|?/, "").trim();
  const notes = source ? "SOURCE:" + source + "|" + rest : rest;
  const r = await fetch(`${SUPABASE_URL}/rest/v1/isos?id=eq.${id}`, {
    method: "PATCH", headers: { ...H, Prefer: "return=representation" },
    body: JSON.stringify({ login_url: url || null, notes: notes || null })
  });
  const out = await r.json().catch(() => []);
  if (!r.ok || !Array.isArray(out) || !out.length) return res.status(500).json({ ok: false, error: "Source was not saved" });
  return res.status(200).json({ ok: true, notes: out[0].notes, login_url: out[0].login_url });
}

// Password reset email — POST ?action=password-reset {email}. Public; always answers success so it never reveals which emails exist.
// Uses a Supabase recovery token (single use, expires) emailed as a link to /reset-password; the page verifies it when the user submits.
async function handlePasswordReset(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  const SVC = process.env.SUPABASE_SERVICE_KEY;
  const SB = "https://vuqflofuzhybutkkzroa.supabase.co";
  const GMAIL_USER = process.env.GMAIL_USER, GMAIL_PASS = process.env.GMAIL_APP_PASSWORD;
  const email = String((req.body && req.body.email) || "").trim().toLowerCase();
  if (!SVC || !GMAIL_USER || !GMAIL_PASS) return res.status(500).json({ success: false, message: "Password reset is not configured" });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ success: false, message: "Enter a valid email" });
  const ok = () => res.status(200).json({ success: true, message: "If that email is registered, a reset link is on its way." });
  try {
    const h = { apikey: SVC, Authorization: `Bearer ${SVC}`, "Content-Type": "application/json" };
    // only generate a link for existing users (generate_link can create users)
    const ur = await fetch(`${SB}/auth/v1/admin/users?per_page=200`, { headers: h });
    const users = ((await ur.json()).users) || [];
    if (!users.some(u => (u.email || "").toLowerCase() === email)) return ok();
    const gr = await fetch(`${SB}/auth/v1/admin/generate_link`, { method: "POST", headers: h, body: JSON.stringify({ type: "recovery", email }) });
    const gl = await gr.json();
    const token = gl.hashed_token || (gl.properties && gl.properties.hashed_token);
    if (!token) return ok();
    const origin = ["https://victoria-ericka3.vercel.app", "https://victoria.vercel.app"].includes(req.headers.origin) ? req.headers.origin : "https://victoria-ericka3.vercel.app";
    const link = `${origin}/reset-password?token_hash=${encodeURIComponent(token)}`;
    const transporter = nodemailer.createTransport({ service: "gmail", auth: { user: GMAIL_USER, pass: GMAIL_PASS } });
    await transporter.sendMail({
      from: `Victoria <${GMAIL_USER}>`,
      to: email,
      subject: "Reset your Victoria password",
      html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#0f172a"><h2 style="margin-bottom:8px">Reset your password</h2><p>Click the button below to choose a new password for Victoria. This link works once and expires soon.</p><p style="margin:24px 0"><a href="${link}" style="background:#1d4ed8;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:bold">Choose a new password</a></p><p style="font-size:12px;color:#64748b">If you didn't ask for this, you can ignore this email.</p></div>`,
    });
    return ok();
  } catch (e) {
    return res.status(500).json({ success: false, message: "Could not send the reset email. Please try again." });
  }
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") return res.status(200).end();

  const action = req.query?.action;

  // Toggle state read/write — called via /api/auto-send-toggle rewrite
  if (action === "toggle") {
    if (req.method === "GET") return handleToggleGet(res);
    if (req.method === "POST") return handleTogglePost(req, res);
    return res.status(405).end();
  }

  if (action === "password-reset") return handlePasswordReset(req, res);
  if (action === "ticket") return handleTicketNotify(req, res);
  if (action === "ticket-cleanup") return handleTicketCleanup(req, res);
  if (action === "iso-source") return handleIsoSource(req, res);
  if (action === "iso-contacts") return handleIsoContacts(req, res);

  // Cron auto-send — called via /api/auto-reminders rewrite (Vercel cron uses GET)
  if (action === "cron" || (req.method === "GET" && !action)) {
    return handleCron(req, res);
  }

  // Manual send (existing behavior) — POST without action
  if (req.method !== "POST") return res.status(405).end();

  const GMAIL_USER = process.env.GMAIL_USER;
  const GMAIL_PASS = process.env.GMAIL_APP_PASSWORD;

  if (!GMAIL_USER || !GMAIL_PASS) {
    return res.status(500).json({ ok: false, error: "GMAIL_USER or GMAIL_APP_PASSWORD not configured in Vercel env vars" });
  }

  const { paymentId, isoName, isoEmail, amount, month, dueDate, body } = req.body || {};
  const toList = (Array.isArray(isoEmail) ? isoEmail : String(isoEmail || "").split(/[,;\s]+/)).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
  if (!paymentId || !toList.length || !body) {
    return res.status(400).json({ ok: false, error: "Missing required fields" });
  }

  const monthLabel = new Date(month.slice(0, 7) + "-01T00:00:00Z").toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const amt = (amount || 0).toLocaleString("en-US", { minimumFractionDigits: 2 });
  const subject = `Payment Reminder — ${isoName} Residuals ${monthLabel} ($${amt} past due)`;
  const toStr = toList.join(", ");

  try {
    // The message is saved as a Gmail DRAFT (IMAP APPEND to Drafts) - it is never sent from here.
    // HTML = flowing text + Ericka signature (shared with the auto-send path).
    const html = buildReminderHtml(body, amt);

    const raw = await new MailComposer({
      from: `PayDiverse Payments <${GMAIL_USER}>`,
      to: toStr,
      subject,
      text: body,
      html,
      date: new Date(),
    }).compile().build();

    const imap = new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: { user: GMAIL_USER, pass: GMAIL_PASS }, logger: false });
    imap.on("error", () => {});
    await imap.connect();
    try {
      const boxes = await imap.list();
      const drafts = boxes.find((b) => b.specialUse === "\\Drafts")?.path || "[Gmail]/Drafts";
      await imap.append(drafts, raw, ["\\Draft"]);
    } finally {
      await imap.logout().catch(() => {});
    }

    await fetch(`${SUPABASE_URL}/rest/v1/email_logs`, {
      method: "POST",
      headers: {
        apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}`,
        "Content-Type": "application/json", Prefer: "return=minimal"
      },
      body: JSON.stringify({
        payment_id: paymentId,
        to_email: toStr,
        from_email: GMAIL_USER,
        subject: `[Draft] ${subject}`
      })
    });

    await fetch(`${SUPABASE_URL}/rest/v1/iso_payments?id=eq.${paymentId}`, {
      method: "PATCH",
      headers: {
        apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}`,
        "Content-Type": "application/json", Prefer: "return=minimal"
      },
      body: JSON.stringify({ email_sent: true, email_sent_at: new Date().toISOString() })
    });

    return res.json({ ok: true });

  } catch (err) {
    console.error("send-payment-reminder error:", err);
    return res.status(500).json({ ok: false, error: err.message });
  }
}

