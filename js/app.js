/* US RMBS Analytics Terminal - Dynamic Frontend Application */

Chart.defaults.color = '#94A3B8';
Chart.defaults.borderColor = '#1F2937';
Chart.defaults.font.family = "'Inter', sans-serif";

const DATA_URL = './data/market_data.json';

const charts = {};
const tabInitialized = {
    overview: false,
    coupon: false,
    prepayment: false,
    simulator: false
};

let marketData = null;
let currentSimSec = '6.0';
let selectedCouponIndex = 5;

// ==========================================
// 1. 工具函数
// ==========================================

function formatSignedBps(val, decimals = 0) {
    if (val === null || val === undefined || Number.isNaN(Number(val))) return '--';
    const num = Number(val);
    const sign = num > 0 ? '+' : '';
    const formatted = decimals > 0 ? num.toFixed(decimals) : Math.round(num).toString();
    return `${sign}${formatted} bps`;
}

function getBpsColorClass(val) {
    if (val === null || val === undefined || Number.isNaN(Number(val))) return 'text-slate-400';
    if (val > 0) return 'text-rose-400';
    if (val < 0) return 'text-emerald-400';
    return 'text-slate-400';
}

function decToTicks(dec) {
    const handle = Math.floor(dec);
    const ticks = Math.round((dec - handle) * 32);
    if (ticks === 32) {
        return `${handle + 1}-00`;
    }
    return `${handle}-${ticks.toString().padStart(2, '0')}`;
}

function calcSCurveCPR(incentiveBps) {
    // Logistic S-Curve: 底线 ~3.8%, 顶线 ~46%, 拐点在 +75 bps
    const x = incentiveBps / 100;
    const minCPR = 3.8;
    const maxCPR = 46.0;
    const k = 2.6;
    const x0 = 0.75;
    return minCPR + (maxCPR - minCPR) / (1 + Math.exp(-k * (x - x0)));
}

function getCategoryBarColor(category) {
    const colorMap = {
        ust: '#0284C7',
        ust_highlight: '#38BDF8',
        arm: '#10B981',
        fixed15: '#10B981',
        govt: '#F59E0B',
        mortgage30: '#F43F5E',
        jumbo: '#E11D48'
    };
    return colorMap[category] || '#38BDF8';
}

function getBaseMortgageRate() {
    return Number(marketData?.kpis?.mortgage30y?.value ?? 7.21);
}

function computePaddedBounds(values, pad = 0.3, step = 0.2) {
    const valid = values.filter(v => typeof v === 'number' && !Number.isNaN(v));
    if (!valid.length) return { min: 0, max: 10 };
    const rawMin = Math.min(...valid) - pad;
    const rawMax = Math.max(...valid) + pad;
    const min = Math.floor(rawMin / step) * step;
    const max = Math.ceil(rawMax / step) * step;
    return { min: Number(min.toFixed(2)), max: Number(max.toFixed(2)) };
}

function getHistorySlice(range) {
    const history = marketData.ratesHistory;
    const total = history.labels.length;
    if (range === '1y' || total <= 6) {
        return history;
    }

    let startIdx = Math.floor(total / 2);
    if (Array.isArray(history.dates) && history.dates.length === total) {
        const lastDate = new Date(`${history.dates[total - 1]}T00:00:00Z`);
        if (!Number.isNaN(lastDate.getTime())) {
            const cutoff = new Date(lastDate.getTime() - 183 * 24 * 60 * 60 * 1000);
            const idx = history.dates.findIndex(d => new Date(`${d}T00:00:00Z`) >= cutoff);
            if (idx > 0 && idx < total - 1) {
                startIdx = idx;
            }
        }
    }

    return {
        labels: history.labels.slice(startIdx),
        dates: Array.isArray(history.dates) ? history.dates.slice(startIdx) : [],
        mortgage30Y: history.mortgage30Y.slice(startIdx),
        ust10Y: history.ust10Y.slice(startIdx),
        spreadBps: history.spreadBps.slice(startIdx)
    };
}

// ==========================================
// 2. 渲染 Header / Footer / KPI 卡片与静态文本
// ==========================================

