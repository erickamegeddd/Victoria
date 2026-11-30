// @ts-nocheck
import { useEffect, useState, useRef } from "react";
import { Card, Row, Col, Table, Select, DatePicker, Button, Typography, Space, Statistic, Tabs, Input, AutoComplete, Tag, Modal } from "antd";
import { FileExcelOutlined, SearchOutlined, LeftOutlined, RightOutlined } from "@ant-design/icons";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine } from "recharts";
import { supabase } from "../../utils/supabase";
import dayjs from "dayjs";
import { useLatestMonth } from "../../utils/latestMonth";
import { useNavigate } from "react-router-dom";
import { nowET } from "../../utils/eastern";
const { Title, Text } = Typography;
const { Option } = Select;
const GATEWAY_ISO_NAMES = new Set(["nmi","authorize.net","e-fitness today","efitness today","fraud deflect","midmetrics"]);
const isGatewayRow = (r) => GATEWAY_ISO_NAMES.has((r.isos?.name||"").toLowerCase());
// Spreadsheet imports left some MIDs as "123.0" or "1.23E+11"; treat them as the plain-digit MID.
const normMid = (mid) => { const s=String(mid||'').trim(); if(/^\d+\.0+$/.test(s)) return s.replace(/\.0+$/,''); if(/^\d(\.\d+)?e\+?\d+$/i.test(s)){try{return BigInt(Math.round(Number(s))).toString();}catch(e){return s;}} return s; };
const nameKey = (n)=>String(n||'').toLowerCase().replace(/&/g,'and').replace(/\b(inc|llc|corp|corporation|co|ltd|lp|llp)\b/g,'').replace(/[^a-z0-9]/g,'');
const isAddedEligibleMid = (mid) => !!mid && String(mid)!=='No MID' && !/(_COMBINED_|TOTAL|DEDUCTION|\(CLOSED\)|_(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)_20\d\d$)/i.test(String(mid));
// A row only counts toward "added" when it has activity (zero-volume, zero-residual listings are not new merchants).
const hasActivity = (r) => (r.paydiversenet||0)!==0 || (r.gross_volume||0)!==0;
const isAggregateMid = (mid) => { if(!mid) return true; const m=String(mid).toUpperCase(); return m.startsWith("PC_COMBINED")||m.startsWith("RAC_COMBINED")||m.startsWith("NMI_COMBINED")||m.startsWith("ALTO_COMBINED"); };
const isCCBillRow = (r) => (r.isos?.name||'').toLowerCase() === 'cc bill';
const fmt = (n) => n != null ? `$${Number(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}` : '--';
const fmtK = (n) => {
  if (n == null) return '--';
  if (Math.abs(n) >= 1000) return `$${(n/1000).toFixed(1)}K`;
  return fmt(n);
};

const CustomTooltip = ({ active, payload, label }) => {
  if (active && payload && payload.length) {
    const val = payload[0].value;
    return (
      <div style={{ background:'#fff', border:'1px solid #e5e7eb', borderRadius:8, padding:'10px 14px', boxShadow:'0 4px 12px rgba(0,0,0,0.1)' }}>
        <div style={{ fontWeight:700, marginBottom:4, color:'#111' }}>{label}</div>
        <div style={{ color: val >= 0 ? '#059669' : '#dc2626', fontWeight:600, fontSize:15 }}>{fmt(val)}</div>
        <div style={{ color:'#6b7280', fontSize:11, marginTop:2 }}>PayDiverse Net Income</div>
      </div>
    );
  }
  return null;
};

