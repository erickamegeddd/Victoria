// @ts-nocheck
import { useState, useEffect } from "react";
import { Table, Button, Popconfirm, Tag, Input, message, Modal, Drawer, Spin, Switch, Select } from "antd";
import { MailOutlined, EditOutlined, CheckCircleOutlined, ClockCircleOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { computeExpDate, parseExpDate } from "../utils/paymentDue";
import { supabase } from "../utils/supabase";
import { getUserFromLocalStorage } from "../utils/getUser";
import { nowET, toET } from "../utils/eastern";

const fmtMoney = (v) => "$" + Number(v || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const ME_FRESNO = "ebabea6f-2ab6-460d-a47e-362fb9e7d15a";
const ME_SYN = "c97162d5-d5c2-4c02-8068-d33cd6958567";
const emailList = (v) => String(v || "").split(/[,;\s]+/).filter(x => x.includes("@"));
const SUPABASE_URL = "https://vuqflofuzhybutkkzroa.supabase.co";
const ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZ1cWZsb2Z1emh5YnV0a2t6cm9hIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYwNDE3NTYsImV4cCI6MjEwMTYxNzc1Nn0.46kKCy_3cY7oKuONb9e2e18yKVNui3oSOzySK33fMFE";
const sbHeaders = { apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}` };

function buildEmailBody(isoName, amount, month, dueDate) {
  const monthLabel = dayjs(month).format("MMMM YYYY");
  const amt = (amount || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `Hi ${isoName},

This is an inquiry regarding your outstanding ${monthLabel} residual payment of $${amt}, which was due on ${dayjs(dueDate).format("MMMM D, YYYY")}.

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

const OutreachPage = () => {
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState({});
  // Key by record.id (payment ID) — each row is independent
  const [editingEmail, setEditingEmail] = useState({});
  const [pickedEmail, setPickedEmail] = useState({});
  const [draftIds, setDraftIds] = useState([]);
  const [dismissed, setDismissed] = useState([]);
  const [showDismissed, setShowDismissed] = useState(false);
  const DTAG = "[DISMISSED]";
  const removeTag = (n) => String(n || "").replace(DTAG, "");
  const addTag = (n) => { const m = /^(EXP:\d{4}-\d{2}-\d{2}\|)?(.*)$/s.exec(removeTag(n)); return (m[1] || "") + DTAG + m[2]; };
  const setDismissal = async (record, on) => {
    try {
      const r = await fetch(`${SUPABASE_URL}/rest/v1/iso_payments?id=eq.${record.id}`, {
        method: "PATCH",
        headers: { ...sbHeaders, "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify({ notes: on ? addTag(record.notes) : removeTag(record.notes) })
      });
      if (!r.ok) throw new Error("save failed");
      const nr = { ...record, notes: on ? addTag(record.notes) : removeTag(record.notes) };
      if (on) { setRecords(prev => prev.filter(x => x.id !== record.id)); setDismissed(prev => [...prev, nr]); }
      else { setDismissed(prev => prev.filter(x => x.id !== record.id)); setRecords(prev => [...prev, nr].sort((a, b) => (a.due_date || "").localeCompare(b.due_date || ""))); }
      message.success(on ? "Dismissed - won't be chased" : "Restored to Outreach");
    } catch (e) { message.error("Could not update"); }
  };
  // Selected recipients for a row (multi-select); defaults to the primary (first) address only
  const chosenEmails = (r) => { const l = emailList(r.iso_email); const p = (pickedEmail[r.id] || []).filter(e => l.includes(e)); return p.length ? p : (l[0] ? [l[0]] : []); };
  const chosenEmail = (r) => chosenEmails(r).join(", ");
  const [savingEmail, setSavingEmail] = useState(null);
  const [previewRecord, setPreviewRecord] = useState(null);
  const [editingBody, setEditingBody] = useState(null);
  const [filteredOutreach, setFilteredOutreach] = useState([]);
  const [historyRecord, setHistoryRecord] = useState(null);
  const [emailLogs, setEmailLogs] = useState([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [autoSendEnabled, setAutoSendEnabled] = useState(null);
  const [togglingAutoSend, setTogglingAutoSend] = useState(false);

  useEffect(() => { fetchOverdue(); fetchAutoSendState(); }, []);

  // Keep the list current: refetch when the tab regains focus and every 5 minutes
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") fetchOverdue(); };
    const t = setInterval(refresh, 5 * 60 * 1000);
    document.addEventListener("visibilitychange", refresh);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", refresh); };
  }, []);

  const fetchAutoSendState = async () => {
    try {
      const res = await fetch("/api/auto-send-toggle");
      const data = await res.json();
      setAutoSendEnabled(data.enabled !== false);
    } catch (_) {
      setAutoSendEnabled(true);
    }
  };

  const toggleAutoSend = async (checked) => {
    setTogglingAutoSend(true);
    try {
      const res = await fetch("/api/auto-send-toggle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: checked }),
      });
      const data = await res.json();
      if (data.ok) {
        setAutoSendEnabled(data.enabled);
        message.success(data.enabled ? "Auto-send enabled" : "Auto-send paused");
      } else {
        message.error("Failed to update auto-send setting");
      }
    } catch (_) {
      message.error("Failed to update auto-send setting");
    } finally {
      setTogglingAutoSend(false);
    }
  };

  const fetchEmailLogs = async (paymentId) => {
    setLogsLoading(true);
    try {
      const res = await fetch(
        `${SUPABASE_URL}/rest/v1/email_logs?payment_id=eq.${paymentId}&order=sent_at.desc&limit=50`,
        { headers: sbHeaders }
      );
      const data = await res.json();
      setEmailLogs(Array.isArray(data) ? data : []);
    } catch (e) {
      setEmailLogs([]);
    } finally {
      setLogsLoading(false);
    }
  };

  const [shortPaid, setShortPaid] = useState([]);
  const [shortDismissed, setShortDismissed] = useState([]);
  const [showShortDismissed, setShowShortDismissed] = useState(false);
  const [inlineKey, setInlineKey] = useState(null);
  const [inlineText, setInlineText] = useState("");
  const [inlineSaving, setInlineSaving] = useState(false);
  const shortUser = getUserFromLocalStorage();
  const canEditShort = shortUser?.role === "admin";
  const saveShortNote = async (r) => {
    const t = inlineText.trim();
    if (!t) return message.warning("Please enter an update");
    if (r.latest && t === (r.latest.note || "").trim()) { setInlineKey(null); return; }
    setInlineSaving(true);
    const { error } = r.latest
      ? await supabase.from("iso_updates").update({ note: t }).eq("id", r.latest.id)
      : await supabase.from("iso_updates").insert({ iso_id: r.iso_id, report_month: r.report_month, note: t, status: "Open", author: shortUser?.name || shortUser?.email || null });
    setInlineSaving(false);
    if (error) return message.error("Could not save: " + error.message);
    setInlineKey(null);
    fetchShortPaid();
  };
  const setShortDismissal = async (r, on) => {
    try {
      const resp = await fetch(`${SUPABASE_URL}/rest/v1/iso_payments?id=eq.${r.key}`, {
        method: "PATCH",
        headers: { ...sbHeaders, "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify({ notes: on ? addTag(r.notes) : removeTag(r.notes) })
      });
      if (!resp.ok) throw new Error("save failed");
      fetchShortPaid();
    } catch (_) { message.error("Could not " + (on ? "dismiss" : "restore")); }
  };
  // ISO-months where a payment was received but it is less than the residual total (deficit)
  const fetchShortPaid = async () => {
    try {
      const page = async (path) => { let out = [], from = 0; while (true) { const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}&limit=1000&offset=${from}`, { headers: sbHeaders }); const d = await r.json(); if (!Array.isArray(d)) break; out = out.concat(d); if (d.length < 1000) break; from += 1000; } return out; };
      const [pays, res, ups] = await Promise.all([
        page("iso_payments?select=id,iso_id,report_month,expected_amount,received_amount,payment_date,notes,isos!inner(name,email)&isos.status=eq.active&received_amount=not.is.null&report_month=gte.2026-01-01&order=id"),
        page("residuals?select=iso_id,report_month,paydiversenet&report_month=gte.2026-01-01&order=id"),
        page("iso_updates?select=id,iso_id,report_month,status,note,author,created_at&order=created_at.desc"),
      ]);
      const resMap = {}; res.forEach(r => { const k = r.iso_id + "|" + r.report_month; resMap[k] = (resMap[k] || 0) + (Number(r.paydiversenet) || 0); });
      const hasRes = new Set(res.map(r => r.iso_id + "|" + r.report_month));
      const latestUp = {}; ups.forEach(u => { const k = u.iso_id + "|" + u.report_month; if (!latestUp[k]) latestUp[k] = u; });
      // MerchantE Fresno + Synovous are one account: compare the combined total with the combined payments
      const meRecv = {}; pays.forEach(p => { if (p.iso_id === ME_FRESNO || p.iso_id === ME_SYN) meRecv[p.report_month] = (meRecv[p.report_month] || 0) + (Number(p.received_amount) || 0); });
      const out = [], outD = [];
      pays.forEach(p => {
        if (p.iso_id === ME_FRESNO) return;
        const k = p.iso_id + "|" + p.report_month;
        const isME = p.iso_id === ME_SYN;
        const expRaw = hasRes.has(k) || (isME && hasRes.has(ME_FRESNO + "|" + p.report_month)) ? (resMap[k] || 0) + (isME ? (resMap[ME_FRESNO + "|" + p.report_month] || 0) : 0) : (Number(p.expected_amount) || 0);
        const expected = Math.round(expRaw * 100) / 100;
        const received = Math.round((isME ? meRecv[p.report_month] : Number(p.received_amount) || 0) * 100) / 100;
        const deficit = Math.round((expected - received) * 100) / 100;
        if (deficit < 1 || latestUp[k]?.status === "Resolved") return;
        (String(p.notes || "").includes("[DISMISSED]") ? outD : out).push({ key: p.id, iso_id: p.iso_id, notes: p.notes, latest: latestUp[k] || null, iso_name: isME && hasRes.has(ME_FRESNO + "|" + p.report_month) ? "MerchantE (Synovous + Fresno)" : p.isos?.name, iso_email: p.isos?.email || "", report_month: p.report_month, due_date: parseExpDate(p.notes) || computeExpDate(p.isos?.name, p.report_month), expected, received, deficit, payment_date: p.payment_date, update: latestUp[k]?.status || null });
      });
      setShortPaid(out.sort((a, b) => b.deficit - a.deficit));
      setShortDismissed(outD.sort((a, b) => b.deficit - a.deficit));
    } catch (_) { setShortPaid([]); setShortDismissed([]); }
  };

  const fetchOverdue = async () => {
    setLoading(true);
    try {
      // Same source as the Payments page: every active ISO-month with residuals is tracked, so create any payment row that is missing
      try {
        const months = [0, 1, 2, 3].map(k => nowET().subtract(k, "month").startOf("month").format("YYYY-MM-DD"));
        const [isoR, resR, payR] = await Promise.all([
          fetch(`${SUPABASE_URL}/rest/v1/isos?select=id,name&status=eq.active&limit=500`, { headers: sbHeaders }).then(r => r.json()),
          fetch(`${SUPABASE_URL}/rest/v1/residuals?select=iso_id,report_month,paydiversenet&report_month=in.(${months.join(",")})&limit=10000`, { headers: sbHeaders }).then(r => r.json()),
          fetch(`${SUPABASE_URL}/rest/v1/iso_payments?select=iso_id,report_month&report_month=in.(${months.join(",")})&limit=5000`, { headers: sbHeaders }).then(r => r.json()),
        ]);
        if (Array.isArray(isoR) && Array.isArray(resR) && Array.isArray(payR)) {
          const names = {}; isoR.forEach(i => { names[i.id] = i.name; });
          const have = new Set(payR.map(p => `${p.iso_id}|${p.report_month}`));
          const tot = {};
          resR.forEach(r => { const k = `${r.iso_id}|${r.report_month}`; tot[k] = (tot[k] || 0) + (r.paydiversenet || 0); });
          const missing = Object.keys(tot).filter(k => tot[k] > 0.005 && !have.has(k)).map(k => {
            const [iso_id, report_month] = k.split("|");
            const exp = names[iso_id] && iso_id !== ME_FRESNO ? computeExpDate(names[iso_id], report_month) : null;
            return exp ? { iso_id, report_month, notes: `EXP:${exp}|`, status: "pending" } : null;
          }).filter(Boolean);
          if (missing.length) await supabase.from("iso_payments").insert(missing);
        }
      } catch (_) { /* list still loads from existing rows */ }
      const res = await fetch(
        `${SUPABASE_URL}/rest/v1/iso_payments?select=id,iso_id,report_month,expected_amount,received_amount,notes,status,email_sent,email_sent_at,isos!inner(id,name,email,notes)&isos.status=eq.active&received_amount=is.null&order=report_month.asc&limit=300`,
        { headers: sbHeaders }
      );
      const data = await res.json();
      if (!Array.isArray(data)) return;

      // Every ISO past its due date (1+ day) shows here, matching the Overdue badge on Payments; auto-send keeps its own 2-day grace
      const todayD = nowET().startOf("day");
      let overdue = data.map(p => {
        const due = parseExpDate(p.notes) || computeExpDate(p.isos?.name, p.report_month);
        return { p, due, days_past_due: due ? todayD.diff(dayjs(due), "day") : null };
      }).filter(x => x.due && x.days_past_due >= 1).map(({ p, due, days_past_due }) => {
        return { ...p, due_date: due, days_past_due, iso_name: p.isos?.name, iso_email: p.isos?.email || "", iso_phone: (/PHONE:([^|]*)/.exec(p.isos?.notes || "") || [])[1]?.trim() || "", payment_status: "overdue" };
      }).sort((a, b) => (a.due_date || "").localeCompare(b.due_date || ""));

      // MerchantE Fresno + Synovous are one account: paid if either side was paid, otherwise one merged row under Synovous
      let merged = overdue;
      const mePaid = new Set();
      if (overdue.some(p => p.iso_id === ME_FRESNO || p.iso_id === ME_SYN)) {
        try {
          const pr = await fetch(`${SUPABASE_URL}/rest/v1/iso_payments?select=report_month&received_amount=not.is.null&iso_id=in.(${ME_FRESNO},${ME_SYN})&limit=500`, { headers: sbHeaders });
          const pj = await pr.json();
          if (Array.isArray(pj)) pj.forEach(x => mePaid.add(x.report_month));
        } catch (_) { /* fall through, unmerged */ }
        merged = overdue.filter(p => !((p.iso_id === ME_FRESNO || p.iso_id === ME_SYN) && (mePaid.has(p.report_month) || p.iso_id === ME_FRESNO)))
          .map(p => p.iso_id === ME_SYN ? { ...p, iso_name: "MerchantE (Synovous + Fresno)" } : p);
      }
      const overdueAll = overdue;
      overdue = merged;
      // Fetch residuals to compute correct expected amounts (expected_amount is now null)
      let enriched = overdue;
      if (overdue.length > 0) {
        const isoIds = [...new Set([...overdue.map(p => p.iso_id), ...(overdue.some(p => p.iso_id === ME_SYN) ? [ME_FRESNO] : [])])].join(",");
        const resResp = await fetch(
          `${SUPABASE_URL}/rest/v1/residuals?select=iso_id,report_month,paydiversenet&iso_id=in.(${isoIds})&limit=10000`,
          { headers: sbHeaders }
        );
        const residuals = await resResp.json();
        const resMap = {};
        if (Array.isArray(residuals)) {
          residuals.forEach(r => {
            const key = `${r.iso_id}|${r.report_month}`;
            resMap[key] = (resMap[key] || 0) + (r.paydiversenet || 0);
          });
        }
        enriched = overdue.map(p => {
          const computedAmount = Math.round(((resMap[`${p.iso_id}|${p.report_month}`] || 0) + (p.iso_id === ME_SYN ? (resMap[`${ME_FRESNO}|${p.report_month}`] || 0) : 0)) * 100) / 100;
          const nm = p.iso_id === ME_SYN && !resMap[`${ME_FRESNO}|${p.report_month}`] ? "MerchantE Synovous" : p.iso_name;
          return { ...p, iso_name: nm, computed_amount: computedAmount, body: buildEmailBody(nm, computedAmount, p.report_month, p.due_date) };
        });
      }
      // Zero / negative amounts owe nothing, so they never appear on Outreach
      fetchShortPaid();
      const owed = enriched.filter(p => (p.computed_amount || 0) > 0.005 && !String(p.notes || "").includes("[No Report]"));
      setRecords(owed.filter(p => !String(p.notes || "").includes("[DISMISSED]")));
      setDismissed(owed.filter(p => String(p.notes || "").includes("[DISMISSED]")));
      try {
        const ids = owed.map(p => p.id);
        if (ids.length) {
          const dr = await fetch(`${SUPABASE_URL}/rest/v1/email_logs?select=payment_id&subject=like.${encodeURIComponent("[Draft]*")}&payment_id=in.(${ids.join(",")})&limit=2000`, { headers: sbHeaders });
          const dj = await dr.json();
          if (Array.isArray(dj)) setDraftIds([...new Set(dj.map(x => x.payment_id))]);
        }
      } catch (_) { /* tag falls back to "Sent" */ }
    } catch (e) {
      message.error("Failed to load overdue payments");
    } finally {
      setLoading(false);
    }
  };

  const saveEmail = async (recordId, isoId, email) => {
    setSavingEmail(recordId);
    try {
      await fetch(`${SUPABASE_URL}/rest/v1/isos?id=eq.${isoId}`, {
        method: "PATCH",
        headers: { ...sbHeaders, "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify({ email: email || null })
      });
      // Reset email_sent since the address changed (prior sends were to the old address)
      await fetch(`${SUPABASE_URL}/rest/v1/iso_payments?id=eq.${recordId}`, {
        method: "PATCH",
        headers: { ...sbHeaders, "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify({ email_sent: false, email_sent_at: null })
      });
      // Clear just this row's editing state
      setEditingEmail(prev => { const n = { ...prev }; delete n[recordId]; return n; });
      // Update local records — also reset email_sent status
      setRecords(prev => prev.map(r =>
        r.iso_id === isoId ? { ...r, iso_email: email, email_sent: false, email_sent_at: null } : r
      ));
      message.success("Email saved — status reset to Pending");
    } catch (e) {
      message.error("Failed to save email");
    } finally {
      setSavingEmail(null);
    }
  };

  const cancelEdit = (recordId) => {
    setEditingEmail(prev => { const n = { ...prev }; delete n[recordId]; return n; });
  };

  const sendEmail = async (record) => {
    const emailToUse = editingEmail[record.id] !== undefined ? emailList(editingEmail[record.id]).slice(0, 1).join(", ") : chosenEmail(record);
    if (!emailToUse) { message.error("Please add an email address first"); return; }
    setSending(prev => ({ ...prev, [record.id]: true }));
    try {
      const res = await fetch("/api/send-payment-reminder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          paymentId: record.id,
          isoName: record.iso_name,
          isoEmail: emailToUse,
          amount: record.computed_amount,
          month: record.report_month,
          dueDate: record.due_date,
          body: record.body
        })
      });
      const result = await res.json();
      if (result.ok) {
        message.success(`Draft saved in Gmail for ${emailToUse} — open Gmail to review and send`);
        setDraftIds(prev => [...prev, record.id]);
        setRecords(prev => prev.map(r =>
          r.id === record.id ? { ...r, email_sent: true, email_sent_at: new Date().toISOString() } : r
        ));
      } else {
        message.error(result.error || "Failed to save Gmail draft");
      }
    } catch (e) {
      message.error("Failed to save Gmail draft");
    } finally {
      setSending(prev => { const n = { ...prev }; delete n[record.id]; return n; });
    }
  };

  const columns = [
    {
      title: "ISO Name",
      dataIndex: "iso_name",
      width: 160,
      sorter: (a, b) => (a.iso_name || "").localeCompare(b.iso_name || ""),
      filters: [...new Set(records.map(r => r.iso_name).filter(Boolean))].sort().map(n => ({ text: n, value: n })),
      onFilter: (value, record) => record.iso_name === value,
      filterSearch: true,
      render: (v) => <span style={{ fontWeight: 600 }}>{v}</span>
    },
    {
      title: "Month",
      dataIndex: "report_month",
      width: 100,
      sorter: (a, b) => (a.report_month || "").localeCompare(b.report_month || ""),
      filters: [...new Set(records.map(r => r.report_month).filter(Boolean))].sort().map(m => ({ text: dayjs(m).format("MMM YYYY"), value: m })),
      onFilter: (value, record) => record.report_month === value,
      render: (v) => dayjs(v).format("MMM YYYY")
    },
    {
      title: "Amount Due",
      dataIndex: "computed_amount",
      width: 120,
      sorter: (a, b) => (a.computed_amount || 0) - (b.computed_amount || 0),
      render: (v) => <span style={{ color: "#dc2626", fontWeight: 600 }}>${(v || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
    },
    {
      title: "Due Date",
      dataIndex: "due_date",
      width: 110,
      sorter: (a, b) => (a.due_date || "").localeCompare(b.due_date || ""),
      render: (v) => <span style={{ color: "#f59e0b" }}>{dayjs(v).format("MMM D, YYYY")}</span>
    },
    {
      title: "Days Past Due",
      dataIndex: "days_past_due",
      width: 120,
      sorter: (a, b) => (a.days_past_due || 0) - (b.days_past_due || 0),
      defaultSortOrder: "descend",
      render: (v) => <span style={{ color: v >= 30 ? "#dc2626" : "#f59e0b", fontWeight: 600 }}>{v} {v === 1 ? "day" : "days"}</span>
    },
    {
      title: "Payment Status",
      dataIndex: "payment_status",
      width: 120,
            render: (v) => v === "overdue"
        ? <Tag color="error" style={{ fontWeight: 600 }}>OVERDUE</Tag>
        : <Tag color="orange" style={{ fontWeight: 600 }}>DUE SOON</Tag>
    },
    {
      title: "ISO Contact Email",
      dataIndex: "iso_email",
      width: 270,
      render: (_, record) => {
        const isEditing = editingEmail[record.id] !== undefined;
        const val = isEditing ? editingEmail[record.id] : (record.iso_email || "");
        return (
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            {!isEditing && emailList(record.iso_email).length > 0 && (
              <Select size="small" mode="multiple" maxTagCount="responsive" style={{ flex: 1, fontSize: 12, minWidth: 0 }} value={chosenEmails(record)}
                onChange={v => setPickedEmail(prev => ({ ...prev, [record.id]: v }))}
                options={emailList(record.iso_email).map((e, i) => ({ value: e, label: i === 0 ? e : `${e} (backup)` }))} />
            )}
            {!isEditing && emailList(record.iso_email).length > 0 && (
              <Button size="small" title="Edit emails (separate with commas, first is primary)" onClick={() => setEditingEmail(prev => ({ ...prev, [record.id]: record.iso_email || "" }))}>&#9998;</Button>
            )}
            {(isEditing || emailList(record.iso_email).length === 0) && <Input
              size="small"
              placeholder="Add email(s), comma separated..."
              value={val}
              onChange={e => setEditingEmail(prev => ({ ...prev, [record.id]: e.target.value }))}
              style={{ flex: 1, fontSize: 12 }}
            />}
            {isEditing && (
              <>
                <Button size="small" type="primary" loading={savingEmail === record.id}
                  onClick={() => saveEmail(record.id, record.iso_id, editingEmail[record.id])}>
                  Save
                </Button>
                <Button size="small" onClick={() => cancelEdit(record.id)}>
                  Cancel
                </Button>
              </>
            )}
          </div>
        );
      }
    },
    {
      title: "Phone",
      dataIndex: "iso_phone",
      width: 160,
      render: (v) => v ? <a href={`tel:${v.replace(/[^+\d]/g, "")}`} style={{ fontSize: 12, whiteSpace: "nowrap" }}>{v}</a> : <span style={{ color: "var(--muted-color)" }}>--</span>
    },
    {
      title: "Email Body",
      width: 140,
      render: (_, record) => (
        <Button size="small" icon={<MailOutlined />} onClick={() => { setPreviewRecord(record); setEditingBody(null); }}>
          Preview email
        </Button>
      )
    },
    {
      title: "Status",
      dataIndex: "email_sent",
      width: 120,
      sorter: (a, b) => (a.email_sent ? 1 : 0) - (b.email_sent ? 1 : 0),
      filters: [{ text: "Sent", value: "sent" }, { text: "Pending", value: "pending" }],
      onFilter: (value, record) => value === "sent" ? !!record.email_sent : !record.email_sent,
      render: (sent, record) => sent
        ? <Tag icon={<CheckCircleOutlined />} color={draftIds.includes(record.id) ? "processing" : "success"}>{draftIds.includes(record.id) ? "Drafted" : "Sent"} {record.email_sent_at ? dayjs(record.email_sent_at).format("MMM D") : ""}</Tag>
        : <Tag icon={<ClockCircleOutlined />} color="warning">Pending</Tag>
    },
    {
      title: "",
      width: 100,
      render: (_, record) => (
        <Popconfirm title="Dismiss this outreach?" description="It will stop showing here and auto-send will skip it. You can restore it later." okText="Dismiss" onConfirm={() => setDismissal(record, true)}>
          <Button size="small">Dismiss</Button>
        </Popconfirm>
      )
    },
  ];

  return (
    <>
      <div style={{ marginBottom: 16, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <h2 style={{ margin: 0 }}>Payment Outreach</h2>
          <p style={{ color: "#6f7280", margin: "4px 0 0", fontSize: 13 }}>
            {records.length} overdue — add emails and send reminders
            {dismissed.length > 0 && <> · <a onClick={() => setShowDismissed(true)}>{dismissed.length} dismissed</a></>}
          </p>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5, marginTop: 6, background: "#f0fdf4", border: "1px solid #86efac", borderRadius: 6, padding: "2px 10px", fontSize: 12, color: "#15803d", fontWeight: 600 }}>
            <MailOutlined style={{ fontSize: 11 }} /> Sending from: residuals@elmpayments.com
          </span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
            <Switch
              checked={autoSendEnabled === true}
              loading={autoSendEnabled === null || togglingAutoSend}
              onChange={toggleAutoSend}
              checkedChildren="Auto-Send ON"
              unCheckedChildren="Auto-Send OFF"
              style={autoSendEnabled === false ? { backgroundColor: "#ef4444" } : {}}
            />
            <span style={{ fontSize: 11, color: "#9ca3af" }}>
              {autoSendEnabled === true ? "Sends 2 days after due date (Sep 2026+)" : "Auto-send paused"}
            </span>
          </div>
          <Button onClick={fetchOverdue} size="small">Refresh</Button>
        </div>
      </div>

      <Table
        columns={columns}
        dataSource={records}
        rowKey="id"
        loading={loading}
        size="small"
        pagination={{ pageSize: 25, showSizeChanger: false }}
        scroll={{x:1000,y:'calc(100vh - 300px)'}}
        locale={{ emptyText: "No past-due payments — great!" }}
        onChange={(_,__,___,{currentDataSource})=>setFilteredOutreach(currentDataSource)}
        onRow={(record)=>({
          onClick:(e)=>{if(e.target.closest('button')||e.target.closest('input')||e.target.closest('.ant-select')||e.target.closest('.ant-select-dropdown'))return;setHistoryRecord(record);fetchEmailLogs(record.id);},
          style:{cursor:'pointer'}
        })}
        summary={()=>{
          const src = filteredOutreach.length ? filteredOutreach : records;
          const total = src.reduce((s,r)=>s+(r.computed_amount||0),0);
          return (
            <Table.Summary fixed>
              <Table.Summary.Row style={{background:'#0f2040',height:48}}>
                <Table.Summary.Cell index={0} colSpan={2}>
                  <span style={{color:'rgba(255,255,255,0.8)',fontWeight:700,fontSize:14,textTransform:'uppercase',letterSpacing:'1px'}}>Total — {src.length} rows</span>
                </Table.Summary.Cell>
                <Table.Summary.Cell index={2} align="right">
                  <span style={{color:'#fca5a5',fontWeight:900,fontSize:16}}>${total.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}</span>
                </Table.Summary.Cell>
                <Table.Summary.Cell index={3} colSpan={6} />
              </Table.Summary.Row>
            </Table.Summary>
          );
        }}
      />

      <div style={{ marginTop: 24 }}>
        <h3 style={{ margin: 0 }}>Paid short - payment received but deficit ({shortPaid.length})</h3>
        <p style={{ color: "#6f7280", margin: "4px 0 10px", fontSize: 13 }}>Payment was received but is less than the residual total. Deficit = expected minus received; differences under $1 (rounding) are ignored. Items drop off once the shortfall is made up or the item is closed on Summary / Updates.</p>
        <Table size="small" rowKey="key" dataSource={shortPaid} pagination={{ pageSize: 25, hideOnSinglePage: true, showSizeChanger: false }} scroll={{ x: "max-content" }} locale={{ emptyText: "No deficits" }}
          summary={(rows) => <Table.Summary.Row style={{ background: "#0f2040" }}><Table.Summary.Cell index={0} colSpan={4}><span style={{ color: "rgba(255,255,255,0.8)", fontWeight: 700 }}>TOTAL DEFICIT - {rows.length} rows</span></Table.Summary.Cell><Table.Summary.Cell index={4} align="right"><span style={{ color: "#fca5a5", fontWeight: 900 }}>{fmtMoney(rows.reduce((t, r) => t + r.deficit, 0))}</span></Table.Summary.Cell><Table.Summary.Cell index={5} colSpan={5} /></Table.Summary.Row>}
          columns={[
            { title: "ISO", dataIndex: "iso_name", sorter: (a, b) => a.iso_name.localeCompare(b.iso_name) },
            { title: "Month", dataIndex: "report_month", render: v => dayjs(v).format("MMM YYYY"), sorter: (a, b) => a.report_month.localeCompare(b.report_month) },
            { title: "Expected", dataIndex: "expected", align: "right", render: fmtMoney },
            { title: "Received", dataIndex: "received", align: "right", render: fmtMoney },
            { title: "Deficit", dataIndex: "deficit", align: "right", render: v => <span style={{ color: "#dc2626", fontWeight: 700 }}>{fmtMoney(v)}</span>, sorter: (a, b) => a.deficit - b.deficit, defaultSortOrder: "descend" },
            { title: "Payment Date", dataIndex: "payment_date", render: v => v ? dayjs(v).format("MMM D, YYYY") : <span style={{ color: "#9ca3af" }}>--</span> },
            { title: "Due Date", dataIndex: "due_date", render: v => v ? dayjs(v).format("MMM D, YYYY") : <span style={{ color: "#9ca3af" }}>--</span> },
            { title: "Status", dataIndex: "update", render: v => v ? <Tag>{v}</Tag> : <span style={{ color: "#9ca3af" }}>No update</span> },
            { title: "Notes", width: 260, onCell: () => ({ style: { textAlign: "left" } }), render: (_, r) => {
              if (canEditShort && inlineKey === r.key) return (
                <div>
                  <Input.TextArea autoFocus autoSize={{ minRows: 2, maxRows: 6 }} value={inlineText} onChange={e => setInlineText(e.target.value)} onKeyDown={e => { if (e.key === "Escape") setInlineKey(null); }} />
                  <div style={{ marginTop: 6, display: "flex", gap: 6 }}>
                    <Button size="small" type="primary" loading={inlineSaving} onClick={() => saveShortNote(r)}>Save</Button>
                    <Button size="small" onClick={() => setInlineKey(null)}>Cancel</Button>
                  </div>
                </div>
              );
              const body = r.latest ? (
                <div>
                  <div style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{r.latest.note}</div>
                  <div style={{ color: "#9ca3af", fontSize: 11 }}>{toET(r.latest.created_at).format("MMM D, YYYY")}{r.latest.author ? " - " + r.latest.author : ""}</div>
                </div>
              ) : <span style={{ color: "#9ca3af" }}>{canEditShort ? "Click to add a note" : "--"}</span>;
              return canEditShort ? <div onClick={() => { setInlineKey(r.key); setInlineText(r.latest?.note || ""); }} style={{ cursor: "text", minHeight: 22 }} title="Click to edit">{body}</div> : body;
            } },
            ...(canEditShort ? [{ title: "", width: 90, fixed: "right", render: (_, r) => (
              <Popconfirm title={"Dismiss " + r.iso_name + " " + dayjs(r.report_month).format("MMM YYYY") + "?"} okText="Dismiss" onConfirm={() => setShortDismissal(r, true)}>
                <Button size="small">Dismiss</Button>
              </Popconfirm>
            ) }] : []),
          ]} />
        {shortDismissed.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <a onClick={() => setShowShortDismissed(v => !v)} style={{ fontSize: 13 }}>{showShortDismissed ? "Hide" : "Show"} dismissed ({shortDismissed.length})</a>
            {showShortDismissed && (
              <Table size="small" style={{ marginTop: 6 }} rowKey="key" dataSource={shortDismissed} pagination={false}
                columns={[
                  { title: "ISO", dataIndex: "iso_name" },
                  { title: "Month", dataIndex: "report_month", render: v => dayjs(v).format("MMM YYYY") },
                  { title: "Deficit", dataIndex: "deficit", align: "right", render: fmtMoney },
                  { title: "", width: 80, render: (_, r) => canEditShort ? <Button size="small" onClick={() => setShortDismissal(r, false)}>Restore</Button> : null },
                ]} />
            )}
          </div>
        )}
      </div>

      <Modal
        open={!!previewRecord}
        title={`Email preview └ ${previewRecord?.iso_name} (${previewRecord?.report_month ? dayjs(previewRecord.report_month).format("MMM YYYY") : ""})`}
        onCancel={() => { setPreviewRecord(null); setEditingBody(null); }}
        footer={[
          <Button key="close" onClick={() => { setPreviewRecord(null); setEditingBody(null); }}>Close</Button>,
          <Button key="edit" icon={<EditOutlined />}
            onClick={() => setEditingBody(editingBody !== null ? null : (previewRecord?.body || ""))}>
            {editingBody !== null ? "Cancel edit" : "Edit email"}
          </Button>,
          <Popconfirm
            key="send"
            title="Save this reminder as a Gmail draft?"
            description={`Draft addressed to ${(previewRecord ? chosenEmail(previewRecord) : "") || "this ISO"}. Nothing is sent until you send it from Gmail.`}
            onConfirm={() => {
              const toSend = editingBody !== null ? { ...previewRecord, body: editingBody } : previewRecord;
              sendEmail(toSend);
              setPreviewRecord(null);
              setEditingBody(null);
            }}
            okText="Yes, Save Draft"
            disabled={!(previewRecord ? chosenEmail(previewRecord) : "")}
          >
            <Button type="primary" icon={<MailOutlined />} style={{ background: "#0f2040" }}
             disabled={!(previewRecord ? chosenEmail(previewRecord) : "")}>
              Save as Gmail Draft
            </Button>
          </Popconfirm>
        ]}
        width={620}
      >
        {editingBody !== null ? (
          <Input.TextArea
            value={editingBody}
            onChange={e => setEditingBody(e.target.value)}
            autoSize={{ minRows: 12, maxRows: 20 }}
            style={{ fontFamily: "inherit", fontSize: 13 }}
          />
        ) : (
          <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", fontSize: 13, background: "#f9fafb", padding: 16, borderRadius: 8, border: "1px solid #e5e7eb", maxHeight: 400, overflowY: "auto" }}>
            {previewRecord?.body}
          </pre>
        )}
      </Modal>
      <Modal open={showDismissed} title="Dismissed outreach" footer={null} onCancel={() => setShowDismissed(false)}>
        {dismissed.length === 0 ? "Nothing dismissed." : dismissed.map(r => (
          <div key={r.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 0", borderBottom: "1px solid #eee" }}>
            <span>{r.iso_name} - {dayjs(r.report_month).format("MMM YYYY")} - ${(r.computed_amount || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}</span>
            <Button size="small" onClick={() => setDismissal(r, false)}>Restore</Button>
          </div>
        ))}
      </Modal>
      <Drawer
        open={!!historyRecord}
        title={`Email History — ${historyRecord?.iso_name || ""}`}
        onClose={()=>{setHistoryRecord(null);setEmailLogs([]);}}
        width={780}
      >
        <p style={{color:"#6b7280",marginTop:0,fontSize:13}}>
          Emails sent for {historyRecord?.report_month ? dayjs(historyRecord.report_month).format("MMM YYYY") : ""} residuals
        </p>
        {logsLoading ? (
          <div style={{textAlign:"center",padding:40}}><Spin /></div>
        ) : emailLogs.length === 0 ? (
          <p style={{color:"#9ca3af",textAlign:"center",padding:40}}>No emails sent yet for this record.</p>
        ) : (
          <Table
            dataSource={emailLogs}
            rowKey="id"
            size="small"
            pagination={false}
            columns={[
              {title:"Sent At",dataIndex:"sent_at",width:200,render:(v)=>toET(v).format("MMM D, YYYY h:mm A")},
              {title:"Sent To",dataIndex:"to_email",width:240,render:(v)=><span style={{fontSize:12}}>{v}</span>},
              {title:"Sent From",dataIndex:"from_email",width:240,render:(v)=><span style={{fontSize:12,color:"#6b7280"}}>{v}</span>},
            ]}
          />
        )}
      </Drawer>
    </>
  );
};

export default OutreachPage;