function renderHeaderAndKpis() {
    const { metadata, kpis } = marketData;

    document.getElementById('header-asof-date').textContent = metadata.asOfDate || '--';
    document.getElementById('header-sources').textContent = metadata.sources || 'FRED / Freddie Mac / MND / MBA';
    document.getElementById('footer-snapshot').textContent =
        `Data Snapshot: ${metadata.asOfDate || '--'} · Updated: ${metadata.updatedAt || '--'}`;

    // KPI 1: 30Y 固定按揭利率
    const m30 = kpis.mortgage30y;
    document.getElementById('kpi-mortgage30-val').textContent = `${Number(m30.value).toFixed(2)}%`;

    const m30Badge = document.getElementById('kpi-mortgage30-badge');
    if (m30.value >= 7.0) {
        m30Badge.textContent = '高利率';
        m30Badge.className = 'px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-400 font-mono text-[11px]';
    } else if (m30.value >= 6.0) {
        m30Badge.textContent = '偏高';
        m30Badge.className = 'px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-400 font-mono text-[11px]';
    } else {
        m30Badge.textContent = '温和';
        m30Badge.className = 'px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 font-mono text-[11px]';
    }

    const wowEl = document.getElementById('kpi-mortgage30-wow');
    wowEl.textContent = `周 ${formatSignedBps(m30.weeklyChangeBps, 0)}`;
    wowEl.className = getBpsColorClass(m30.weeklyChangeBps);

    const yoyEl = document.getElementById('kpi-mortgage30-yoy');
    yoyEl.textContent = `同比 ${formatSignedBps(m30.yoyChangeBps, 0)}`;
    yoyEl.className = getBpsColorClass(m30.yoyChangeBps);

    // KPI 2: 10Y UST & 2Y UST
    const ust10 = kpis.ust10y;
    document.getElementById('kpi-ust10-val').textContent = `${Number(ust10.value).toFixed(3)}%`;

    const ust10Badge = document.getElementById('kpi-ust10-badge');
    if (ust10.value >= 5.0) {
        ust10Badge.textContent = '破5%';
        ust10Badge.className = 'px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-400 font-mono text-[11px]';
    } else if (ust10.value >= 4.25) {
        ust10Badge.textContent = '高位';
        ust10Badge.className = 'px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-400 font-mono text-[11px]';
    } else {
        ust10Badge.textContent = '常态';
        ust10Badge.className = 'px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-400 font-mono text-[11px]';
    }

    const dodEl = document.getElementById('kpi-ust10-dod');
    dodEl.textContent = `日 ${formatSignedBps(ust10.dailyChangeBps, 1)}`;
    dodEl.className = getBpsColorClass(ust10.dailyChangeBps);
    document.getElementById('kpi-ust2-val').textContent = `2Y: ${Number(ust10.ust2y).toFixed(3)}%`;

    // KPI 3: 30Y-10Y Spread
    const spread = kpis.mortgageTreasurySpread;
    document.getElementById('kpi-spread-val').textContent = Math.round(spread.valueBps);
    const avgBps = spread.historicalAvgBps ?? 170;
    const diffFromAvg = Math.round(spread.valueBps - avgBps);
    const spreadBadge = document.getElementById('kpi-spread-badge');
    if (spread.valueBps >= 200) {
        spreadBadge.textContent = '偏高';
        spreadBadge.className = 'px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-400 font-mono text-[11px]';
    } else if (spread.valueBps <= 145) {
        spreadBadge.textContent = '偏紧';
        spreadBadge.className = 'px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 font-mono text-[11px]';
    } else {
        spreadBadge.textContent = '常态';
        spreadBadge.className = 'px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-400 font-mono text-[11px]';
    }

    const diffDesc =
        diffFromAvg > 15 ? `高于均值 +${diffFromAvg} bps` :
        diffFromAvg < -15 ? `低于均值 ${diffFromAvg} bps` : '接近历史均值';
    document.getElementById('kpi-spread-note').innerHTML =
        `历史常态均值 <span class="font-mono text-slate-300">~${avgBps} bps</span>，${diffDesc}`;

    // KPI 4: Agency CC Spread
    const cc = kpis.agencyCcSpread;
    document.getElementById('kpi-cc-spread-val').textContent = `${cc.valueBps > 0 ? '+' : ''}${cc.valueBps}`;
    document.getElementById('kpi-cc-spread-note').textContent = cc.note || '';

    // KPI 5: 拖欠率
    const delinq = kpis.delinquency;
    document.getElementById('kpi-delinq-badge').textContent = delinq.quarterLabel || 'MBA';
    document.getElementById('kpi-delinq-val').textContent = `${Number(delinq.value).toFixed(2)}%`;
    document.getElementById('kpi-delinq-qoq').textContent = `环比 ${formatSignedBps(delinq.qoqChangeBps, 0)}`;
    document.getElementById('kpi-delinq-yoy').textContent = `同比 ${formatSignedBps(delinq.yoyChangeBps, 0)}`;

    // 图表标题更新
    const curveDate = marketData.yieldCurveAndProducts?.asOfDate || metadata.asOfDate;
    document.getElementById('chart-curve-title').textContent = `${curveDate} 美债收益率曲线 vs 各房贷品种利率`;
    document.getElementById('tba-table-title').textContent = `UMBS 30YR TBA 票息栈报价与风险指标 (${metadata.asOfDate})`;
}

function renderTab2StaticMetrics() {
    const agency = marketData.agencyOutstanding;
    const pls = marketData.plsIssuance;

    document.getElementById('agency-total-badge').textContent = `总存量: $${Number(agency.totalTrillions).toFixed(2)}T`;
    document.getElementById('pls-subtitle').textContent = `PLS 占比升至 ${pls.sharePct}%，${pls.shareNote}`;
    document.getElementById('pls-share-val').textContent = `${pls.sharePct}%`;
    document.getElementById('pls-share-note').textContent = pls.shareNote;
    document.getElementById('pls-peak-val').textContent = `$${pls.monthlyPeakBillions}B`;
    document.getElementById('pls-peak-note').textContent = pls.monthlyPeakNote;
    document.getElementById('pls-yoy-val').textContent = `+${pls.firstLienYoYPct}%`;
}

