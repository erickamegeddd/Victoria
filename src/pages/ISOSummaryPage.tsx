// @ts-nocheck
import { useEffect, useMemo, useState } from "react";
import { Card, Table, Typography, Select, Space, Tooltip, Spin, Tabs, Segmented, DatePicker } from "antd";
import dayjs from "dayjs";
import { supabase } from "../utils/supabase";
import { nowET } from "../utils/eastern";

const { Title, Text } = Typography;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const FIRST_YEAR = 2026;
const money = (n) => `$${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// MerchantE pays Synovous + Fresno as one combined deposit, so they are shown as a single row
const MERGE_LABEL = "MerchantE (Synovous + Fresno)";

const ISOSummaryPage = () => {
  const currentYear = nowET().year();
  const [year, setYear] = useState(Math.max(currentYear, FIRST_YEAR));
  // "calendar" = Jan-Dec of the chosen year; "trailing" = the 12 months ending at endMonth (default: two months back)
  const [view, setView] = useState("calendar");
  const [endMonth, setEndMonth] = useState(nowET().subtract(2, "month").startOf("month").format("YYYY-MM-01"));
  const trailing = view === "trailing";
  const windowKeys = MONTHS.map((_, i) => trailing ? dayjs(endMonth).subtract(11 - i, "month").format("YYYY-MM") : `${year}-${String(i + 1).padStart(2, "0")}`);
  const labels = trailing ? windowKeys.map(k => dayjs(k + "-01").format("MMM YY")) : MONTHS;
  const startDate = `${windowKeys[0]}-01`, endDate = dayjs(`${windowKeys[11]}-01`).endOf("month").format("YYYY-MM-DD");
  const posOf = (rm) => windowKeys.indexOf(String(rm).slice(0, 7));
  const totalLabel = trailing ? "12-Mo" : String(year);
  const [isos, setIsos] = useState([]);
  const [rawIsos, setRawIsos] = useState([]);
  const [merge, setMerge] = useState(null); // { from: Fresno id, to: Synovous id }
  const canon = (id) => (merge && id === merge.from ? merge.to : id);
  const [residuals, setResiduals] = useState([]);
  const [loading, setLoading] = useState(false);
  const [payments, setPayments] = useState([]);
  const [tab, setTab] = useState("residual");

  const yearOptions = [];
  for (let y = FIRST_YEAR; y <= Math.max(currentYear, FIRST_YEAR) + 3; y++) yearOptions.push({ value: y, label: String(y) });

  useEffect(() => {
    supabase.from("isos").select("id,name,status").order("name").then(({ data }) => {
      if (!data) return;
      setRawIsos(data);
      const f = data.find(i => i.name === "MerchantE Fresno"), s = data.find(i => i.name === "MerchantE Synovous");
      if (f && s) {
        setMerge({ from: f.id, to: s.id });
        setIsos(data.filter(i => i.id !== f.id).map(i => (i.id === s.id ? { ...i, name: MERGE_LABEL } : i)));
      } else setIsos(data);
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      let all = [], from = 0;
      while (true) {
        const { data: batch, error } = await supabase
          .from("residuals")
          .select("iso_id,report_month,paydiversenet")
          .gte("report_month", startDate)
          .lte("report_month", endDate)
          .range(from, from + 999);
        if (error || !batch || batch.length === 0) break;
        all = all.concat(batch);
        if (batch.length < 1000) break;
        from += 1000;
      }
      const { data: pay } = await supabase.from("iso_payments").select("iso_id,report_month,expected_amount,received_amount,notes").gte("report_month", startDate).lte("report_month", endDate);
      if (!cancelled) { setResiduals(all); setPayments(pay || []); setLoading(false); }
    };
    load();
    return () => { cancelled = true; };
  }, [year, view, endMonth]);

  // mergeOn = MerchantE Fresno + Synovous shown as one row (kept for the Payments tab); off = every ISO on its own row (Residuals tab)
  const buildRows = (mergeOn) => {
    const list = mergeOn ? isos : rawIsos;
    const cn = (id) => (mergeOn && merge && id === merge.from ? merge.to : id);
    const byIso = {}, byRaw = {};
    residuals.forEach(r => {
      const mm = posOf(r.report_month); if (mm < 0) return;
      if (!byRaw[r.iso_id]) byRaw[r.iso_id] = Array(12).fill(null);
      byRaw[r.iso_id][mm] = (byRaw[r.iso_id][mm] || 0) + (Number(r.paydiversenet) || 0);
      const m = posOf(r.report_month);
      const k = cn(r.iso_id);
      if (!byIso[k]) byIso[k] = Array(12).fill(null);
      byIso[k][m] = (byIso[k][m] || 0) + (Number(r.paydiversenet) || 0);
    });
    // Months the ISO confirmed no report (tagged on the Payments page) count as $0.00 so they are not mistaken for missing data
    const noReportAt = {};
    payments.forEach(p => {
      const m = posOf(p.report_month);
      if (m >= 0 && p.notes && p.notes.includes("[No Report]") && p.received_amount == null) (noReportAt[cn(p.iso_id)] = noReportAt[cn(p.iso_id)] || {})[m] = true;
    });
    return list
      .map(i => {
        const months = (byIso[i.id] || Array(12).fill(null)).map((v, m) => (v == null ? (noReportAt[i.id] && noReportAt[i.id][m] ? 0 : null) : Math.round(v * 100) / 100));
        const have = months.filter(v => v != null);
        const total = Math.round(have.reduce((s, v) => s + v, 0) * 100) / 100;
        const row = { key: i.id, name: i.name, months, total, inactive: i.status !== "active" };
        if (mergeOn && merge && i.id === merge.to) {
          // collapsible detail: what each MerchantE ISO contributes
          row.children = [[merge.to, "MerchantE Synovous"], [merge.from, "MerchantE Fresno"]].map(([id, nm]) => {
            const ms = (byRaw[id] || Array(12).fill(null)).map(v => (v == null ? null : Math.round(v * 100) / 100));
            return { key: id + "_part", id, name: nm, months: ms, total: Math.round(ms.reduce((a, v) => a + (v || 0), 0) * 100) / 100, isChild: true };
          });
        }
        return row;
      })
      .sort((a, b) => (a.inactive === b.inactive ? a.name.localeCompare(b.name) : a.inactive ? 1 : -1)); // inactive ISOs last
  };
  const rows = useMemo(() => buildRows(true), [isos, rawIsos, residuals, payments, merge, windowKeys.join()]);
  const resRows = useMemo(() => buildRows(false), [isos, rawIsos, residuals, payments, merge, windowKeys.join()]);
  // The combined MerchantE row (Payments tab) only applies while MerchantE Fresno has data in the period; otherwise Synovous stands alone
  const fresnoHasData = !!merge && (residuals.some(r => r.iso_id === merge.from && posOf(r.report_month) >= 0) || payments.some(p => p.iso_id === merge.from && p.received_amount != null && posOf(p.report_month) >= 0));
  const payMerge = fresnoHasData ? merge : null;
  const payBase = fresnoHasData ? rows : resRows;

  const monthTotals = MONTHS.map((_, m) => {
    const vals = resRows.map(r => r.months[m]).filter(v => v != null);
    return vals.length ? Math.round(vals.reduce((s, v) => s + v, 0) * 100) / 100 : null;
  });
  const grandTotal = Math.round(resRows.reduce((s, r) => s + r.total, 0) * 100) / 100;

  const monthCell = (v, prev) => {
    if (v == null) return <span style={{ color: "#c0c4cc" }}>--</span>;
    let color = v < 0 ? "#dc2626" : "inherit";
    let title = null;
    if (prev != null && prev !== 0) {
      const pct = ((v - prev) / Math.abs(prev)) * 100;
      title = `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}% vs previous month`;
      if (v > prev) color = "#059669"; else if (v < prev) color = "#dc2626";
    }
    const el = <span style={{ color, fontWeight: 500 }}>{money(v)}</span>;
    return title ? <Tooltip title={title}>{el}</Tooltip> : el;
  };

  const totalRow = { key: "__total", name: "TOTAL", months: monthTotals, total: grandTotal, isTotal: true };
  const dataRows = [totalRow, ...resRows];

  // TOTAL row always stays last regardless of sort direction
  const sortBy = (get) => (a, b, order) => {
    // Total rows stay pinned at the top (in their own order) whichever way the column is sorted
    if (a.isTotal && b.isTotal) { const x = a.key < b.key ? -1 : 1; return order === "ascend" ? x : -x; }
    if (a.isTotal) return order === "ascend" ? -1 : 1;
    if (b.isTotal) return order === "ascend" ? 1 : -1;
    // Inactive ISOs stay below the active ones whichever way the column is sorted
    if (!!a.inactive !== !!b.inactive) { const z = a.inactive ? 1 : -1; return order === "ascend" ? z : -z; }
    const x = get(a), y = get(b);
    if (typeof x === "string") return x.localeCompare(y);
    return (x == null ? -Infinity : x) - (y == null ? -Infinity : y);
  };

  const columns = [
    { title: "ISO", dataIndex: "name", key: "name", sorter: sortBy(r => r.name), sortDirections: ["ascend", "descend"], fixed: "left", width: 190, render: (v, r) => <span style={{ fontWeight: r.isTotal ? 700 : r.isChild ? 400 : 600, color: r.isChild ? "#6b7280" : "inherit" }}>{v}</span> },
    ...labels.map((label, m) => ({
      title: label, key: label, align: "right", width: 100, sorter: sortBy(r => r.months[m]), sortDirections: ["descend", "ascend"],
      render: (_, r) => {
        if (r.isTotal) return <span style={{ fontWeight: 700 }}>{r.months[m] == null ? "--" : money(r.months[m])}</span>;
        let prev = null;
        for (let k = m - 1; k >= 0; k--) { if (r.months[k] != null) { prev = r.months[k]; break; } }
        return monthCell(r.months[m], prev);
      }
    })),
    { title: `${totalLabel} Total`, key: "total", align: "right", width: 120, sorter: sortBy(r => r.total), sortDirections: ["descend", "ascend"], fixed: "right", render: (_, r) => <span style={{ fontWeight: 700, color: r.isTotal ? "inherit" : r.total < 0 ? "#dc2626" : "inherit" }}>{money(r.total)}</span> },
  ];

  // Payments tab: received per month vs expected (expected = residual total for that month, like the Payments page)
  const payRows = useMemo(() => {
    const payBy = {};
    payments.forEach(p => {
      const m = posOf(p.report_month); if (m < 0) return;
      const k = payMerge && p.iso_id === payMerge.from ? payMerge.to : p.iso_id;
      const cur = (payBy[k] = payBy[k] || {})[m];
      if (!cur) { payBy[k][m] = { ...p, parts: p.iso_id !== k || (payMerge && k === payMerge.to) ? [{ fresno: p.iso_id === (payMerge && payMerge.from), received: p.received_amount }] : null }; return; }
      // second row of the merged ISO in the same month: add it to the first
      const add = (a, b) => (a == null && b == null ? null : (Number(a) || 0) + (Number(b) || 0));
      cur.expected_amount = add(cur.expected_amount, p.expected_amount);
      cur.received_amount = add(cur.received_amount, p.received_amount);
      cur.parts = (cur.parts || []).concat([{ fresno: p.iso_id === (payMerge && payMerge.from), received: p.received_amount }]);
    });
    return payBase.map(r => {
      const cells = MONTHS.map((_, m) => {
        const p = (payBy[r.key] || {})[m];
        const expected = r.months[m] != null ? r.months[m] : (p && p.expected_amount != null ? Number(p.expected_amount) : null);
        const received = p && p.received_amount != null ? Math.round(Number(p.received_amount) * 100) / 100 : null;
        const pending = received == null && expected != null && expected > 0.005 ? expected : 0;
        const deficit = received != null && expected != null && received < expected - 0.01 ? Math.round((expected - received) * 100) / 100 : 0;
        const parts = p && p.parts && p.parts.some(x => x.received != null) ? p.parts : null;
        // Nothing owed (zero/negative or confirmed no report) and nothing received: show $0.00 instead of a blank
        const noPay = received == null && expected != null && expected <= 0.005;
        return { expected, received, pending, deficit, parts, noPay };
      });
      const total = Math.round(cells.reduce((s, c) => s + (c.received || 0), 0) * 100) / 100;
      const pendingTotal = Math.round(cells.reduce((s, c) => s + c.pending, 0) * 100) / 100;
      const expectedTotal = Math.round(cells.reduce((s, c) => s + (c.expected || 0), 0) * 100) / 100;
      const deficitTotal = Math.round(cells.reduce((s, c) => s + c.deficit, 0) * 100) / 100;
      const out = { key: r.key, name: r.name, inactive: r.inactive, cells, total, pendingTotal, expectedTotal, deficitTotal };
      if (r.children) {
        // per-ISO detail: what each MerchantE ISO is due and which record the deposit sits on (pending/deficit only make sense combined)
        out.children = r.children.map(ch => {
          const cc = MONTHS.map((_, m) => {
            const rp = payments.find(p => p.iso_id === ch.id && posOf(p.report_month) === m);
            const expected = ch.months[m] != null ? ch.months[m] : null;
            const received = rp && rp.received_amount != null ? Math.round(Number(rp.received_amount) * 100) / 100 : null;
            return { expected, received };
          });
          return { key: ch.key, name: ch.name, isChild: true, cells: cc, total: Math.round(cc.reduce((a, c) => a + (c.received || 0), 0) * 100) / 100, pendingTotal: 0, deficitTotal: 0, expectedTotal: Math.round(cc.reduce((a, c) => a + (c.expected || 0), 0) * 100) / 100 };
        });
      }
      return out;
    }).filter(r => r.cells.some(c => c.received != null || c.pending > 0 || c.noPay));
  }, [payBase, payments, payMerge, windowKeys.join()]);
  const payMonthTotals = MONTHS.map((_, m) => {
    const vals = payRows.map(r => r.cells[m].received).filter(v => v != null);
    return vals.length ? Math.round(vals.reduce((s, v) => s + v, 0) * 100) / 100 : null;
  });
  const payMonthPending = MONTHS.map((_, m) => Math.round(payRows.reduce((s, r) => s + r.cells[m].pending, 0) * 100) / 100);
  const payGrand = Math.round(payRows.reduce((s, r) => s + r.total, 0) * 100) / 100;
  const payDeficitGrand = Math.round(payRows.reduce((s, r) => s + r.deficitTotal, 0) * 100) / 100;
  const payPendingGrand = Math.round(payRows.reduce((s, r) => s + r.pendingTotal, 0) * 100) / 100;
  const payMonthExpected = MONTHS.map((_, m) => Math.round(payRows.reduce((s, r) => s + (r.cells[m].expected || 0), 0) * 100) / 100);
  const payExpectedGrand = Math.round(payRows.reduce((s, r) => s + r.expectedTotal, 0) * 100) / 100;
  const payDataRows = [{ key: "__0_expected", name: "TOTAL EXPECTED", isTotal: true, cells: payMonthExpected.map(v => ({ expected: v })), total: null, pendingTotal: 0, expectedTotal: payExpectedGrand }, { key: "__a_total", name: "TOTAL RECEIVED", isTotal: true, cells: payMonthTotals.map(v => ({ received: v })), total: payGrand, pendingTotal: payPendingGrand, deficitTotal: payDeficitGrand, expectedTotal: payExpectedGrand }, { key: "__b_pending", name: "STILL PENDING", isTotal: true, cells: payMonthPending.map(v => ({ pending: v })), total: null, pendingTotal: payPendingGrand, expectedTotal: null }, ...payRows];
  const payCell = (c) => {
    if (c.received != null) {
      const diff = c.expected != null ? c.received - c.expected : 0;
      const color = diff < -0.01 ? "#dc2626" : diff > 0.01 ? "#2563eb" : "#059669";
      let tip = c.expected != null ? `Expected ${money(c.expected)} - Received ${money(c.received)}` : `Received ${money(c.received)}`;
      if (c.parts) tip += ". Deposit recorded under: " + c.parts.filter(x => x.received != null).map(x => `${x.fresno ? "MerchantE Fresno" : "MerchantE Synovous"} ${money(x.received)}`).join(" + ");
      return <Tooltip title={tip}><span style={{ color, fontWeight: 500 }}>{money(c.received)}</span></Tooltip>;
    }
    if (c.pending > 0) return <Tooltip title={`Expected ${money(c.expected)} - not received yet`}><span style={{ color: "#d97706", fontWeight: 500 }}>Pending</span></Tooltip>;
    if (c.noPay) return <Tooltip title="No payment expected"><span style={{ color: "#9ca3af", fontWeight: 500 }}>{money(0)}</span></Tooltip>;
    return <span style={{ color: "#c0c4cc" }}>--</span>;
  };
  const payColumns = [
    { title: "ISO", dataIndex: "name", key: "name", sorter: sortBy(r => r.name), sortDirections: ["ascend", "descend"], fixed: "left", width: 190, render: (v, r) => <span style={{ fontWeight: r.isTotal ? 700 : r.isChild ? 400 : 600, color: r.isChild ? "#6b7280" : "inherit" }}>{v}</span> },
    ...labels.map((label, m) => ({
      title: label, key: label, align: "right", width: 100,
      render: (_, r) => {
        if (r.key === "__0_expected") return <span style={{ fontWeight: 700 }}>{money(r.cells[m].expected)}</span>;
        if (r.key === "__a_total") return <span style={{ fontWeight: 700 }}>{r.cells[m].received == null ? "--" : money(r.cells[m].received)}</span>;
        if (r.key === "__b_pending") return <span style={{ fontWeight: 700, color: r.cells[m].pending > 0 ? "#d97706" : "#c0c4cc" }}>{r.cells[m].pending > 0 ? money(r.cells[m].pending) : "--"}</span>;
        if (r.isChild) {
          const c = r.cells[m];
          if (c.received != null) return <Tooltip title={c.expected != null ? `Due ${money(c.expected)} - deposit recorded here ${money(c.received)}` : `Deposit recorded here ${money(c.received)}`}><span style={{ color: "#6b7280" }}>{money(c.received)}</span></Tooltip>;
          if (c.expected != null && Math.abs(c.expected) > 0.005) return <Tooltip title="Due for this ISO (the combined deposit may be recorded on the other ISO)"><span style={{ color: "#9ca3af" }}>due {money(c.expected)}</span></Tooltip>;
          return <span style={{ color: "#c0c4cc" }}>--</span>;
        }
        return payCell(r.cells[m]);
      }
    })),
    { title: `${totalLabel} Received`, key: "total", align: "right", width: 130, fixed: "right", sorter: sortBy(r => r.total), sortDirections: ["descend", "ascend"],
      render: (_, r) => r.total == null ? <span style={{ color: "#c0c4cc" }}>--</span> : <span style={{ fontWeight: 700 }}>{money(r.total)}</span> },
    { title: `${totalLabel} Pending`, key: "pendingTotal", align: "right", width: 130, fixed: "right", sorter: sortBy(r => r.pendingTotal), sortDirections: ["descend", "ascend"],
      render: (_, r) => <span style={{ fontWeight: 700, color: r.pendingTotal > 0 ? "#d97706" : "#c0c4cc" }}>{r.pendingTotal > 0 ? money(r.pendingTotal) : "--"}</span> },
    { title: `${totalLabel} Deficit`, key: "deficitTotal", align: "right", width: 130, fixed: "right", sorter: sortBy(r => r.deficitTotal || 0), sortDirections: ["descend", "ascend"],
      render: (_, r) => <Tooltip title="Short-paid: expected minus received, for months paid below expected"><span style={{ fontWeight: 700, color: r.deficitTotal > 0 ? "#dc2626" : "#c0c4cc" }}>{r.deficitTotal > 0 ? money(r.deficitTotal) : "--"}</span></Tooltip> },
  ];

  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 12 }}>
        <div>
          <Title level={4} style={{ margin: 0 }}>ISO Residual Summary</Title>
          <Text style={{ color: "var(--muted-color)", fontSize: 13 }}>
            {tab === "residual"
              ? "Monthly residuals (PayDiverse net) per ISO. Green / red = up / down vs the previous month with data. Click any column header to sort."
              : "Payments received per ISO by residual month. Green = paid in full, red = short paid, blue = overpaid, amber = pending. Hover a cell for expected vs received."}
          </Text>
        </div>
        <Space wrap>
          <Segmented value={view} onChange={setView} options={[{ label: "Calendar Year", value: "calendar" }, { label: "Trailing 12 Months", value: "trailing" }]} />
          {trailing ? (
            <>
              <Text style={{ fontWeight: 600 }}>Ending</Text>
              <DatePicker picker="month" allowClear={false} value={dayjs(endMonth)} onChange={d => d && setEndMonth(d.startOf("month").format("YYYY-MM-01"))} format="MMM YYYY" style={{ width: 130 }} />
            </>
          ) : (
            <>
              <Text style={{ fontWeight: 600 }}>Year</Text>
              <Select value={year} onChange={setYear} options={yearOptions} style={{ width: 110 }} />
            </>
          )}
        </Space>
      </div>
      <style>{`.iso-sum-table .ant-table-column-sorters { justify-content: center; gap: 6px; } .iso-sum-table .ant-table-column-sorter { color: #fff !important; font-size: 12px; } .iso-sum-table .ant-table-column-sorter-up.active, .iso-sum-table .ant-table-column-sorter-down.active { color: #fbbf24 !important; } .ant-table-wrapper .ant-table-tbody > tr.iso-total-row > td, .ant-table-wrapper .ant-table-tbody > tr.iso-total-row:hover > td { background: #0f2040 !important; color: #fff !important; font-weight: 700; } .ant-table-wrapper .ant-table-tbody > tr.iso-row-expected > td, .ant-table-wrapper .ant-table-tbody > tr.iso-row-expected:hover > td { background: #3b5f99 !important; } .ant-table-wrapper .ant-table-tbody > tr.iso-row-received > td, .ant-table-wrapper .ant-table-tbody > tr.iso-row-received:hover > td { background: #1e3a66 !important; } .ant-table-wrapper .ant-table-tbody > tr.iso-row-pending > td, .ant-table-wrapper .ant-table-tbody > tr.iso-row-pending:hover > td { background: #0b162b !important; } .ant-table-wrapper .ant-table-tbody > tr.iso-row-pending > td span { color: #fbbf24 !important; } .ant-table-wrapper .ant-table-tbody > tr.iso-inactive-row > td, .ant-table-wrapper .ant-table-tbody > tr.iso-inactive-row:hover > td { background: #e5e7eb !important; color: #6b7280 !important; } .iso-inactive-row span { color: #6b7280 !important; } .iso-sum-table .ant-table-tbody > tr.iso-total-row > td { position: sticky; z-index: 3; top: 0; height: 45px; padding-top: 0 !important; padding-bottom: 0 !important; } .iso-sum-table .ant-table-tbody > tr.iso-row-received > td { top: 45px; } .iso-sum-table .ant-table-tbody > tr.iso-row-pending > td { top: 90px; }`}</style>
      <Tabs activeKey={tab} onChange={setTab} items={[{ key: "residual", label: "Residuals" }, { key: "payments", label: "Payments" }]} />
      <Card>
        {tab === "residual" ? (
        <Spin spinning={loading}>
          <Table
            className="iso-sum-table"
            dataSource={dataRows}
            columns={columns}
            pagination={false}
            size="middle"
            rowClassName={(r) => (r.isTotal ? "iso-total-row" : r.isChild ? "iso-child-row" : r.inactive ? "iso-inactive-row" : "")}
            expandable={{ defaultExpandAllRows: false }}
            scroll={{ x: 1500, y: "calc(100vh - 300px)" }}
          />
        </Spin>
        ) : (
        <Spin spinning={loading}>
          <Table
            className="iso-sum-table"
            dataSource={payDataRows}
            columns={payColumns}
            pagination={false}
            size="middle"
            rowClassName={(r) => (r.isTotal ? "iso-total-row" + (r.key === "__0_expected" ? " iso-row-expected" : r.key === "__a_total" ? " iso-row-received" : r.key === "__b_pending" ? " iso-row-pending" : "") : r.isChild ? "iso-child-row" : r.inactive ? "iso-inactive-row" : "")}
            expandable={{ defaultExpandAllRows: false }}
            scroll={{ x: 1780, y: "calc(100vh - 300px)" }}
          />
        </Spin>
        )}
      </Card>
    </>
  );
};

export default ISOSummaryPage;
