// @ts-nocheck
import { useEffect, useMemo, useState } from "react";
import { Card, Select, DatePicker, Table, Tag, Typography, Button, Modal, Input, Space, Empty, Statistic, Tabs, Popconfirm, Tooltip, message } from "antd";
import { LeftOutlined, RightOutlined, FileTextOutlined, EditOutlined, CheckOutlined, CheckCircleFilled, ClockCircleOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { useLatestMonth } from "../utils/latestMonth";
import { supabase } from "../utils/supabase";
import { getUserFromLocalStorage } from "../utils/getUser";
import { computeExpDate, parseExpDate } from "../utils/paymentDue";
import { nowET, toET } from "../utils/eastern";
import { isoStartedBy } from "../utils/isoSources";
const { Title, Text } = Typography;

const STATUSES = ["Open", "In Progress", "Resolved"];
const STATUS_COLOR = { "Open": "blue", "In Progress": "gold", "Resolved": "green" };
const fmt = (n) => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const monthOptions = () => {
  const out = [];
  let d = nowET().startOf("month");
  const start = dayjs("2026-01-01");
  while (!d.isBefore(start)) { out.push({ value: d.format("YYYY-MM-01"), label: d.format("MMMM YYYY") }); d = d.subtract(1, "month"); }
  return out;
};

const SummaryUpdatesPage = () => {
  const user = getUserFromLocalStorage();
  const canEdit = user?.role === "admin";
  const LATEST_MONTH = useLatestMonth();
  const [month, setMonth] = useState(LATEST_MONTH);
  useEffect(() => { setMonth(LATEST_MONTH); }, [LATEST_MONTH]);
  const [isos, setIsos] = useState([]);
  const [residuals, setResiduals] = useState([]);
  const [payments, setPayments] = useState([]);
  const [updates, setUpdates] = useState([]);
  const [setupNeeded, setSetupNeeded] = useState(false);
  const [lastChanged, setLastChanged] = useState(null);
  const [loading, setLoading] = useState(true);
  const [editIso, setEditIso] = useState(null);
  const [noteText, setNoteText] = useState("");
  const [noteStatus, setNoteStatus] = useState("Open");
  const [saving, setSaving] = useState(false);
  const [inlineIso, setInlineIso] = useState(null);
  const [inlineText, setInlineText] = useState("");

  const load = async () => {
    setLoading(true);
    const [i, p, u] = await Promise.all([
      supabase.from("isos").select("id,name,status,notes").order("name"),
      supabase.from("iso_payments").select("iso_id,expected_amount,received_amount,updated_at,notes").eq("report_month", month),
      supabase.from("iso_updates").select("*").eq("report_month", month).order("created_at", { ascending: false }),
    ]);
    // residuals can exceed the 1000-row API cap, so page through them
    let res = [], from = 0;
    while (true) {
      const { data } = await supabase.from("residuals").select("iso_id,paydiversenet,created_at,isos!inner(status)").eq("report_month", month).range(from, from + 999);
      if (!data) break;
      res = res.concat(data);
      if (data.length < 1000) break;
      from += 1000;
    }
    const [lp, lu, lr] = await Promise.all([
      supabase.from("iso_payments").select("updated_at").order("updated_at", { ascending: false }).limit(1),
      supabase.from("iso_updates").select("created_at").order("created_at", { ascending: false }).limit(1),
      supabase.from("residuals").select("created_at").order("created_at", { ascending: false }).limit(1),
    ]);
    const stamps = [lp.data?.[0]?.updated_at, lu.data?.[0]?.created_at, lr.data?.[0]?.created_at].filter(Boolean).sort();
    setLastChanged(stamps.length ? dayjs(stamps[stamps.length - 1]).format("MMM D, YYYY h:mm A") : null);
    setIsos(i.data || []);
    setPayments(p.data || []);
    setResiduals(res);
    if (u.error) { setSetupNeeded(true); setUpdates([]); } else { setSetupNeeded(false); setUpdates(u.data || []); }
    setLoading(false);
  };
  const [tab, setTab] = useState("monthly");
  const [allData, setAllData] = useState(null);
  const loadAll = async () => {
    const page = async (q) => { let out = [], from = 0; while (true) { const { data } = await q().range(from, from + 999); if (!data) break; out = out.concat(data); if (data.length < 1000) break; from += 1000; } return out; };
    const [res, pays, ups] = await Promise.all([
      page(() => supabase.from("residuals").select("iso_id,paydiversenet,created_at,report_month,isos!inner(status)").order("id")),
      page(() => supabase.from("iso_payments").select("iso_id,expected_amount,received_amount,report_month,notes").order("id")),
      page(() => supabase.from("iso_updates").select("*").order("created_at", { ascending: false })),
    ]);
    setAllData({ res, pays, ups });
  };
  const refresh = () => { load(); if (allData) loadAll(); };
  useEffect(() => { load(); }, [month]);
  useEffect(() => { if (tab === "overall") loadAll(); }, [tab]);

  // Same expected / received / status logic as the Payments page
  // MerchantE Fresno + Synovous are paid together in one deposit, so they are tracked as a single combined row (same as the Payments page)
  const mergeMerchantE = (isoList, residuals, payments, updates) => {
    const f = isoList.find(i => i.name === "MerchantE Fresno"), sy = isoList.find(i => i.name === "MerchantE Synovous");
    const fHas = !!f && (residuals.some(r => r.iso_id === f.id && Math.abs(Number(r.paydiversenet) || 0) > 0.005) || payments.some(p => p.iso_id === f.id && ((Number(p.expected_amount) || 0) !== 0 || (Number(p.received_amount) || 0) !== 0)));
    if (!f || !sy || !fHas) return { isoList, residuals, payments, updates };
    const toSy = (x) => x.iso_id === f.id ? { ...x, iso_id: sy.id } : x;
    const fp = payments.filter(p => p.iso_id === f.id), sp = payments.filter(p => p.iso_id === sy.id), both = [...sp, ...fp];
    const host = both.find(p => p.received_amount != null) || both.find(p => parseExpDate(p.notes)) || both[0];
    const got = both.filter(p => p.received_amount != null);
    const merged = host ? [{ ...host, iso_id: sy.id, received_amount: got.length ? got.reduce((t, p) => t + Number(p.received_amount), 0) : null }] : [];
    return {
      isoList: isoList.filter(i => i.id !== f.id).map(i => i.id === sy.id ? { ...i, rawName: i.name, name: "MerchantE (Synovous + Fresno)" } : i),
      residuals: residuals.map(toSy),
      payments: [...payments.filter(p => p.iso_id !== f.id && p.iso_id !== sy.id), ...merged],
      updates: updates.map(toSy),
    };
  };
  const computeRows = (isoList0, residuals0, payments0, updates0, mon, firstMap) => {
    const { isoList, residuals, payments, updates } = mergeMerchantE(isoList0, residuals0, payments0, updates0);
    const resMap = {};
    const resFirst = {};
    residuals.forEach(r => { resMap[r.iso_id] = (resMap[r.iso_id] || 0) + (Number(r.paydiversenet) || 0); if (!resFirst[r.iso_id] || r.created_at < resFirst[r.iso_id]) resFirst[r.iso_id] = r.created_at; });
    const payMap = {};
    payments.forEach(p => { payMap[p.iso_id] = p; });
    const upMap = {};
    updates.forEach(u => { (upMap[u.iso_id] = upMap[u.iso_id] || []).push(u); });
    const hasVal = (id) => residuals.some(r => r.iso_id === id && Math.abs(Number(r.paydiversenet) || 0) > 0.005) || payments.some(p => p.iso_id === id && ((Number(p.expected_amount) || 0) !== 0 || (Number(p.received_amount) || 0) !== 0));
    // Archived (inactive) ISOs only appear in months where they have values
    return isoList.filter(iso => ((iso.status === "active" && isoStartedBy(iso, mon)) || hasVal(iso.id)) && (!firstMap || mon >= (firstMap[iso.id] || LATEST_MONTH))).map(iso => {
      const p = payMap[iso.id];
      const expected = p?.notes?.includes("[DISMISSED]") ? 0 : iso.id in resMap ? resMap[iso.id] : (p?.expected_amount ?? null);
      const received = p?.received_amount ?? null;
      let status;
      if (received == null) status = expected == null ? "no_report" : "pending";
      else if (expected == null) status = "received";
      else { const d = received - expected; status = Math.abs(d) < 0.01 ? "paid" : d < 0 ? "short_paid" : "overpaid"; }
      // Confirmed no report (tagged on Payments) or nothing owed (zero/negative): show $0.00 instead of a blank so it is not mistaken for missing data
      const tagged = !!p?.notes && p.notes.includes("[No Report]");
      const zeroRes = received == null && expected == null && tagged;
      const zeroPay = received == null && (tagged || (expected != null && expected <= 0.005));
      const history = upMap[iso.id] || [];
      const latest = history[0] || null;
      const reportIn = expected != null;
      // A PAID ISO whose first note was logged before its report was uploaded stays in the "no reports yet" list (with a green check) until closed; an unpaid one moves to pending payment once its report is in
      const oldest = history.length ? history[history.length - 1] : null;
      const fromNoReport = !!oldest && reportIn && (!resFirst[iso.id] || oldest.created_at < resFirst[iso.id]);
      const storedDue = parseExpDate(p?.notes);
      const dueDate = storedDue || computeExpDate(iso.rawName || iso.name, mon);
      return { dueDate, dueEst: !storedDue, isoId: iso.id, rkey: iso.id + "|" + mon, month: mon, name: iso.name, expected, received, zeroRes, zeroPay, status, history, latest, reportIn, fromNoReport, noRes: !(iso.id in resMap), closed: latest?.status === "Resolved" };
    });
  };
  const rows = useMemo(() => computeRows(isos, residuals, payments, updates, month), [isos, residuals, payments, updates, month]);

  // Rows stay listed until closed; expected / received / status update by themselves as reports and payments arrive
  const deriveLists = (rows) => {
    const noReport = rows.filter(r => !r.closed && (r.status === "no_report" || (r.fromNoReport && r.received != null) || (r.noRes && r.received != null)));
    const noReportIds = new Set(noReport.map(r => r.rkey));
    const pending = rows.filter(r => !r.closed && !noReportIds.has(r.rkey) && (((r.status === "pending" && r.expected > 0.005) || r.status === "short_paid") || (r.history.length && r.expected != null && r.received != null)))
      .map(r => ({ ...r, owed: r.status === "short_paid" ? r.expected - r.received : (r.status === "pending" ? r.expected : 0) }));
    const inLists = new Set([...pending, ...noReport].map(r => r.rkey));
    const resolved = rows.filter(r => r.history.length && !inLists.has(r.rkey));
    return { noReport, pending, resolved };
  };
  const { noReport, pending, resolved } = deriveLists(rows);
  const totalPending = pending.reduce((s, r) => s + r.owed, 0);
  const pendingCount = pending.filter(r => r.owed > 0.005).length;
  const noReportCount = noReport.filter(r => !r.reportIn || r.noRes).length;

  const openEdit = (r) => { setEditIso(r); setNoteText(""); setNoteStatus(r.latest?.status || "Open"); };
  const saveNote = async () => {
    const carried = noteStatus === "Resolved" && editIso && editIso.latest ? shownNote(editIso) : "";
    if (!noteText.trim() && !carried) return message.warning("Please enter a note");
    setSaving(true);
    const { error } = await supabase.from("iso_updates").insert({ iso_id: editIso.isoId, report_month: editIso.month, note: noteText.trim() || carried, status: noteStatus, author: user?.name || user?.email || null });
    setSaving(false);
    if (error) return message.error("Could not save: " + error.message);
    setEditIso(null);
    refresh();
  };

  // A bare "Closed" entry never hides the real note: show (and carry forward) the latest actual note
  const shownNote = (r) => { const l = r.latest; if (!l) return ""; if ((l.note || "").trim() !== "Closed") return l.note; const h = r.history.find(x => (x.note || "").trim() !== "Closed"); return h ? h.note : l.note; };
  const closeItem = async (r) => {
    const { error } = await supabase.from("iso_updates").insert({ iso_id: r.isoId, report_month: r.month, note: shownNote(r) || "Closed", status: "Resolved", author: user?.name || user?.email || null });
    if (error) return message.error("Could not close: " + error.message);
    refresh();
  };
  const closeBtn = (r) => (
    <Popconfirm title={"Close " + r.name + "?"} okText="Close" onConfirm={() => closeItem(r)}>
      <Tooltip title="Close this item"><Button size="small" icon={<CheckOutlined />} /></Tooltip>
    </Popconfirm>
  );
  const today = nowET().format("YYYY-MM-DD");
  const dueCell = (r, ignorePaid) => {
    if (!r.dueDate) return <Text type="secondary">--</Text>;
    const days = dayjs(r.dueDate).diff(dayjs(today), "day");
    const est = r.dueEst ? <span style={{ color: "#9ca3af", fontSize: 10 }}> est.</span> : null;
    if (!ignorePaid && r.received != null) return <div style={{ fontSize: 12 }}>{dayjs(r.dueDate).format("MMM D, YYYY")}{est}</div>;
    if (days < 0) return <div><Tag color="red" style={{ fontWeight: 600, margin: 0 }}>Overdue {-days}d</Tag><div style={{ fontSize: 12 }}>{dayjs(r.dueDate).format("MMM D, YYYY")}{est}</div></div>;
    return <div><Tag color={days <= 7 ? "gold" : "default"} style={{ margin: 0 }}>{days === 0 ? "Due today" : "Due in " + days + "d"}</Tag><div style={{ fontSize: 12 }}>{dayjs(r.dueDate).format("MMM D, YYYY")}{est}</div></div>;
  };
  const mkDueCol = (ignorePaid) => ({ title: "Payment Due", width: 140, sorter: (a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999"), render: (_, r) => dueCell(r, ignorePaid) });
  // Pending table: overdue only while unpaid. No-reports table: overdue even if paid, since the report is still missing
  const dueCol = mkDueCol(false), dueColNoReport = mkDueCol(true);
  const green = { color: "#16a34a" };
  const reportStatus = (r) => r.reportIn ? <span style={green}><CheckCircleFilled /> Report uploaded</span> : <span style={{ color: "#d97706" }}><ClockCircleOutlined /> Waiting</span>;
  const payStatus = (r) => {
    if (r.status === "paid") return <span style={green}><CheckCircleFilled /> Paid</span>;
    if (r.status === "overpaid") return <span style={green}><CheckCircleFilled /> Paid (over)</span>;
    if (r.status === "received") return <span style={green}><CheckCircleFilled /> Received</span>;
    if (r.status === "short_paid") return <Tag color="red" style={{ margin: 0 }}>Short paid</Tag>;
    return <span style={{ color: "#d97706" }}><ClockCircleOutlined /> Pending</span>;
  };

  const saveInline = async (r) => {
    const t = inlineText.trim();
    if (!t) return message.warning("Please enter an update");
    if (r.latest && t === (shownNote(r) || "").trim()) { setInlineIso(null); return; }
    setSaving(true);
    // Edit the existing update in place; only create a new entry when the ISO has none yet
    const { error } = r.latest
      ? await supabase.from("iso_updates").update({ note: t }).eq("id", r.latest.id)
      : await supabase.from("iso_updates").insert({ iso_id: r.isoId, report_month: r.month, note: t, status: "Open", author: user?.name || user?.email || null });
    setSaving(false);
    if (error) return message.error("Could not save: " + error.message);
    setInlineIso(null);
    refresh();
  };

  const noteCell = (r) => {
    if (canEdit && !setupNeeded && inlineIso === r.rkey) {
      return (
        <div>
          <Input.TextArea autoFocus autoSize={{ minRows: 2, maxRows: 6 }} value={inlineText} onChange={e => setInlineText(e.target.value)} onKeyDown={e => { if (e.key === "Escape") setInlineIso(null); }} />
          <Space size={6} style={{ marginTop: 6 }}>
            <Button size="small" type="primary" loading={saving} onClick={() => saveInline(r)}>Save</Button>
            <Button size="small" onClick={() => setInlineIso(null)}>Cancel</Button>
          </Space>
        </div>
      );
    }
    const editable = canEdit && !setupNeeded;
    const startEdit = () => { setInlineIso(r.rkey); setInlineText(shownNote(r)); };
    const body = r.latest ? (
      <div>
        <Tag color={STATUS_COLOR[r.latest.status] || "default"}>{r.latest.status}</Tag>
        <div style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", textAlign: "left" }}>{shownNote(r)}</div>
        <div><Text type="secondary" style={{ fontSize: 11 }}>{toET(r.latest.created_at).format("MMM D, YYYY")}{r.latest.author ? " - " + r.latest.author : ""}</Text></div>
      </div>
    ) : <Text type="secondary">{editable ? "Click to add an update" : "--"}</Text>;
    return editable ? <div onClick={startEdit} style={{ cursor: "text", minHeight: 22, textAlign: "left" }} title="Click to edit">{body}</div> : body;
  };

  const expandedRow = (r) => (
    <div style={{ padding: "4px 16px" }}>
      <Text type="secondary" style={{ fontSize: 12 }}>Update history</Text>
      {r.history.map(h => (
        <div key={h.id} style={{ marginTop: 6 }}>
          <Tag color={STATUS_COLOR[h.status] || "default"}>{h.status}</Tag>
          <span style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{h.note}</span>
          <Text type="secondary" style={{ fontSize: 11, marginLeft: 8 }}>{toET(h.created_at).format("MMM D, YYYY")}{h.author ? " - " + h.author : ""}</Text>
        </div>
      ))}
    </div>
  );
  const expandable = { expandedRowRender: expandedRow, rowExpandable: r => r.history.length > 1 };
  const editCol = canEdit && !setupNeeded ? [{ title: "", width: 90, render: (_, r) => <Space size={4}><Button size="small" icon={<EditOutlined />} onClick={() => openEdit(r)} />{closeBtn(r)}</Space> }] : [];

  const pendingCols = [
    { title: "ISO", dataIndex: "name", width: 200, sorter: (a, b) => a.name.localeCompare(b.name) },
    { title: "Expected", dataIndex: "expected", width: 120, align: "right", render: v => fmt(v) },
    { title: "Received", dataIndex: "received", width: 120, align: "right", render: (v, r) => v != null || r.zeroPay ? fmt(v) : "--" },
    { title: "Commission Pending", dataIndex: "owed", width: 170, align: "right", sorter: (a, b) => a.owed - b.owed, onHeaderCell: () => ({ style: { background: "#f97316", color: "#fff" } }), onCell: () => ({ style: { background: "#ffedd5" } }), render: (v, r) => <span style={{ color: "#c2410c", fontWeight: 700 }}>{fmt(v)}</span> },
    { title: "Status", width: 150, render: (_, r) => payStatus(r) },
    dueCol,
    { title: "Latest Update", align: "left", onCell: () => ({ style: { textAlign: "left" } }), render: (_, r) => noteCell(r) },
    ...editCol,
  ];
  // Footer row: total of the Commission Pending column (expand arrow column + optional Month column sit before it)
  const pendingFooter = (data, hasMonth) => {
    const lead = 4 + (hasMonth ? 1 : 0), tail = pendingCols.length - 4;
    const total = data.reduce((sum, r) => sum + (r.owed || 0), 0);
    return (
      <Table.Summary fixed>
        <Table.Summary.Row>
          <Table.Summary.Cell index={0} colSpan={lead} align="right"><b>Total commission pending</b></Table.Summary.Cell>
          <Table.Summary.Cell index={lead} align="right"><span style={{ color: "#c2410c", fontWeight: 700 }}>{fmt(total)}</span></Table.Summary.Cell>
          <Table.Summary.Cell index={lead + 1} colSpan={tail} />
        </Table.Summary.Row>
      </Table.Summary>
    );
  };

  const noReportCols = [
    { title: "ISO", dataIndex: "name", width: 200, sorter: (a, b) => a.name.localeCompare(b.name) },
    { title: "Expected", dataIndex: "expected", width: 120, align: "right", render: (v, r) => v != null || r.zeroRes ? fmt(v) : "--" },
    { title: "Payment Received", dataIndex: "received", width: 150, align: "right", render: (v, r) => v != null || r.zeroPay ? fmt(v) : "--" },
    { title: "Status", width: 170, render: (_, r) => reportStatus(r) },
    dueColNoReport,
    { title: "Latest Update", align: "left", onCell: () => ({ style: { textAlign: "left" } }), render: (_, r) => noteCell(r) },
    ...editCol,
  ];
  const resolvedCols = [
    { title: "ISO", dataIndex: "name", width: 200 },
    { title: "Latest Update", align: "left", onCell: () => ({ style: { textAlign: "left" } }), render: (_, r) => noteCell(r) },
  ];

  const overall = useMemo(() => {
    if (!allData) return null;
    const by = (arr) => { const m = {}; arr.forEach(x => { if (x.report_month) (m[x.report_month] = m[x.report_month] || []).push(x); }); return m; };
    const rBy = by(allData.res), pBy = by(allData.pays), uBy = by(allData.ups);
    const firstMap = {};
    [...allData.res, ...allData.pays].forEach(x => { if (x.report_month && (!firstMap[x.iso_id] || x.report_month < firstMap[x.iso_id])) firstMap[x.iso_id] = x.report_month; });
    const months = [...new Set([...Object.keys(rBy), ...Object.keys(pBy), ...Object.keys(uBy)])].filter(m => m <= LATEST_MONTH);
    const all = months.flatMap(m => computeRows(isos, rBy[m] || [], pBy[m] || [], uBy[m] || [], m, firstMap));
    const L = deriveLists(all);
    const srt = (a) => [...a].sort((x, y) => y.month.localeCompare(x.month) || x.name.localeCompare(y.name));
    return { noReport: srt(L.noReport), pending: srt(L.pending), resolved: srt(L.resolved) };
  }, [allData, isos]);
  const monthCol = { title: "Month", dataIndex: "month", width: 110, render: v => dayjs(v).format("MMM YYYY"), sorter: (a, b) => a.month.localeCompare(b.month) };

  const monthLabel = dayjs(month).format("MMMM YYYY");

  // No-reports list split by payment: paid ISOs only need their report awaited, unpaid ones need chasing
  const hasPay = (r) => r.received != null;
  const noReportTabs = (list, cols, loadingFlag, pagination) => {
    const withPay = list.filter(hasPay), without = list.filter(r => !hasPay(r));
    const tbl = (data, empty) => <Table rowKey="rkey" size="middle" loading={loadingFlag} columns={cols} dataSource={data} expandable={expandable} pagination={pagination}
      locale={{ emptyText: <Empty description={empty} /> }} />;
    return (
      <Tabs size="small" defaultActiveKey="without" items={[
        { key: "without", label: "ISOs w/o payments (" + without.length + ")", children: tbl(without, "No unpaid ISOs waiting on reports") },
        { key: "with", label: "ISOs with payments (" + withPay.length + ")", children: tbl(withPay, "No paid ISOs waiting on reports") },
      ]} />
    );
  };

  return (
    <div style={{ padding: 24, maxWidth: 1280, margin: "0 auto" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 12 }}>
        <div>
          <Title level={3} style={{ margin: 0 }}><FileTextOutlined /> Summary / Updates</Title>
          <Text type="secondary">{monthLabel} residual report status. Updates automatically as reports are imported and payments are logged.</Text>
          {lastChanged && <div><Text type="secondary" style={{ fontSize: 12 }}>Last updated: {lastChanged}</Text></div>}
        </div>
        <Space size={8} wrap>
          <Button icon={<LeftOutlined />} size="small" onClick={() => setMonth(dayjs(month).subtract(1, "month").startOf("month").format("YYYY-MM-DD"))} />
          <DatePicker picker="month" value={dayjs(month)} onChange={d => d && setMonth(d.startOf("month").format("YYYY-MM-DD"))} format="MMMM YYYY" allowClear={false} style={{ width: 160 }} />
          <Button icon={<RightOutlined />} size="small" onClick={() => setMonth(dayjs(month).add(1, "month").startOf("month").format("YYYY-MM-DD"))} />
          <Button size="small" onClick={() => setMonth(nowET().startOf("month").format("YYYY-MM-01"))} style={{ color: "var(--primary-color)", fontSize: 12, fontWeight: 600 }}>Current Month</Button>
        </Space>
      </div>

      <div style={{ display: "flex", gap: 16, marginBottom: 16, flexWrap: "wrap" }}>
        <Card size="small" style={{ minWidth: 200 }}><Statistic title="Total commission pending" value={fmt(totalPending)} /></Card>
        <Card size="small" style={{ minWidth: 200 }}><Statistic title="ISOs with pending payment" value={pendingCount} /></Card>
        <Card size="small" style={{ minWidth: 200 }}><Statistic title="ISOs with no report yet" value={noReportCount} /></Card>
      </div>

      <Tabs activeKey={tab} onChange={setTab} items={[
        { key: "monthly", label: "Monthly Updates", children: (<div>
      <Card title="ISO with Pending Payment" style={{ marginBottom: 16 }} bodyStyle={{ padding: 12 }}>
        <Table rowKey="rkey" size="middle" loading={loading} columns={pendingCols} dataSource={pending} expandable={expandable} pagination={false} summary={() => pending.length ? pendingFooter(pending, false) : null}
          locale={{ emptyText: <Empty description={"No pending payments for " + monthLabel} /> }} />
      </Card>

      <Card title="ISO with No Reports Yet" style={{ marginBottom: 16 }} bodyStyle={{ padding: 12 }}>
        {noReportTabs(noReport, noReportCols, loading, false)}
      </Card>

      {resolved.length > 0 && (
        <Card title="Resolved this month" bodyStyle={{ padding: 12 }}>
          <Table rowKey="rkey" size="middle" columns={resolvedCols} dataSource={resolved} expandable={expandable} pagination={false} />
        </Card>
      )}

        </div>) },
        { key: "overall", label: "Overall Summary", children: (<div>
          <Text type="secondary" style={{ display: "block", marginBottom: 12 }}>Every open item across all months, same tables as Monthly Updates. Month shown in the first column.</Text>
          <Card title="ISO with Pending Payment" style={{ marginBottom: 16 }} bodyStyle={{ padding: 12 }}>
            <Table rowKey="rkey" size="middle" loading={!overall} columns={[monthCol, ...pendingCols]} dataSource={overall ? overall.pending : []} expandable={expandable} pagination={{ pageSize: 25, hideOnSinglePage: true }} summary={() => overall && overall.pending.length ? pendingFooter(overall.pending, true) : null}
              locale={{ emptyText: <Empty description="No pending payments" /> }} />
          </Card>
          <Card title="ISO with No Reports Yet" style={{ marginBottom: 16 }} bodyStyle={{ padding: 12 }}>
            {noReportTabs(overall ? overall.noReport : [], [monthCol, ...noReportCols], !overall, { pageSize: 25, hideOnSinglePage: true })}
          </Card>
          {overall && overall.resolved.length > 0 && (
            <Card title="Resolved" bodyStyle={{ padding: 12 }}>
              <Table rowKey="rkey" size="middle" columns={[monthCol, ...resolvedCols]} dataSource={overall.resolved} expandable={expandable} pagination={{ pageSize: 25, hideOnSinglePage: true }} />
            </Card>
          )}
        </div>) },
      ]} />

      <Modal title={editIso ? "Update - " + editIso.name : ""} open={!!editIso} onCancel={() => setEditIso(null)} onOk={saveNote} okText="Save update" confirmLoading={saving} destroyOnClose>
        <Space direction="vertical" style={{ width: "100%" }} size={12}>
          <Select value={noteStatus} onChange={setNoteStatus} style={{ width: 180 }} options={STATUSES.map(v => ({ value: v, label: v }))} />
          <Input.TextArea rows={4} value={noteText} onChange={e => setNoteText(e.target.value)} placeholder={noteStatus === "Resolved" ? "Optional - leave blank to keep the existing note with this item" : "e.g. Password reset requested, waiting on access code"} />
          <Text type="secondary" style={{ fontSize: 12 }}>Each update is saved with today's date so the history shows progress. Marking it Resolved moves the ISO to "Resolved this month".</Text>
        </Space>
      </Modal>
    </div>
  );
};
export default SummaryUpdatesPage;