function renderTab3CreditAndMacro() {
    const cm = marketData.creditAndMacro;
    const baseRate = getBaseMortgageRate();

    document.getElementById('scurve-subtitle').textContent =
        `Incentive = 资产池加权平均利率 (WAC) - 当前市场 30Y 房贷利率 (${baseRate.toFixed(2)}%)`;
    document.getElementById('scurve-sensitive-desc').textContent =
        `WAC 接近或高于 ${baseRate.toFixed(2)}%，处于 S-Curve 陡峭拐点附近。一旦利率下行 50 bps，CPR 将非线性跃升至 20%~35%+，引发显著的负凸性与再投资风险。`;

    document.getElementById('credit-benchmark-label').textContent = `数据基准：${cm.benchmarkLabel}`;
    document.getElementById('credit-delinq-val').textContent = `${Number(cm.totalDelinquency).toFixed(2)}%`;
    document.getElementById('credit-delinq-sub').textContent =
        `环比 ${formatSignedBps(cm.totalDelinquencyQoQBps)} | 同比 ${formatSignedBps(cm.totalDelinquencyYoYBps)}`;
    document.getElementById('credit-fha-val').textContent = `${Number(cm.fhaForeclosure).toFixed(2)}%`;
    document.getElementById('credit-fha-note').textContent = cm.fhaForeclosureNote;
    document.getElementById('credit-va-val').textContent = `${Number(cm.vaForeclosure).toFixed(2)}%`;
    document.getElementById('credit-va-note').textContent = cm.vaForeclosureNote;
    document.getElementById('credit-starts-val').textContent = `${Number(cm.foreclosureStarts).toFixed(2)}%`;
    document.getElementById('credit-freddie60-val').textContent = `${Number(cm.freddie60Plus).toFixed(2)}%`;

    document.getElementById('macro-unemp-label').textContent = `美国失业率 (${cm.unemploymentDate})`;
    document.getElementById('macro-unemp-val').textContent = `${Number(cm.unemploymentRate).toFixed(1)}%`;
    document.getElementById('macro-unemp-bar').style.width = `${Math.min(100, Number(cm.unemploymentRate) * 10)}%`;

    document.getElementById('macro-hpi-val').textContent = `${cm.fhfaHpiYoY > 0 ? '+' : ''}${Number(cm.fhfaHpiYoY).toFixed(1)}%`;
    document.getElementById('macro-hpi-bar').style.width = `${Math.max(10, Math.min(100, 50 + Number(cm.fhfaHpiYoY) * 6))}%`;
}

// ==========================================
// 3. 初始化各标签页图表
// ==========================================