const Dashboard = () => {
  const navigate = useNavigate();
  const [isos, setIsos] = useState([]);
  const [residuals, setResiduals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedIso, setSelectedIso] = useState(undefined);
  const LATEST_MONTH = useLatestMonth();
  const [selectedMonth, setSelectedMonth] = useState(LATEST_MONTH);
  useEffect(()=>{setSelectedMonth(LATEST_MONTH);},[LATEST_MONTH]);
  const [activeTab, setActiveTab] = useState('residuals');
  const [outerTab, setOuterTab] = useState('monthly');
  const [allTimeRevenue, setAllTimeRevenue] = useState(0);
  const [allTimeVolume, setAllTimeVolume] = useState(0);
  const [monthlyData, setMonthlyData] = useState([]);
  const [prevMonthMids, setPrevMonthMids] = useState(new Set());
  const [allPriorMids, setAllPriorMids] = useState(new Set());
  const [recentWindowMids, setRecentWindowMids] = useState(new Set());
  const [newMerchantMids, setNewMerchantMids] = useState(new Set());
  const [newGatewayCount, setNewGatewayCount] = useState(0);
  const [priorNames, setPriorNames] = useState(new Set());
  const [priorActiveMids, setPriorActiveMids] = useState(new Set());
  const [firstMonth, setFirstMonth] = useState(null);
  const [addedModal, setAddedModal] = useState(null); // 'merchant' | 'gateway' | null
  const [prevResiduals, setPrevResiduals] = useState([]);
  const [inactiveRows, setInactiveRows] = useState([]);
  const [filteredResiduals, setFilteredResiduals] = useState([]);
  const [activeGatewayCount, setActiveGatewayCount] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const searchInput = useRef(null);
  const [isoPayments, setIsoPayments] = useState([]);
  const [activeTypeFilter, setActiveTypeFilter] = useState(null); // 'merchant' | 'gateway' | null

  const residualsTotal=residuals.reduce((s,r)=>s+(r.paydiversenet||0),0);
  const paymentsExpectedTotal=isoPayments.reduce((s,p)=>s+(p.expected_amount||0),0);
  const usePayments=residuals.length===0&&paymentsExpectedTotal>0;
  const totalRevenue=usePayments?paymentsExpectedTotal:residualsTotal;
  const totalVolume = residuals.reduce((s,r)=>s+(r.gross_volume||0),0);
  const activeMids = new Set(residuals.filter(r=>!isGatewayRow(r)&&!isAggregateMid(r.mid)).map(r=>r.mid)).size;
  const churnedCount = recentWindowMids.size>0 ? [...allPriorMids].filter(m=>!isAggregateMid(m)&&!recentWindowMids.has(m)).length : 0;
  const merchantsRevenue = usePayments?isoPayments.filter(p=>!GATEWAY_ISO_NAMES.has((p.isos?.name||'').toLowerCase())).reduce((s,p)=>s+(p.expected_amount||0),0):residuals.filter(r=>!isGatewayRow(r)).reduce((s,r)=>s+(r.paydiversenet||0),0);
  const resellerRevenue = usePayments?isoPayments.filter(p=>GATEWAY_ISO_NAMES.has((p.isos?.name||'').toLowerCase())).reduce((s,p)=>s+(p.expected_amount||0),0):residuals.filter(r=>isGatewayRow(r)).reduce((s,r)=>s+(r.paydiversenet||0),0);
  const activeGatewayMids = new Set(residuals.filter(r=>isGatewayRow(r)&&!isAggregateMid(r.mid)&&r.mid).map(r=>r.mid)).size;
  // A MID counts as "added" only in the month it first appears in our records (never again if it returns later).
  const priorNorm = priorActiveMids;
  const addedRows = []; const seenAdded = new Set(); const seenAddedName = new Set();
  residuals.forEach(r=>{ if(!isAddedEligibleMid(r.mid)||isAggregateMid(r.mid)||!hasActivity(r)) return; const k=normMid(r.mid); if(priorNorm.has(k)||seenAdded.has(k)) return; seenAdded.add(k); const nk=(isGatewayRow(r)?'g:':'m:')+(nameKey(r.business_name)||k); if(seenAddedName.has(nk)) return; seenAddedName.add(nk); if(nameKey(r.business_name)&&priorNames.has(nk)) return; addedRows.push({mid:k,business_name:r.business_name||'',iso:r.isos?.name||'',gateway:isGatewayRow(r)}); });
  const isFirstMonth = !!firstMonth && (selectedMonth||LATEST_MONTH)===firstMonth;
  const addedMerchantRows = addedRows.filter(r=>!r.gateway);
  const addedGatewayRows = addedRows.filter(r=>r.gateway);
  const addedMerchantMidsCount = (loading||isFirstMonth) ? null : addedMerchantRows.length;
  const addedGatewayMidsCount = (loading||isFirstMonth) ? null : addedGatewayRows.length;
  const addedDisplay = (n) => n===null ? (isFirstMonth?'n/a':'...') : n;

  useEffect(()=>{fetchIsos();},[]);
  useEffect(()=>{
    supabase.from('merchants').select('id',{count:'exact',head:true}).eq('status','active').eq('merchant_type','gateway')
      .then(({count:gateway})=>setActiveGatewayCount(gateway||0));
  },[]);
  useEffect(()=>{fetchResiduals();setActiveTypeFilter(null);},[selectedIso,selectedMonth]);
  useEffect(()=>{fetchIsoPayments();},[selectedMonth,selectedIso]);
  useEffect(()=>{setFilteredResiduals(activeTypeFilter?residuals.filter(r=>activeTypeFilter==='gateway'?isGatewayRow(r):!isGatewayRow(r)):residuals);},[residuals,activeTypeFilter]);
  useEffect(()=>{
    const fetchAllTime = async () => {
      const data = await fetchAllRows(supabase.from('residuals').select('paydiversenet,gross_volume,report_month,mid,isos!inner(status)').eq('isos.status','active'));
      setAllTimeRevenue(data.reduce((s,r)=>s+(r.paydiversenet||0),0));
      setAllTimeVolume(data.reduce((s,r)=>s+(r.gross_volume||0),0));

      // Build per-month breakdown for line chart
      const byMonth = {};
      const midsByMonth = {};
      data.forEach(r => {
        if (!r.report_month) return;
        if (!byMonth[r.report_month]) { byMonth[r.report_month] = 0; midsByMonth[r.report_month] = new Set(); }
        byMonth[r.report_month] += (r.paydiversenet || 0);
        if (r.mid && !String(r.mid).includes('_COMBINED_') && r.mid !== 'No MID') midsByMonth[r.report_month].add(r.mid);
      });
      // Supplement with iso_payments for months that have no residuals rows (e.g. Aug 2026)
      const {data:pmts}=await supabase.from('iso_payments').select('report_month,expected_amount').not('expected_amount','is',null);
      if(pmts){const hasResiduals=new Set(Object.keys(byMonth));let extra=0;pmts.forEach(p=>{if(!p.report_month||hasResiduals.has(p.report_month))return;if(!byMonth[p.report_month])byMonth[p.report_month]=0;byMonth[p.report_month]+=(p.expected_amount||0);extra+=(p.expected_amount||0);});if(extra>0){setAllTimeRevenue(prev=>prev+extra);}}
      const sorted = Object.entries(byMonth)
        .sort(([a],[b]) => a.localeCompare(b))
        .map(([month, pdn]) => ({
          month: dayjs(month).format('MMM YYYY'),
          paydiversenet: Math.round(pdn * 100) / 100,
          midCount: midsByMonth[month]?.size || 0,
        }));
      setMonthlyData(sorted);
    };
    fetchAllTime();
  },[]);

  const fetchIsoPayments=async()=>{if(!selectedMonth)return;let ipq=supabase.from('iso_payments').select('iso_id,expected_amount,isos!inner(name)').eq('isos.status','active').eq('report_month',selectedMonth);if(selectedIso)ipq=ipq.eq('iso_id',selectedIso);const{data}=await ipq;setIsoPayments(data||[]);};
  const fetchIsos=async()=>{const{data}=await supabase.from('isos').select('*').eq('status','active').order('name');if(data)setIsos(data);};
  const fetchAllRows=async(base)=>{let all=[],from=0;while(true){const{data:batch}=await base.range(from,from+999);if(!batch||batch.length===0)break;all=all.concat(batch);if(batch.length<1000)break;from+=1000;}return all;};
  const fetchResiduals=async()=>{setLoading(true);let q=supabase.from('residuals').select('*,isos!inner(id,name,slug)').eq('isos.status','active').order('report_month',{ascending:false});if(selectedIso)q=q.eq('iso_id',selectedIso);if(selectedMonth)q=q.eq('report_month',selectedMonth);const data=await fetchAllRows(q);setResiduals(data);const pm=dayjs(selectedMonth||LATEST_MONTH).subtract(1,'month').startOf('month').format('YYYY-MM-DD');let pq=supabase.from('residuals').select('*,isos!inner(id,name,slug)').eq('isos.status','active').eq('report_month',pm);if(selectedIso)pq=pq.eq('iso_id',selectedIso);const pdata=await fetchAllRows(pq);setPrevResiduals(pdata);setPrevMonthMids(new Set(pdata.filter(r=>!isGatewayRow(r)&&!isAggregateMid(r.mid)).map(r=>r.mid)));let aq=supabase.from('residuals').select('mid').lt('report_month',selectedMonth||LATEST_MONTH).not('mid','is',null);if(selectedIso)aq=aq.eq('iso_id',selectedIso);const aprior=await fetchAllRows(aq);setAllPriorMids(new Set(aprior.filter(r=>r.mid&&!isAggregateMid(r.mid)).map(r=>r.mid)));const pnq=supabase.from('residuals').select('mid,business_name,paydiversenet,gross_volume,isos!inner(name)').eq('isos.status','active').lt('report_month',selectedMonth||LATEST_MONTH).not('business_name','is',null);const pndata=await fetchAllRows(pnq);setPriorActiveMids(new Set(pndata.filter(r=>hasActivity(r)&&r.mid).map(r=>normMid(r.mid))));setPriorNames(new Set(pndata.filter(hasActivity).map(r=>(isGatewayRow(r)?'g:':'m:')+nameKey(r.business_name)).filter(x=>x.length>2)));const nm=dayjs(selectedMonth||LATEST_MONTH);const{data:newMs}=await supabase.from('merchants').select('mid').gte('created_at',nm.format('YYYY-MM-DD')).lt('created_at',nm.add(1,'month').startOf('month').format('YYYY-MM-DD')).not('mid','is',null);setNewMerchantMids(new Set((newMs||[]).map(r=>r.mid)));const{data:newGw}=await supabase.from('merchants').select('mid').gte('created_at',nm.format('YYYY-MM-DD')).lt('created_at',nm.add(1,'month').startOf('month').format('YYYY-MM-DD')).not('mid','is',null).eq('merchant_type','gateway');setNewGatewayCount((newGw||[]).length);const winStart=nm.subtract(7,'month').startOf('month').format('YYYY-MM-DD');let wq=supabase.from('residuals').select('mid').gte('report_month',winStart).lte('report_month',selectedMonth||LATEST_MONTH).not('mid','is',null);if(selectedIso)wq=wq.eq('iso_id',selectedIso);const wdata=await fetchAllRows(wq);setRecentWindowMids(new Set(wdata.filter(r=>r.mid&&!isAggregateMid(r.mid)).map(r=>r.mid)));const{data:fm}=await supabase.from('residuals').select('report_month').order('report_month',{ascending:true}).limit(1);setFirstMonth(fm&&fm[0]?fm[0].report_month:null);{const cutoff=nm.startOf('month').subtract(8,'month').format('YYYY-MM-DD');let iq=supabase.from('residuals').select('mid,business_name,report_month,isos(id,name,slug)').lt('report_month',nm.startOf('month').format('YYYY-MM-DD')).not('mid','is',null);if(selectedIso)iq=iq.eq('iso_id',selectedIso);const idata=await fetchAllRows(iq);const curMids=new Set(data.filter(r=>r.mid).map(r=>normMid(r.mid)));const lastSeen=new Map();idata.forEach(r=>{if(!r.mid||isAggregateMid(r.mid)||isGatewayRow(r)||isCCBillRow(r))return;const k=(r.isos?.name||'')+'|'+normMid(r.mid);const p=lastSeen.get(k);if(!p||r.report_month>p.last)lastSeen.set(k,{mid:normMid(r.mid),business_name:r.business_name||'',iso:r.isos?.name||'',last:r.report_month});else if(r.business_name&&!p.business_name)p.business_name=r.business_name;});setInactiveRows([...lastSeen.entries()].map(([k,v])=>({key:k,...v})).filter(v=>v.last<cutoff&&!curMids.has(v.mid)).sort((a,b)=>b.last.localeCompare(a.last)));}setLoading(false);};

  const getSearchProps=(dataIndex,label)=>({
    filterDropdown:({setSelectedKeys,selectedKeys,confirm,clearFilters})=>(<div style={{padding:8,minWidth:200}}><Input ref={searchInput} placeholder={`Search ${label}`} value={selectedKeys[0]} onChange={e=>setSelectedKeys(e.target.value?[e.target.value]:[])} onPressEnter={confirm} style={{marginBottom:8,display:'block'}}/><Space><Button type="primary" onClick={confirm} icon={<SearchOutlined/>} size="small" style={{width:90}}>Search</Button><Button onClick={()=>{clearFilters();confirm();}} size="small" style={{width:90}}>Reset</Button></Space></div>),
    filterIcon:filtered=><SearchOutlined style={{color:filtered?'var(--primary-color)':undefined}}/>,
    onFilter:(value,record)=>String(record[dataIndex]||'').toLowerCase().includes(String(value).toLowerCase()),
    onFilterDropdownOpenChange:open=>{if(open)setTimeout(()=>searchInput.current?.select(),100);},
  });

  const getAutoCompleteProps=(dataIndex,label,options)=>({
    filterDropdown:({setSelectedKeys,selectedKeys,confirm,clearFilters})=>(<div style={{padding:8,minWidth:240}}><AutoComplete autoFocus style={{width:'100%',marginBottom:8,display:'block'}} options={options.filter(o=>!selectedKeys[0]||o.value.toString().toLowerCase().includes((selectedKeys[0]||'').toLowerCase()))} value={selectedKeys[0]||''} onChange={val=>setSelectedKeys(val?[val]:[])} onSelect={val=>{setSelectedKeys([val]);confirm();}} placeholder={`Search ${label}`}/><Space><Button type="primary" onClick={confirm} size="small" style={{width:90}}>Search</Button><Button onClick={()=>{clearFilters&&clearFilters();confirm();}} size="small" style={{width:90}}>Reset</Button></Space></div>),
    filterIcon:filtered=><SearchOutlined style={{color:filtered?'#1890ff':undefined}}/>,
    onFilter:(value,record)=>record[dataIndex]?.toString().toLowerCase().includes(value.toString().toLowerCase()),
  });

  const rCols=[
    {title:'Month',dataIndex:'report_month',key:'m',width:100,render:v=>v?dayjs(v).format('MMM YYYY'):'--',filters:[...new Set(residuals.map(r=>r.report_month).filter(Boolean))].sort().reverse().map(m=>({text:dayjs(m).format('MMM YYYY'),value:m})),onFilter:(v,r)=>r.report_month===v},
    {title:'ISO',key:'iso',width:120,render:(_,r)=>r.isos?.name||'--',...getAutoCompleteProps('iso','ISO',[...new Set(residuals.map(r=>r.isos?.name).filter(Boolean))].sort().map(v=>({value:v}))),onFilter:(value,record)=>record.isos?.name?.toLowerCase().includes(value.toLowerCase())},
    {title:'MID',dataIndex:'mid',key:'mid',width:120,...getAutoCompleteProps('mid','MID',[...new Set(residuals.map(r=>r.mid).filter(Boolean))].sort().map(v=>({value:v}))),render:v=><Text style={{fontWeight:600,fontSize:13}}>{v||'--'}</Text>},
    {title:'Business Name',dataIndex:'business_name',key:'biz',width:170,...getAutoCompleteProps('business_name','Business',[...new Set(residuals.map(r=>r.business_name).filter(Boolean))].sort().map(v=>({value:v}))),render:v=><Text style={{fontSize:13}}>{v||'--'}</Text>},
    {title:'Volume',dataIndex:'gross_volume',key:'vol',width:120,align:'right',render:(v,r)=>isGatewayRow(r)?'--':fmt(v),sorter:(a,b)=>(a.gross_volume||0)-(b.gross_volume||0)},
    {title:'Gross Rev',dataIndex:'gross_revenue',key:'gr',width:120,align:'right',render:(v,r)=>isGatewayRow(r)?'--':fmt(v),sorter:(a,b)=>(a.gross_revenue||0)-(b.gross_revenue||0)},
    {title:'PayDiverse Net',dataIndex:'paydiversenet',key:'pd',width:130,align:'right',sorter:(a,b)=>(a.paydiversenet||0)-(b.paydiversenet||0),render:v=><span style={{color:v>0?'#059669':'#dc2626',fontWeight:600}}>{fmt(v)}</span>},
  ];

  const displayResiduals = activeTypeFilter ? residuals.filter(r=>activeTypeFilter==='gateway'?isGatewayRow(r):!isGatewayRow(r)) : residuals;

  const chartRange = monthlyData.length > 0
    ? `${monthlyData[0].month} - ${monthlyData[monthlyData.length-1].month} · All ISOs combined`
    : 'All ISOs combined';

  const monthlyView = (
    <>
      <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:20}}>
        <Button icon={<LeftOutlined/>} size="small" onClick={()=>{const prev=dayjs(selectedMonth||nowET().startOf('month')).subtract(1,'month').startOf('month').format('YYYY-MM-DD');setSelectedMonth(prev);}}/>
        <DatePicker picker="month" value={selectedMonth?dayjs(selectedMonth):null} onChange={d=>setSelectedMonth(d?d.startOf('month').format('YYYY-MM-DD'):undefined)} format="MMMM YYYY" allowClear={false} style={{width:160}}/>
        <Button icon={<RightOutlined/>} size="small" onClick={()=>{const next=dayjs(selectedMonth||nowET().startOf('month')).add(1,'month').startOf('month').format('YYYY-MM-DD');setSelectedMonth(next);}}/>
        <Button size="small" onClick={()=>setSelectedMonth(nowET().startOf('month').format('YYYY-MM-01'))} style={{color:'var(--primary-color)',fontSize:12,fontWeight:600}}>Current Month</Button>
        {selectedMonth&&<Text style={{color:'var(--muted-color)',fontSize:12}}>Showing data for <strong>{dayjs(selectedMonth).format('MMMM YYYY')}</strong></Text>}
      </div>
      <Row justify="center" style={{marginBottom:12}}>
        <Col xs={24} md={14}><div style={{textAlign:'center',background:'linear-gradient(135deg,#1d4ed8 0%,#2563eb 100%)',borderRadius:14,padding:'24px 32px',boxShadow:'0 4px 20px rgba(29,78,216,0.35)'}}><Statistic title={<span style={{color:'rgba(255,255,255,0.85)',fontSize:13,fontWeight:800,textTransform:'uppercase',letterSpacing:'0.6px'}}>Total PayDiverse Net Income</span>} value={totalRevenue} prefix="$" precision={2} valueStyle={{color:'#fff',fontWeight:800,fontSize:36}}/></div></Col>
      </Row>
      <Row gutter={16} style={{marginBottom:12}} align="stretch">
        <Col span={6}><div onClick={()=>setActiveTypeFilter(p=>p==='merchant'?null:'merchant')} style={{height:'100%',background:activeTypeFilter==='merchant'?'#fbbf24':'#fef3c7',border:`1.5px solid ${activeTypeFilter==='merchant'?'#d97706':'#fbbf24'}`,borderRadius:10,padding:'20px 24px',boxShadow:activeTypeFilter==='merchant'?'0 4px 12px rgba(251,191,36,0.45)':'0 1px 4px rgba(0,0,0,0.06)',cursor:'pointer',transition:'all 0.15s',transform:activeTypeFilter==='merchant'?'translateY(-2px)':'none',boxSizing:'border-box'}}><Statistic title={<span>{activeTypeFilter==='merchant'?'▼ ':''}Total Merchants Income</span>} value={merchantsRevenue} prefix="$" precision={2} valueStyle={{color:'#059669',fontWeight:700}}/><div style={{fontSize:11,fontWeight:600,color:'#b45309',marginTop:6}}>{activeTypeFilter==='merchant'?'Click to clear filter':'Click here to filter'}</div></div></Col>
        <Col span={6}><div style={{height:'100%',background:'#fef3c7',border:'1.5px solid #fbbf24',borderRadius:10,padding:'20px 24px',boxShadow:'0 1px 4px rgba(0,0,0,0.06)',boxSizing:'border-box'}}><Statistic title="Total Volume Processed" value={totalVolume} prefix="$" precision={2} valueStyle={{color:'#6b7a99',fontWeight:700}}/></div></Col>
        <Col span={6}><div style={{height:'100%',background:'#fef3c7',border:'1.5px solid #fbbf24',borderRadius:10,padding:'20px 24px',boxShadow:'0 1px 4px rgba(0,0,0,0.06)',boxSizing:'border-box'}}><div style={{fontSize:14,fontWeight:800,textTransform:'uppercase',letterSpacing:'0.5px',color:'var(--black-color)',marginBottom:10}}>Active MIDs</div><div><span style={{fontSize:26,fontWeight:800,color:'var(--primary-color)'}}>{activeMids}</span><span style={{fontSize:13,fontWeight:600,color:'var(--muted-color)',marginLeft:6}}>active</span></div>{churnedCount>0&&<div style={{fontSize:12,color:'#dc2626',marginTop:8,fontWeight:600}}>{churnedCount} churned (8-mo rule)</div>}</div></Col>
        <Col span={6}><div style={{height:'100%',background:'#fef3c7',border:'1.5px solid #fbbf24',borderRadius:10,padding:'20px 24px',boxShadow:'0 1px 4px rgba(0,0,0,0.06)',boxSizing:'border-box'}}><div onClick={()=>addedMerchantRows.length>0&&setAddedModal('merchant')} style={{cursor:addedMerchantRows.length>0?'pointer':'default'}}><Statistic title="# of MIDs Added" value={addedDisplay(addedMerchantMidsCount)} precision={0} valueStyle={{color:'#059669',fontWeight:700}}/>{isFirstMonth&&<div style={{fontSize:11,color:'var(--muted-color)',marginTop:4}}>First month on record</div>}</div></div></Col>
      </Row>
      <Row gutter={16} style={{marginBottom:20}}>
        <Col span={8}><div onClick={()=>setActiveTypeFilter(p=>p==='gateway'?null:'gateway')} style={{background:activeTypeFilter==='gateway'?'#c084fc':'#f3e8ff',border:`1.5px solid ${activeTypeFilter==='gateway'?'#9333ea':'#c084fc'}`,borderRadius:10,padding:'20px 24px',boxShadow:activeTypeFilter==='gateway'?'0 4px 12px rgba(192,132,252,0.45)':'0 1px 4px rgba(0,0,0,0.06)',cursor:'pointer',transition:'all 0.15s',transform:activeTypeFilter==='gateway'?'translateY(-2px)':'none'}}><Statistic title={<span>{activeTypeFilter==='gateway'?'▼ ':''}Total Reseller Revenue</span>} value={resellerRevenue} prefix="$" precision={2} valueStyle={{color:'#059669',fontWeight:700}}/><div style={{fontSize:11,fontWeight:600,color:'#7c3aed',marginTop:6}}>{activeTypeFilter==='gateway'?'Click to clear filter':'Click here to filter'}</div></div></Col>
        <Col span={8}><div style={{background:'#f3e8ff',border:'1.5px solid #c084fc',borderRadius:10,padding:'20px 24px',boxShadow:'0 1px 4px rgba(0,0,0,0.06)'}}><Statistic title="Active Accounts" value={activeGatewayMids} precision={0} valueStyle={{color:'#7c3aed',fontWeight:700}}/></div></Col>
        <Col span={8}><div style={{background:'#f3e8ff',border:'1.5px solid #c084fc',borderRadius:10,padding:'20px 24px',boxShadow:'0 1px 4px rgba(0,0,0,0.06)'}}><div onClick={()=>addedGatewayRows.length>0&&setAddedModal('gateway')} style={{cursor:addedGatewayRows.length>0?'pointer':'default'}}><Statistic title="# of Accounts Added" value={addedDisplay(addedGatewayMidsCount)} precision={0} valueStyle={{color:'#7c3aed',fontWeight:700}}/>{isFirstMonth&&<div style={{fontSize:11,color:'var(--muted-color)',marginTop:4}}>First month on record</div>}</div></div></Col>
      </Row>
      <Tabs activeKey={activeTab} onChange={setActiveTab} items={[
        {key:'residuals',label:`Residuals (${displayResiduals.length})`,children:(
          <><Card style={{marginBottom:12}}><Space wrap><Select placeholder="All ISOs" allowClear style={{width:200}} onChange={v=>setSelectedIso(v)}>{isos.map(iso => <Option key={iso.id} value={iso.id}>{iso.name}</Option>)}</Select><Text style={{color:'var(--muted-color)',fontSize:12}}>{displayResiduals.length} rows{activeTypeFilter?<span style={{color:activeTypeFilter==='merchant'?'#d97706':'#7c3aed',fontWeight:600,marginLeft:8}}>({activeTypeFilter==='merchant'?'Merchants only':'Gateways only'} — <span style={{cursor:'pointer',textDecoration:'underline'}} onClick={()=>setActiveTypeFilter(null)}>clear</span>)</span>:null}</Text></Space></Card>
          {residuals.length===0&&!loading?(isoPayments.some(p=>p.expected_amount!=null)?(<Card>{(()=>{const pmtRows=(activeTypeFilter?isoPayments.filter(p=>activeTypeFilter==='gateway'?GATEWAY_ISO_NAMES.has((p.isos?.name||'').toLowerCase()):!GATEWAY_ISO_NAMES.has((p.isos?.name||'').toLowerCase())):isoPayments).filter(p=>p.expected_amount!=null);const pmtTotal=pmtRows.reduce((s,p)=>s+(p.expected_amount||0),0);return(<><div style={{marginBottom:12,padding:'8px 14px',background:'#fffbeb',borderRadius:8,border:'1px solid #fcd34d',fontSize:12,color:'#92400e'}}>ISO-level totals only for this month — per-MID detail not yet imported via the full pipeline.</div><Table dataSource={pmtRows} rowKey="iso_id" size="middle" pagination={false} columns={[{title:'ISO',key:'iso',render:(_,r)=><Text strong>{r.isos?.name||'Unknown'}</Text>},{title:'Type',key:'type',render:(_,r)=>{const gw=GATEWAY_ISO_NAMES.has((r.isos?.name||'').toLowerCase());return<Tag color={gw?'purple':'green'}>{gw?'Gateway':'Merchant'}</Tag>;}},{title:'Expected Amount',key:'amt',align:'right',render:(_,r)=><span style={{color:'#059669',fontWeight:600}}>{fmt(r.expected_amount)}</span>}]} summary={()=>(<Table.Summary fixed><Table.Summary.Row style={{background:'#0f2040',height:44}}><Table.Summary.Cell index={0} colSpan={2}><span style={{color:'rgba(255,255,255,0.8)',fontWeight:700,fontSize:13,textTransform:'uppercase',letterSpacing:'1px'}}>Total — {pmtRows.length} ISO{pmtRows.length!==1?'s':''}</span></Table.Summary.Cell><Table.Summary.Cell index={2} align="right"><span style={{color:'#6ee7b7',fontWeight:900,fontSize:15}}>{fmt(pmtTotal)}</span></Table.Summary.Cell></Table.Summary.Row></Table.Summary>)}/></>);})()}</Card>):(<Card><div style={{textAlign:'center',padding:'60px 20px',color:'var(--muted-color)'}}><FileExcelOutlined style={{fontSize:40,marginBottom:12,display:'block'}}/><div style={{fontSize:16,fontWeight:600,marginBottom:8}}>{selectedIso?`No residual report yet for ${isos.find(i=>i.id===selectedIso)?.name||'this ISO'} — ${dayjs(selectedMonth||LATEST_MONTH).format('MMMM YYYY')}`:'No residual data yet'}</div><Button type="primary" onClick={()=>navigate('/home/import-data')}>Import Report</Button></div></Card>)):(<><Card><Table dataSource={displayResiduals} columns={rCols} rowKey="id" loading={loading} pagination={{pageSize,showSizeChanger:true,pageSizeOptions:['10','20','50','100'],onShowSizeChange:(_,size)=>setPageSize(size),showTotal:(t)=>`${t} rows`}} scroll={{x:960,y:'calc(100vh - 420px)'}} size="small" onChange={(_,__,___,{currentDataSource})=>setFilteredResiduals(currentDataSource)} onRow={()=>({})} summary={()=>{const src=filteredResiduals.length?filteredResiduals:residuals;const merchantSrc=src.filter(r=>!isGatewayRow(r));const tV=merchantSrc.reduce((s,r)=>s+(r.gross_volume||0),0);const tG=merchantSrc.reduce((s,r)=>s+(r.gross_revenue||0),0);const tN=src.reduce((s,r)=>s+(r.paydiversenet||0),0);return(<Table.Summary fixed><Table.Summary.Row style={{background:'#0f2040',height:48}}><Table.Summary.Cell index={0} colSpan={4}><span style={{color:'rgba(255,255,255,0.8)',fontWeight:700,fontSize:14,textTransform:'uppercase',letterSpacing:'1px'}}>Total — {(filteredResiduals.length||residuals.length)} rows</span></Table.Summary.Cell><Table.Summary.Cell index={4} align="right"><span style={{color:'#93c5fd',fontWeight:900,fontSize:16}}>{fmt(tV)}</span></Table.Summary.Cell><Table.Summary.Cell index={5} align="right"><span style={{color:'#93c5fd',fontWeight:900,fontSize:16}}>{fmt(tG)}</span></Table.Summary.Cell><Table.Summary.Cell index={6} align="right"><span style={{color:tN>=0?'#6ee7b7':'#fca5a5',fontWeight:900,fontSize:16}}>{fmt(tN)}</span></Table.Summary.Cell></Table.Summary.Row></Table.Summary>);}} /></Card>{(()=>{const addedSet=new Set(addedMerchantRows.map(x=>x.mid));const am=(loading||isFirstMonth)?[]:residuals.filter(r=>!isGatewayRow(r)&&addedSet.has(normMid(r.mid)));if(!am.length)return null;return(<Card style={{marginTop:12,borderColor:'#86efac',borderWidth:2}} key="added"><div style={{color:'#059669',fontWeight:700,marginBottom:8}}>{new Set(am.map(r=>r.mid)).size} new merchant(s) added this month</div><Table dataSource={am} columns={rCols} rowKey="id" pagination={false} size="small" onRow={()=>({style:{backgroundColor:'#bbf7d0'}})}/></Card>);})()}{(()=>{if(loading||!inactiveRows.length)return null;return(<Card style={{marginTop:12,borderColor:'#fca5a5',borderWidth:2}} key="dr"><div style={{color:'#dc2626',fontWeight:700,marginBottom:8}}>{inactiveRows.length} inactive merchant(s) - no residuals in 8+ months</div><Table dataSource={inactiveRows} rowKey="key" pagination={{pageSize:10,hideOnSinglePage:true}} size="small" columns={[{title:'ISO',dataIndex:'iso'},{title:'MID',dataIndex:'mid'},{title:'Business Name',dataIndex:'business_name'},{title:'Last Residual',dataIndex:'last',render:v=>dayjs(v).format('MMM YYYY')}]} onRow={()=>({style:{backgroundColor:'#fecaca'}})}/></Card>);})()}</>)}</>
        )},
      ]}/>
    </>
  );

  const yearlyView = (
    <div>
      <Row gutter={16} style={{marginBottom:24}}>
        {monthlyData.map(d => (
          <Col key={d.month} style={{marginBottom:8}}>
            <Card size="small" style={{minWidth:120,textAlign:'center',background: d.paydiversenet < 0 ? '#fef2f2' : '#f0fdf4', borderColor: d.paydiversenet < 0 ? '#fca5a5' : '#86efac'}}>
              <div style={{fontSize:11,color:'#6f7280',marginBottom:2}}>{d.month}</div>
              <div style={{fontSize:14,fontWeight:700,color: d.paydiversenet < 0 ? '#dc2626' : '#059669'}}>{fmtK(d.paydiversenet)}</div>
              <div style={{fontSize:10,color:'#9ca3af',marginTop:2}}>{d.midCount} MIDs</div>
            </Card>
          </Col>
        ))}
      </Row>
      <Card>
        <div style={{marginBottom:16}}>
          <div style={{fontWeight:700,fontSize:16,color:'#111'}}>Monthly PayDiverse Net Income</div>
          <div style={{color:'#6b7280',fontSize:13}}>{chartRange}</div>
        </div>
        <ResponsiveContainer width="100%" height={360}>
          <LineChart data={monthlyData} margin={{top:10,right:30,left:10,bottom:10}}>
            <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0"/>
            <XAxis dataKey="month" tick={{fill:'#6b7280',fontSize:12}} axisLine={{stroke:'#e5e7eb'}}/>
            <YAxis tickFormatter={v=>fmtK(v)} tick={{fill:'#6b7280',fontSize:12}} axisLine={{stroke:'#e5e7eb'}} width={70}/>
            <Tooltip content={<CustomTooltip/>}/>
            <ReferenceLine y={0} stroke="#e5e7eb" strokeDasharray="4 4"/>
            <Line
              type="monotone"
              dataKey="paydiversenet"
              stroke="#1d4ed8"
              strokeWidth={3}
              dot={{fill:'#1d4ed8',r:6,strokeWidth:2,stroke:'#fff'}}
              activeDot={{r:8,fill:'#1d4ed8',stroke:'#fff',strokeWidth:2}}
            />
          </LineChart>
        </ResponsiveContainer>
      </Card>
    </div>
  );


  return (
    <div>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:12}}>
        <Title level={4} style={{margin:0}}>Victoria Dashboard</Title>
        <Button type="primary" icon={<FileExcelOutlined/>} onClick={()=>navigate('/home/import-data')}>Import Report</Button>
      </div>

      {/* All Time Banner */}
      <div style={{marginBottom:20,background:'linear-gradient(135deg,#0f2040 0%,#1d4ed8 100%)',borderRadius:12,padding:'20px 28px',boxShadow:'0 4px 20px rgba(15,32,64,0.3)'}}>
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',gap:16}}>
          <div>
            <div style={{color:'rgba(255,255,255,0.7)',fontSize:13,fontWeight:500,marginBottom:4,textTransform:'uppercase',letterSpacing:'0.5px'}}>All Time Total Revenue</div>
            <div style={{color:'#fff',fontSize:34,fontWeight:800,letterSpacing:'-0.5px'}}>{fmt(allTimeRevenue)}</div>
            <div style={{color:'rgba(255,255,255,0.55)',fontSize:12,marginTop:4}}>{chartRange}</div>
          </div>
          <div>
            <div style={{color:'rgba(255,255,255,0.6)',fontSize:11,textTransform:'uppercase',letterSpacing:'0.5px',marginBottom:2}}>Total Processed Volume</div>
            <div style={{color:'#fff',fontSize:20,fontWeight:700}}>{fmt(allTimeVolume)}</div>
          </div>
        </div>
      </div>

      {/* Monthly / Yearly outer tabs */}
      <Tabs activeKey={outerTab} onChange={setOuterTab} items={[
        { key:'monthly', label:'Monthly', children: monthlyView },
        { key:'yearly',  label:'Yearly',  children: yearlyView },
      ]}/>
      <Modal open={!!addedModal} footer={null} width={720} onCancel={()=>setAddedModal(null)}
        title={`${addedModal==='gateway'?'Accounts':'MIDs'} Added - ${dayjs(selectedMonth||LATEST_MONTH).format('MMMM YYYY')} (${(addedModal==='gateway'?addedGatewayRows:addedMerchantRows).length})`}>
        <Table size="small" rowKey="mid" pagination={{pageSize:20,showSizeChanger:false}}
          dataSource={addedModal==='gateway'?addedGatewayRows:addedMerchantRows}
          columns={[
            {title:'MID',dataIndex:'mid',width:200},
            {title:'Business Name',dataIndex:'business_name',ellipsis:true,render:v=>v||'--'},
            {title:'ISO',dataIndex:'iso',width:150},
          ]}/>
      </Modal>
    </div>
  );
};
export default Dashboard;