function initTab1Charts() {
    const history = getHistorySlice('1y');
    const rateBounds = computePaddedBounds([...history.mortgage30Y, ...history.ust10Y], 0.35, 0.2);
    const spreadBounds = computePaddedBounds(history.spreadBps, 20, 10);
    const pointRadius = history.labels.length > 20 ? 2 : 3;

    const ctxA = document.getElementById('chart-rates-spread').getContext('2d');
    charts.ratesSpread = new Chart(ctxA, {
        type: 'line',
        data: {
            labels: history.labels,
            datasets: [
                {
                    label: '30Y 固定房贷利率 (%)',
                    data: history.mortgage30Y,
                    borderColor: '#F43F5E',
                    backgroundColor: 'rgba(244, 63, 94, 0.08)',
                    borderWidth: 2.5,
                    pointRadius,
                    pointBackgroundColor: '#F43F5E',
                    tension: 0.3,
                    yAxisID: 'y'
                },
                {
                    label: '10Y 美债收益率 (%)',
                    data: history.ust10Y,
                    borderColor: '#38BDF8',
                    backgroundColor: 'rgba(56, 189, 248, 0.08)',
                    borderWidth: 2.5,
                    pointRadius,
                    pointBackgroundColor: '#38BDF8',
                    tension: 0.3,
                    yAxisID: 'y'
                },
                {
                    label: '30Y-10Y 利差 (bps)',
                    data: history.spreadBps,
                    borderColor: '#F59E0B',
                    backgroundColor: 'rgba(245, 158, 11, 0.14)',
                    borderWidth: 1.5,
                    borderDash: [4, 4],
                    fill: true,
                    pointRadius: 0,
                    tension: 0.3,
                    yAxisID: 'y1'
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
                legend: { position: 'top', labels: { usePointStyle: true, boxWidth: 8, padding: 14, font: { size: 12 } } },
                tooltip: {
                    backgroundColor: '#0F172A',
                    borderColor: '#334155',
                    borderWidth: 1,
                    titleFont: { family: 'JetBrains Mono' },
                    bodyFont: { family: 'JetBrains Mono' },
                    callbacks: {
                        label: ctx => {
                            if (ctx.dataset.yAxisID === 'y1') {
                                return ` ${ctx.dataset.label}: ${Math.round(ctx.parsed.y)} bps`;
                            }
                            return ` ${ctx.dataset.label}: ${ctx.parsed.y.toFixed(2)}%`;
                        }
                    }
                }
            },
            scales: {
                x: {
                    grid: { display: false },
                    ticks: { maxTicksLimit: 12, font: { family: 'JetBrains Mono', size: 11 } }
                },
                y: {
                    type: 'linear',
                    position: 'left',
                    min: rateBounds.min,
                    max: rateBounds.max,
                    grid: { color: '#1F2937' },
                    ticks: { callback: v => `${v.toFixed(1)}%`, font: { family: 'JetBrains Mono', size: 11 } }
                },
                y1: {
                    type: 'linear',
                    position: 'right',
                    min: spreadBounds.min,
                    max: spreadBounds.max,
                    grid: { drawOnChartArea: false },
                    ticks: { callback: v => `${Math.round(v)} bp`, color: '#F59E0B', font: { family: 'JetBrains Mono', size: 11 } }
                }
            }
        }
    });

    // 图表 B: 美债收益率曲线 vs 各房贷品种利率对比
    const items = marketData.yieldCurveAndProducts.items;
    const curveBounds = computePaddedBounds(items.map(i => i.value), 0.45, 0.5);
    const ctxB = document.getElementById('chart-curve-products').getContext('2d');
    charts.curveProducts = new Chart(ctxB, {
        type: 'bar',
        data: {
            labels: items.map(i => i.label),
            datasets: [
                {
                    label: '收益率 / 房贷利率 (%)',
                    data: items.map(i => i.value),
                    backgroundColor: items.map(i => getCategoryBarColor(i.category)),
                    borderRadius: 5,
                    barPercentage: 0.65
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: '#0F172A',
                    borderColor: '#334155',
                    borderWidth: 1,
                    bodyFont: { family: 'JetBrains Mono' },
                    callbacks: { label: ctx => ` ${ctx.parsed.y.toFixed(3)}%` }
                }
            },
            scales: {
                x: {
                    grid: { display: false },
                    ticks: { font: { family: 'JetBrains Mono', size: 10 }, maxRotation: 40, minRotation: 40 }
                },
                y: {
                    min: Math.max(0, curveBounds.min),
                    max: curveBounds.max,
                    grid: { color: '#1F2937' },
                    ticks: { callback: v => `${v.toFixed(1)}%`, font: { family: 'JetBrains Mono', size: 11 } }
                }
            }
        }
    });
}

function initTab2Charts() {
    renderTab2StaticMetrics();
    renderTbaTable();
    renderCouponDetail(selectedCouponIndex);

    const agency = marketData.agencyOutstanding;
    const ctxAgency = document.getElementById('chart-agency-outstanding').getContext('2d');
    charts.agencyOutstanding = new Chart(ctxAgency, {
        type: 'bar',
        data: {
            labels: agency.labels,
            datasets: [
                { label: 'FNMA (房利美)', data: agency.fnma, backgroundColor: '#38BDF8', borderRadius: 3 },
                { label: 'FHLMC (房地美)', data: agency.fhlmc, backgroundColor: '#6366F1', borderRadius: 3 },
                { label: 'GNMA (吉利美)', data: agency.gnma, backgroundColor: '#10B981', borderRadius: 3 }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { position: 'top', labels: { usePointStyle: true, boxWidth: 8, font: { size: 11 } } },
                tooltip: {
                    backgroundColor: '#0F172A',
                    borderColor: '#334155',
                    borderWidth: 1,
                    bodyFont: { family: 'JetBrains Mono' },
                    callbacks: { label: ctx => ` ${ctx.dataset.label}: $${ctx.parsed.y.toFixed(2)}T` }
                }
            },
            scales: {
                x: { stacked: true, grid: { display: false }, ticks: { font: { family: 'JetBrains Mono', size: 11 } } },
                y: {
                    stacked: true,
                    grid: { color: '#1F2937' },
                    ticks: { callback: v => `$${v}T`, font: { family: 'JetBrains Mono', size: 11 } }
                }
            }
        }
    });

    const pls = marketData.plsIssuance;
    const ctxPls = document.getElementById('chart-pls-share').getContext('2d');
    charts.plsShare = new Chart(ctxPls, {
        type: 'line',
        data: {
            labels: pls.labels,
            datasets: [{
                label: 'PLS 发行占比 (%)',
                data: pls.values,
                borderColor: '#38BDF8',
                backgroundColor: 'rgba(56, 189, 248, 0.15)',
                fill: true,
                borderWidth: 2.5,
                pointRadius: 4,
                pointBackgroundColor: '#38BDF8',
                tension: 0.35
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: '#0F172A',
                    borderColor: '#334155',
                    borderWidth: 1,
                    bodyFont: { family: 'JetBrains Mono' },
                    callbacks: { label: ctx => ` PLS 占比: ${ctx.parsed.y}%` }
                }
            },
            scales: {
                x: { grid: { display: false }, ticks: { font: { family: 'JetBrains Mono', size: 11 } } },
                y: {
                    min: 0,
                    max: 15,
                    grid: { color: '#1F2937' },
                    ticks: { callback: v => `${v}%`, font: { family: 'JetBrains Mono', size: 11 } }
                }
            }
        }
    });
}

function initTab3Charts() {
    renderTab3CreditAndMacro();

    const baseRate = getBaseMortgageRate();
    const incentives = [];
    const cprValues = [];
    for (let inc = -400; inc <= 250; inc += 25) {
        incentives.push(inc);
        cprValues.push(Number(calcSCurveCPR(inc).toFixed(1)));
    }

    const snapToGrid = bps => {
        const clamped = Math.max(-400, Math.min(250, bps));
        return Math.round(clamped / 25) * 25;
    };

    const lowPoolWac = marketData.simulatorSecurities?.['3.5']?.wac ?? 4.15;
    const highPoolWac = marketData.simulatorSecurities?.['6.5']?.wac ?? 7.25;
    const lowPoolInc = snapToGrid((lowPoolWac - baseRate) * 100);
    const highPoolInc = snapToGrid((highPoolWac - baseRate) * 100);

    const ctxS = document.getElementById('chart-scurve').getContext('2d');
    charts.sCurve = new Chart(ctxS, {
        type: 'line',
        data: {
            labels: incentives.map(v => `${v > 0 ? '+' : ''}${v} bp`),
            datasets: [
                {
                    label: '模型年化提前还款率 (CPR %)',
                    data: cprValues,
                    borderColor: '#38BDF8',
                    backgroundColor: 'rgba(56, 189, 248, 0.12)',
                    fill: true,
                    borderWidth: 3,
                    pointRadius: 2,
                    tension: 0.4
                },
                {
                    label: `低票息锁定区 (3.5% 池, ~${lowPoolInc}bp)`,
                    data: incentives.map(v => (v === lowPoolInc ? Number(calcSCurveCPR(v).toFixed(1)) : null)),
                    borderColor: '#10B981',
                    backgroundColor: '#10B981',
                    pointRadius: 7,
                    pointHoverRadius: 9,
                    showLine: false
                },
                {
                    label: `高票息敏感区 (6.5% 池, ${highPoolInc >= 0 ? '+' : ''}${highPoolInc}bp)`,
                    data: incentives.map(v => (v === highPoolInc ? Number(calcSCurveCPR(v).toFixed(1)) : null)),
                    borderColor: '#F43F5E',
                    backgroundColor: '#F43F5E',
                    pointRadius: 7,
                    pointHoverRadius: 9,
                    showLine: false
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
                legend: { position: 'top', labels: { usePointStyle: true, boxWidth: 8, font: { size: 11 } } },
                tooltip: {
                    backgroundColor: '#0F172A',
                    borderColor: '#334155',
                    borderWidth: 1,
                    bodyFont: { family: 'JetBrains Mono' },
                    callbacks: { label: ctx => ` ${ctx.dataset.label}: ${ctx.parsed.y}% CPR` }
                }
            },
            scales: {
                x: {
                    grid: { color: '#1F2937' },
                    ticks: { maxTicksLimit: 10, font: { family: 'JetBrains Mono', size: 10 } },
                    title: {
                        display: true,
                        text: `再融资激励 Incentive = WAC - ${baseRate.toFixed(2)}% (bps)`,
                        color: '#64748B',
                        font: { size: 11 }
                    }
                },
                y: {
                    min: 0,
                    max: 50,
                    grid: { color: '#1F2937' },
                    ticks: { callback: v => `${v}%`, font: { family: 'JetBrains Mono', size: 11 } }
                }
            }
        }
    });
}

function initTab4Charts() {
    renderSimulatorSecurityButtons();

    const ctxSim = document.getElementById('chart-simulator').getContext('2d');
    charts.simulator = new Chart(ctxSim, {
        type: 'line',
        data: {
            labels: [],
            datasets: [
                {
                    label: '实际 MBS 价格曲线 (含凸性)',
                    data: [],
                    borderColor: '#38BDF8',
                    borderWidth: 3,
                    pointRadius: 0,
                    tension: 0.35
                },
                {
                    label: '线性久期切线 (无凸性基准)',
                    data: [],
                    borderColor: '#64748B',
                    borderWidth: 1.5,
                    borderDash: [5, 5],
                    pointRadius: 0,
                    tension: 0
                },
                {
                    label: '当前模拟情景点',
                    data: [],
                    borderColor: '#F43F5E',
                    backgroundColor: '#F43F5E',
                    pointRadius: 8,
                    pointHoverRadius: 10,
                    showLine: false
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
                legend: { position: 'top', labels: { usePointStyle: true, boxWidth: 8, font: { size: 11 } } },
                tooltip: {
                    backgroundColor: '#0F172A',
                    borderColor: '#334155',
                    borderWidth: 1,
                    bodyFont: { family: 'JetBrains Mono' },
                    callbacks: { label: ctx => ` ${ctx.dataset.label}: ${ctx.parsed.y.toFixed(2)}` }
                }
            },
            scales: {
                x: {
                    grid: { color: '#1F2937' },
                    ticks: { font: { family: 'JetBrains Mono', size: 10 } },
                    title: { display: true, text: '10Y 美债利率平移 (bps)', color: '#64748B', font: { size: 11 } }
                },
                y: {
                    grid: { color: '#1F2937' },
                    ticks: { font: { family: 'JetBrains Mono', size: 11 } },
                    title: { display: true, text: 'TBA 价格 (十进制)', color: '#64748B', font: { size: 11 } }
                }
            }
        }
    });

    updateSimulator();
}

// ==========================================
// 4. 交互逻辑函数
// ==========================================

function updateRatesChartRange(range, activeBtn) {
    if (!charts.ratesSpread || !marketData) return;

    document.querySelectorAll('.range-btn').forEach(btn => {
        btn.classList.remove('bg-sky-500/20', 'text-sky-400', 'border', 'border-sky-500/30');
        btn.classList.add('text-slate-400');
    });
    activeBtn.classList.remove('text-slate-400');
    activeBtn.classList.add('bg-sky-500/20', 'text-sky-400', 'border', 'border-sky-500/30');

    const slice = getHistorySlice(range);
    const rateBounds = computePaddedBounds([...slice.mortgage30Y, ...slice.ust10Y], 0.35, 0.2);
    const spreadBounds = computePaddedBounds(slice.spreadBps, 20, 10);

    charts.ratesSpread.data.labels = slice.labels;
    charts.ratesSpread.data.datasets[0].data = slice.mortgage30Y;
    charts.ratesSpread.data.datasets[1].data = slice.ust10Y;
    charts.ratesSpread.data.datasets[2].data = slice.spreadBps;
    charts.ratesSpread.options.scales.y.min = rateBounds.min;
    charts.ratesSpread.options.scales.y.max = rateBounds.max;
    charts.ratesSpread.options.scales.y1.min = spreadBounds.min;
    charts.ratesSpread.options.scales.y1.max = spreadBounds.max;
    charts.ratesSpread.update();
}

function renderTbaTable() {
    const tbaCoupons = marketData.tbaCoupons || [];
    const tbody = document.getElementById('tba-table-body');
    tbody.innerHTML = '';

    tbaCoupons.forEach((item, idx) => {
        const isSelected = idx === selectedCouponIndex;
        const convColor = item.conv < -1 ? 'text-rose-400' : (item.conv < 0 ? 'text-amber-400' : 'text-emerald-400');
        const chgColor = item.chg.startsWith('-') ? 'text-rose-400' : 'text-slate-400';
        const tr = document.createElement('tr');
        tr.className = `cursor-pointer transition-colors ${isSelected ? 'bg-sky-500/15 border-l-2 border-l-sky-400' : 'hover:bg-[#1E293B]'}`;
        tr.innerHTML = `
            <td class="py-3 px-4 font-bold text-white flex items-center gap-2">
                <span>UMBS ${item.coupon}</span>
                ${item.liveQuote ? '<span class="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 font-sans font-normal">实盘</span>' : ''}
            </td>
            <td class="py-3 px-4 text-right font-semibold text-white">${item.priceStr}</td>
            <td class="py-3 px-4 text-right ${chgColor}">${item.chg}</td>
            <td class="py-3 px-4 text-right text-sky-300">+${item.oas} bp</td>
            <td class="py-3 px-4 text-right text-slate-200">${Number(item.dur).toFixed(2)}</td>
            <td class="py-3 px-4 text-right font-semibold ${convColor}">${item.conv > 0 ? '+' : ''}${Number(item.conv).toFixed(2)}</td>
            <td class="py-3 px-4 text-right text-slate-300">${Number(item.cpr).toFixed(1)}%</td>
        `;
        tr.addEventListener('click', () => {
            selectedCouponIndex = idx;
            renderTbaTable();
            renderCouponDetail(idx);
        });
        tbody.appendChild(tr);
    });
}

function renderCouponDetail(idx) {
    const tbaCoupons = marketData.tbaCoupons || [];
    const item = tbaCoupons[idx] || tbaCoupons[0];
    if (!item) return;

    const card = document.getElementById('coupon-detail-card');
    const badgeColors = {
        sky: 'bg-sky-500/15 text-sky-400 border-sky-500/30',
        emerald: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
        amber: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
        rose: 'bg-rose-500/15 text-rose-400 border-rose-500/30'
    };

    card.innerHTML = `
        <div>
            <div class="flex items-center justify-between gap-2 mb-3">
                <span class="text-xs text-slate-400 uppercase tracking-wider">选中票息深度解读</span>
                <span class="text-xs px-2.5 py-0.5 rounded-full border ${badgeColors[item.tagColor] || badgeColors.sky}">${item.tag}</span>
            </div>
            <div class="flex items-baseline gap-3 mb-4">
                <h3 class="text-2xl font-bold font-mono text-white">UMBS 30Y ${item.coupon}</h3>
                <span class="text-lg font-mono font-semibold text-sky-400">${item.priceStr}</span>
            </div>
            <p class="text-sm text-slate-300 leading-relaxed bg-[#0B1120] border border-[#1F2937] rounded-lg p-3.5 mb-5">
                ${item.desc}
            </p>
        </div>

        <div class="space-y-3">
            <div class="grid grid-cols-2 gap-3">
                <div class="bg-[#0B1120] border border-[#1F2937] rounded-lg p-3">
                    <div class="text-[11px] text-slate-400">有效久期 (Eff. Dur)</div>
                    <div class="text-lg font-bold font-mono text-white mt-0.5">${Number(item.dur).toFixed(2)} <span class="text-xs font-normal text-slate-500">yrs</span></div>
                </div>
                <div class="bg-[#0B1120] border border-[#1F2937] rounded-lg p-3">
                    <div class="text-[11px] text-slate-400">凸性 (Convexity)</div>
                    <div class="text-lg font-bold font-mono ${item.conv < 0 ? 'text-rose-400' : 'text-emerald-400'} mt-0.5">${item.conv > 0 ? '+' : ''}${Number(item.conv).toFixed(2)}</div>
                </div>
            </div>
            <div class="bg-[#0B1120] border border-[#1F2937] rounded-lg p-3">
                <div class="flex justify-between text-xs mb-1.5">
                    <span class="text-slate-400">提前还款敏感度 (1M CPR)</span>
                    <span class="font-mono text-white">${Number(item.cpr).toFixed(1)}%</span>
                </div>
                <div class="w-full bg-slate-800 h-2 rounded-full overflow-hidden">
                    <div class="h-full rounded-full ${item.cpr > 10 ? 'bg-rose-500' : (item.cpr > 6 ? 'bg-amber-400' : 'bg-sky-400')}" style="width: ${Math.min(100, item.cpr * 4)}%"></div>
                </div>
            </div>
        </div>
    `;
}

function renderSimulatorSecurityButtons() {
    const group = document.getElementById('sim-security-group');
    const securities = marketData.simulatorSecurities || {};
    group.innerHTML = '';

    Object.entries(securities).forEach(([key, sec]) => {
        const isActive = key === currentSimSec;
        const btn = document.createElement('button');
        btn.dataset.sec = key;
        btn.className = `sec-btn text-left p-2.5 rounded-lg border transition-all ${
            isActive
                ? 'active border-sky-500 bg-sky-500/10'
                : 'border-[#1F2937] bg-[#0B1120] hover:border-slate-600'
        }`;
        btn.innerHTML = `
            <div class="font-mono text-sm font-bold ${isActive ? 'text-sky-400' : 'text-white'}">${sec.shortLabel || `UMBS ${key}%`}</div>
            <div class="text-[11px] ${isActive ? 'text-sky-300/80' : 'text-slate-400'}">${sec.subtitle || ''}</div>
        `;
        btn.addEventListener('click', () => {
            currentSimSec = key;
            renderSimulatorSecurityButtons();
            updateSimulator();
        });
        group.appendChild(btn);
    });
}

function updateSimulator() {
    if (!marketData || !charts.simulator) return;
    const sec = marketData.simulatorSecurities[currentSimSec];
    if (!sec) return;

    const baseMortgageRate = getBaseMortgageRate();
    const rateShockBps = parseInt(document.getElementById('slider-rate-shock').value, 10);
    const spreadShockBps = parseInt(document.getElementById('slider-spread-shock').value, 10);

    document.getElementById('val-rate-shock').textContent = `${rateShockBps > 0 ? '+' : ''}${rateShockBps} bps`;
    document.getElementById('val-spread-shock').textContent = `${spreadShockBps > 0 ? '+' : ''}${spreadShockBps} bps`;

    const simMortgageRate = baseMortgageRate + (rateShockBps + spreadShockBps) / 100;

    const calcPrice = (rBps, sBps) => {
        const dyPct = (rBps + sBps) / 100;
        let pctChg = (-sec.dur * dyPct) + (0.5 * sec.conv * dyPct * dyPct);
        if (sec.conv < -1 && dyPct < -0.5) {
            pctChg -= Math.pow(Math.abs(dyPct + 0.5), 1.6) * 0.8;
        }
        return sec.basePrice * (1 + pctChg / 100);
    };

    const simPriceDec = calcPrice(rateShockBps, spreadShockBps);
    const priceDiffPts = simPriceDec - sec.basePrice;
    const priceChgPct = (priceDiffPts / sec.basePrice) * 100;

    const baseIncentive = (sec.wac - baseMortgageRate) * 100;
    const simIncentive = (sec.wac - simMortgageRate) * 100;
    const cprDelta = calcSCurveCPR(simIncentive) - calcSCurveCPR(baseIncentive);
    const simCpr = Math.max(2.5, Math.min(48, sec.baseCpr + cprDelta));

    document.getElementById('out-mortgage-rate').textContent = `${simMortgageRate.toFixed(2)}%`;
    const mDiff = rateShockBps + spreadShockBps;
    document.getElementById('out-mortgage-diff').textContent =
        mDiff === 0 ? `基准: ${baseMortgageRate.toFixed(2)}%` : `变动: ${mDiff > 0 ? '+' : ''}${mDiff} bps (基准 ${baseMortgageRate.toFixed(2)}%)`;

    document.getElementById('out-tba-price').textContent = decToTicks(simPriceDec);
    document.getElementById('out-tba-dec').textContent = `十进制: ${simPriceDec.toFixed(2)}`;

    const chgEl = document.getElementById('out-price-chg');
    chgEl.textContent = `${priceChgPct > 0 ? '+' : ''}${priceChgPct.toFixed(2)}%`;
    chgEl.className = `text-2xl font-bold font-mono mt-1 ${
        priceChgPct > 0.05 ? 'text-emerald-400' : (priceChgPct < -0.05 ? 'text-rose-400' : 'text-slate-200')
    }`;
    document.getElementById('out-price-pts').textContent = `${priceDiffPts > 0 ? '+' : ''}${priceDiffPts.toFixed(2)} pts`;

    document.getElementById('out-cpr').textContent = `${simCpr.toFixed(1)}%`;
    document.getElementById('out-cpr-diff').textContent = `变动: ${cprDelta > 0 ? '+' : ''}${cprDelta.toFixed(1)}%`;

    const badge = document.getElementById('sim-convexity-badge');
    if (sec.conv > 0) {
        badge.textContent = `正凸性 (+${sec.conv.toFixed(2)})`;
        badge.className = 'text-xs font-mono px-2.5 py-1 rounded-md bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 self-start';
    } else {
        badge.textContent = `负凸性 (${sec.conv.toFixed(2)})`;
        badge.className = 'text-xs font-mono px-2.5 py-1 rounded-md bg-rose-500/10 text-rose-400 border border-rose-500/20 self-start';
    }

    const shocks = [];
    const curvePrices = [];
    const linearPrices = [];
    const activePoint = [];

    for (let s = -150; s <= 150; s += 15) {
        shocks.push(`${s > 0 ? '+' : ''}${s}`);
        curvePrices.push(Number(calcPrice(s, spreadShockBps).toFixed(2)));
        const baseAtSpread = calcPrice(0, spreadShockBps);
        const linP = baseAtSpread * (1 - (sec.dur * (s / 100)) / 100);
        linearPrices.push(Number(linP.toFixed(2)));

        if (Math.abs(s - rateShockBps) < 8) {
            activePoint.push(Number(simPriceDec.toFixed(2)));
        } else {
            activePoint.push(null);
        }
    }

    charts.simulator.data.labels = shocks;
    charts.simulator.data.datasets[0].data = curvePrices;
    charts.simulator.data.datasets[1].data = linearPrices;
    charts.simulator.data.datasets[2].data = activePoint;
    charts.simulator.update();
}

function applyPreset(rateBps, spreadBps) {
    document.getElementById('slider-rate-shock').value = rateBps;
    document.getElementById('slider-spread-shock').value = spreadBps;
    updateSimulator();
}

// ==========================================
// 5. 标签页切换与启动引导
// ==========================================

function switchTab(tabId) {
    document.querySelectorAll('.tab-btn').forEach(btn => {
        if (btn.dataset.tab === tabId) {
            btn.classList.add('active', 'border-sky-400', 'text-sky-400');
            btn.classList.remove('border-transparent', 'text-slate-400');
        } else {
            btn.classList.remove('active', 'border-sky-400', 'text-sky-400');
            btn.classList.add('border-transparent', 'text-slate-400');
        }
    });

    document.querySelectorAll('.tab-panel').forEach(panel => {
        panel.classList.remove('active');
    });
    document.getElementById(`tab-${tabId}`).classList.add('active');

    requestAnimationFrame(() => {
        if (!marketData) return;
        if (!tabInitialized[tabId]) {
            if (tabId === 'overview') initTab1Charts();
            if (tabId === 'coupon') initTab2Charts();
            if (tabId === 'prepayment') initTab3Charts();
            if (tabId === 'simulator') initTab4Charts();
            tabInitialized[tabId] = true;
        } else {
            Object.values(charts).forEach(c => {
                if (c && typeof c.resize === 'function') c.resize();
            });
        }
    });
}

function bindEvents() {
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    document.getElementById('btn-range-6m').addEventListener('click', function () {
        updateRatesChartRange('6m', this);
    });

    document.getElementById('btn-range-1y').addEventListener('click', function () {
        updateRatesChartRange('1y', this);
    });

    document.getElementById('slider-rate-shock').addEventListener('input', updateSimulator);
    document.getElementById('slider-spread-shock').addEventListener('input', updateSimulator);

    document.querySelectorAll('.preset-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const rateBps = parseInt(btn.dataset.presetRate, 10);
            const spreadBps = parseInt(btn.dataset.presetSpread, 10);
            applyPreset(rateBps, spreadBps);
        });
    });
}

async function loadMarketData() {
    const response = await fetch(`${DATA_URL}?t=${Date.now()}`, { cache: 'no-store' });
    if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }
    return response.json();
}

async function bootstrap() {
    bindEvents();
    try {
        marketData = await loadMarketData();
        renderHeaderAndKpis();
        initTab1Charts();
        tabInitialized.overview = true;
    } catch (error) {
        console.error('Failed to load market_data.json:', error);
        const dot = document.getElementById('status-dot');
        if (dot) {
            dot.classList.remove('bg-emerald-400');
            dot.classList.add('bg-rose-500');
        }
        document.getElementById('header-asof-date').textContent = '加载失败';
        const banner = document.getElementById('data-error-banner');
        const text = document.getElementById('data-error-text');
        if (banner && text) {
            text.textContent = `无法读取 ${DATA_URL}（${error.message}）。请通过本地 HTTP 服务（如 python3 -m http.server 8000）或 GitHub Pages 访问本页面。`;
            banner.classList.remove('hidden');
        }
    }
}

window.addEventListener('DOMContentLoaded', bootstrap);
