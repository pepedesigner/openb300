const state = {
  token: localStorage.getItem('ob_token') || '',
  user: null,
  catalog: null,
  sshKeys: null,
  compareIds: [],
  adminTab: 'overview',
  consoleFilter: '',
  consoleItems: [],
  marketPreset: null,
  unreadNotifications: 0,
};

const clickHandlers = {};
const submitHandlers = {};

function on(action, fn) {
  clickHandlers[action] = fn;
}

function onForm(name, fn) {
  submitHandlers[name] = fn;
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[ch]);
}

function yuan(micro) {
  return (Number(micro) / 1_000_000).toFixed(2);
}

function yuanAmount(micro) {
  const value = Math.abs(Number(micro)) / 1_000_000;
  if (value === 0) return '0.00';
  if (value >= 0.01) return value.toFixed(2);
  return value.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
}

function fmtDateTime(ts) {
  if (!ts) return '-';
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fmtDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours} 小时 ${minutes} 分`;
  if (minutes > 0) return `${minutes} 分 ${seconds} 秒`;
  return `${seconds} 秒`;
}

function maskPhone(phone) {
  const s = String(phone || '');
  return s.length === 11 ? `${s.slice(0, 3)}****${s.slice(7)}` : s;
}

const REGION_CODES = {
  'us-west': 'US',
  'us-east': 'US',
  'eu-fra': 'DE',
  'ap-tokyo': 'JP',
  'ap-singapore': 'SG',
  'ap-hk': 'HK',
};

function regionCode(region) {
  return REGION_CODES[region.code] || String(region.code || '').toLowerCase().split('-')[0].toUpperCase();
}

function regionHtml(region) {
  return `<span class="region-code">${esc(regionCode(region))}</span> ${esc(region.name)}`;
}

function supportDurationMs(balanceMicro, priceHourMicro) {
  if (!priceHourMicro || priceHourMicro <= 0) return 0;
  return Math.max(0, Math.floor((Number(balanceMicro) * 3_600_000) / priceHourMicro));
}

function downloadCsv(filename, rows) {
  const csv = '\uFEFF' + rows.map((row) => row.map((cell) => {
    const text = String(cell ?? '');
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }).join(',')).join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function api(path, { method = 'GET', body } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (state.token) headers.Authorization = `Bearer ${state.token}`;

  const res = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok || !payload?.ok) {
    if (res.status === 401 && state.token) {
      state.token = '';
      state.user = null;
      localStorage.removeItem('ob_token');
    }
    const err = new Error(payload?.error?.message || `请求失败 (${res.status})`);
    err.status = res.status;
    err.code = payload?.error?.code;
    throw err;
  }
  return payload.data;
}

function toast(message, kind = 'info') {
  const root = document.getElementById('toast-root');
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => el.classList.add('out'), 2600);
  setTimeout(() => el.remove(), 3100);
}

function flashCopied(button) {
  if (!button || button.dataset.copyFlash) return;
  button.dataset.copyFlash = '1';
  const original = button.textContent;
  button.textContent = '已复制';
  setTimeout(() => {
    button.textContent = original;
    delete button.dataset.copyFlash;
  }, 1400);
}

async function copyText(text, label = '内容', button = null) {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${label}已复制`, 'ok');
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    area.remove();
    toast(`${label}已复制`, 'ok');
  }
  flashCopied(button);
}

function openModal(html, extraClass = '') {
  const root = document.getElementById('modal-root');
  const previousFocus = document.activeElement;
  root.innerHTML = `<dialog class="modal-dialog modal ${extraClass}" closedby="any">${html}</dialog>`;
  const dialog = root.querySelector('dialog');
  dialog.setAttribute('aria-modal', 'true');
  const titleEl = dialog.querySelector('.modal-head h3');
  if (titleEl) {
    if (!titleEl.id) titleEl.id = `modal-title-${Date.now()}`;
    dialog.setAttribute('aria-labelledby', titleEl.id);
  } else {
    dialog.setAttribute('aria-label', '对话框');
  }
  dialog.querySelectorAll('.modal-x').forEach((btn) => {
    if (!btn.hasAttribute('aria-label')) btn.setAttribute('aria-label', '关闭');
  });

  function close() {
    if (dialog.open) dialog.close();
    dialog.remove();
  }

  dialog.addEventListener('click', (event) => {
    if (event.target.closest('[data-modal-x]')) {
      close();
    }
  });

  dialog.addEventListener('close', () => {
    dialog.remove();
    if (previousFocus && previousFocus.isConnected && typeof previousFocus.focus === 'function') {
      previousFocus.focus();
    }
  });

  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => { pressedOutside = outside(e); });
    dialog.addEventListener('pointerup', (e) => { if (pressedOutside && outside(e)) close(); });
  }

  dialog.showModal();
  return { close, el: dialog };
}

function confirmModal({ title, message, confirmText = '确认', danger = false, onConfirm }) {
  const modal = openModal(`
    <div class="modal-head"><h3>${esc(title)}</h3><button class="modal-x" data-modal-x>✕</button></div>
    <p class="confirm-text">${esc(message)}</p>
    <div class="modal-actions">
      <button class="btn btn-ghost" data-modal-x>取消</button>
      <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="confirm-btn">${esc(confirmText)}</button>
    </div>
  `);
  modal.el.querySelector('#confirm-btn').addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    btn.disabled = true;
    try {
      await onConfirm();
      modal.close();
    } catch (err) {
      toast(err.message || '操作失败', 'bad');
      btn.disabled = false;
    }
  });
}

function setFieldError(input, message) {
  if (!input) return;
  const field = input.closest('.field') || input.parentElement;
  if (!field) return;
  let el = field.querySelector('.field-error');
  if (!message) {
    if (el) el.remove();
    input.classList.remove('is-invalid');
    input.removeAttribute('aria-invalid');
    return;
  }
  if (!el) {
    el = document.createElement('div');
    el.className = 'field-error';
    field.appendChild(el);
  }
  el.textContent = message;
  input.classList.add('is-invalid');
  input.setAttribute('aria-invalid', 'true');
}

function clearFieldErrors(scope) {
  if (!scope) return;
  scope.querySelectorAll('.field-error').forEach((el) => el.remove());
  scope.querySelectorAll('.is-invalid').forEach((el) => {
    el.classList.remove('is-invalid');
    el.removeAttribute('aria-invalid');
  });
}

function showFormError(scope, message) {
  if (!scope) return;
  let box = scope.querySelector('.form-error');
  if (!box) {
    box = document.createElement('div');
    box.className = 'form-error';
    box.setAttribute('role', 'alert');
    const anchor = scope.querySelector('.modal-actions') || scope.querySelector('form button[type="submit"]') || scope.lastElementChild;
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(box, anchor);
    else scope.appendChild(box);
  }
  box.textContent = message;
}

function clearFormError(scope) {
  if (!scope) return;
  const box = scope.querySelector('.form-error');
  if (box) box.remove();
}

function enhanceTableScroll() {
  document.querySelectorAll('.table-wrap').forEach((wrap) => {
    const scrollable = wrap.scrollWidth > wrap.clientWidth + 2;
    wrap.classList.toggle('is-scrollable', scrollable);
    if (scrollable) {
      if (!wrap.hasAttribute('tabindex')) wrap.setAttribute('tabindex', '0');
      wrap.setAttribute('role', 'region');
      wrap.setAttribute('aria-label', '可横向滚动的表格');
      const atEnd = wrap.scrollLeft + wrap.clientWidth >= wrap.scrollWidth - 2;
      wrap.classList.toggle('is-at-end', atEnd);
    } else {
      wrap.classList.remove('is-at-end');
    }
  });
}

function initTableScrollEnhance() {
  let scheduled = false;
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      enhanceTableScroll();
    });
  };
  const observer = new MutationObserver(schedule);
  for (const id of ['app', 'modal-root']) {
    const node = document.getElementById(id);
    if (node) observer.observe(node, { childList: true, subtree: true });
  }
  document.addEventListener('scroll', (event) => {
    const target = event.target;
    if (target instanceof Element && target.classList.contains('table-wrap')) {
      const atEnd = target.scrollLeft + target.clientWidth >= target.scrollWidth - 2;
      target.classList.toggle('is-at-end', atEnd);
    }
  }, true);
  window.addEventListener('resize', schedule);
  schedule();
}

function currentPath() {
  return (location.hash.replace(/^#/, '') || '/market').split('?')[0];
}

function navigate(path) {
  if (currentPath() === path) {
    render();
  } else {
    location.hash = `#${path}`;
  }
}

function statCard(label, value, sub = '') {
  return `
    <div class="stat-card">
      <div class="stat-label">${esc(label)}</div>
      <div class="stat-value">${value}</div>
      ${sub ? `<div class="stat-sub">${esc(sub)}</div>` : ''}
    </div>`;
}

function txTable(transactions) {
  if (!transactions.length) return `<div class="empty">暂无交易记录</div>`;
  const typeLabel = { recharge: '充值', consume: '消费', adjust: '调整', refund: '退款', coupon: '兑换', referral: '返佣' };
  return `
    <div class="table-wrap">
      <table>
        <thead><tr><th>时间</th><th>类型</th><th>说明</th><th class="num">金额</th><th class="num">余额</th></tr></thead>
        <tbody>
          ${transactions.map((t) => `
            <tr>
              <td>${fmtDateTime(t.createdAt)}</td>
              <td><span class="badge tx-${esc(t.type)}">${typeLabel[t.type] || esc(t.type)}</span></td>
              <td>${esc(t.note || t.ref || '-')}</td>
              <td class="num ${t.amountMicro >= 0 ? 'pos' : 'neg'}">${t.amountMicro >= 0 ? '+' : '-'}¥${yuanAmount(t.amountMicro)}</td>
              <td class="num">¥${yuan(t.balanceAfterMicro)}</td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}

function renderNav() {
  const path = currentPath();
  const user = state.user;
  const links = [
    ['/market', '算力市场'],
    ['/overseas', '出海方案'],
    ['/console', '控制台'],
    ['/wallet', '钱包'],
  ];
  if (user?.role === 'admin') links.push(['/admin', '管理后台']);

  const navHtml = links
    .map(([p, label]) => `<a href="#${p}" class="nav-link ${path === p ? 'active' : ''}"${path === p ? ' aria-current="page"' : ''}>${label}</a>`)
    .join('');

  const unread = Number(state.unreadNotifications || 0);
  const bellIcon = '<svg class="notif-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>';
  const notifBtn = `<button class="btn btn-ghost btn-sm notif-btn" data-action="open-notifications" aria-label="消息通知" title="消息通知">${bellIcon}${unread > 0 ? `<span class="notif-dot">${unread > 99 ? '99+' : unread}</span>` : ''}</button>`;
  const rightHtml = user
    ? `<div class="nav-user">
         ${notifBtn}
         <span class="balance-chip">余额 ¥${yuan(user.balanceMicro)}</span>
         <span class="phone-chip">${esc(maskPhone(user.phone))}</span>
         <button class="btn btn-ghost btn-sm" data-action="logout">退出</button>
       </div>`
    : `<a href="#/login" class="btn btn-primary btn-sm">登录 / 注册</a>`;

  document.getElementById('topbar').innerHTML = `
    <div class="topbar-inner">
      <a class="brand" href="#/market"><span class="brand-mark">▲</span><span>OpenB300 <em>环球算力</em></span></a>
      <nav class="nav">${navHtml}</nav>
      ${rightHtml}
    </div>`;
}

/* ---------- Market ---------- */

function isBlackwellOffering(o) {
  return ['b300', 'b200'].includes(o.gpuModel.code);
}

function offerCardHtml(o) {
  const soldOut = o.stockAvailable <= 0;
  const perMinute = (o.priceHourMicro / 1_000_000 / 60).toFixed(3);
  const totalVram = o.totalVramGb || (o.gpuModel.vramGb * o.gpuCount);
  const isCluster = o.gpuCount > 1;
  const isFlagship = isBlackwellOffering(o);
  const inCompare = state.compareIds.includes(o.id);
  return `
    <article class="offer-card ${soldOut ? 'sold-out' : ''} ${isFlagship ? 'flagship' : ''} ${inCompare ? 'compared' : ''}">
      <div class="offer-top">
        <span class="region">${regionHtml(o.region)}${o.region.latencyCnMs ? `<span class="latency-chip">~${o.region.latencyCnMs}ms</span>` : ''}</span>
        <div class="offer-badges">
          ${isCluster ? `<span class="badge badge-cluster">${o.gpuCount}卡整机</span>` : ''}
          <span class="badge ${o.provider.kind === 'owned' ? 'badge-owned' : 'badge-upstream'}">${o.provider.kind === 'owned' ? '自营' : esc(o.provider.name)}</span>
        </div>
      </div>
      <h3 class="offer-gpu">${isCluster ? `${o.gpuCount}× ` : ''}${esc(o.gpuModel.name)} <span>${totalVram}GB${isFlagship ? ' HBM3e' : ''}</span></h3>
      <div class="offer-title">${esc(o.title)}</div>
      <div class="offer-specs">
        <div><b>${o.gpuCount}× GPU</b><span>显卡</span></div>
        <div><b>${o.vcpu} 核</b><span>CPU</span></div>
        <div><b>${o.ramGb}GB</b><span>内存</span></div>
        <div><b>${o.diskGb >= 1000 ? `${(o.diskGb / 1000).toFixed(o.diskGb % 1000 ? 1 : 0)}TB` : `${o.diskGb}GB`}</b><span>硬盘</span></div>
      </div>
      <div class="offer-tags">${o.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>
      <div class="offer-foot">
        <div class="price">
          <b>¥${yuan(o.priceHourMicro)}</b>
          <span>/小时 ${o.priceHourUsd ? `<em class="usd-ref">约 $${o.priceHourUsd.toFixed(2)}</em>` : ''}</span>
          <small>约 ¥${perMinute}/分钟</small>
        </div>
        <div class="offer-foot-btns">
          <button class="btn btn-ghost btn-sm ${inCompare ? 'is-compared' : ''}" data-action="toggle-compare" data-offering="${o.id}">${inCompare ? '已选对比' : '对比'}</button>
          <button class="btn btn-primary" data-action="rent" data-offering="${o.id}" ${soldOut ? 'disabled' : ''}>${soldOut ? '已售罄' : '立即租用'}</button>
        </div>
      </div>
      <div class="stock-line">${soldOut ? '暂无可用资源' : `可用 ${o.stockAvailable} 台 · ${esc(o.region.networkRoute || '余额不足自动停机')}`}</div>
    </article>`;
}

function openCompareModal() {
  const items = state.compareIds
    .map((id) => state.catalog?.offerings?.find((o) => o.id === id))
    .filter(Boolean);
  if (items.length < 2) {
    toast('请至少选择 2 款算力进行对比', 'warn');
    return;
  }
  const usdRate = state.catalog?.usdExchangeRate || 7.25;
  const rows = [
    ['显卡与总显存', (o) => `<b>${o.gpuCount}× ${esc(o.gpuModel.name)}</b><div class="muted small">${o.totalVramGb || o.gpuModel.vramGb * o.gpuCount}GB</div>`],
    ['地区与国内延迟', (o) => `${regionHtml(o.region)}<div class="muted small">~${o.region.latencyCnMs || 120}ms · ${esc(o.region.networkRoute || '-')}</div>`],
    ['合规与来源', (o) => `${o.provider.kind === 'owned' ? '自营节点' : esc(o.provider.name)}<div class="muted small">${esc(o.region.compliance || '-')}</div>`],
    ['CPU / 内存 / 硬盘', (o) => `<span class="mono small">${o.vcpu}核 / ${o.ramGb}GB / ${o.diskGb}GB</span>`],
    ['按秒时价（RMB / USD）', (o) => `<b class="mono">¥${yuan(o.priceHourMicro)}/时</b><div class="muted small">≈ $${(o.priceHourMicro / 1_000_000 / usdRate).toFixed(2)}/时</div>`],
    ['24h 日均 / 30天估算', (o) => {
      const day = (o.priceHourMicro / 1_000_000) * 24;
      return `<span class="mono">¥${Math.round(day).toLocaleString('zh-CN')}/天</span><div class="muted small">月约 ¥${Math.round(day * 30).toLocaleString('zh-CN')}</div>`;
    }],
    ['当前可用库存', (o) => `<span class="mono">${o.stockAvailable} / ${o.stockTotal} 台</span>`],
  ];
  const modal = openModal(`
    <div class="modal-head"><h3>算力规格横向对比（${items.length} 款）</h3><button class="modal-x" data-modal-x aria-label="关闭">✕</button></div>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>对比维度</th>
            ${items.map((o) => `<th>${esc(o.title)}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${rows.map(([label, fn]) => `<tr><td class="muted small">${esc(label)}</td>${items.map((o) => `<td>${fn(o)}</td>`).join('')}</tr>`).join('')}
          <tr>
            <td class="muted small">快速下单</td>
            ${items.map((o) => `<td><button class="btn btn-primary btn-sm" data-compare-rent="${o.id}" ${o.stockAvailable <= 0 ? 'disabled' : ''}>${o.stockAvailable <= 0 ? '已售罄' : '立即租用'}</button></td>`).join('')}
          </tr>
        </tbody>
      </table>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" id="compare-clear">清空对比</button>
      <button class="btn btn-primary" data-modal-x>关闭</button>
    </div>
  `, 'wide');

  modal.el.querySelectorAll('[data-compare-rent]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const offering = items.find((x) => x.id === Number(btn.dataset.compareRent));
      if (offering) {
        modal.close();
        openRentModal(offering);
      }
    });
  });
  modal.el.querySelector('#compare-clear')?.addEventListener('click', () => {
    state.compareIds = [];
    modal.close();
    render();
  });
}

async function viewMarket(root) {
  root.innerHTML = `<div class="loading">正在加载全球算力资源…</div>`;
  if (!state.catalog) state.catalog = await api('/api/catalog');
  const { regions, gpuModels, offerings } = state.catalog;
  const totalStock = offerings.reduce((sum, item) => sum + item.stockAvailable, 0);
  const b300Stock = offerings.filter((item) => isBlackwellOffering(item)).reduce((sum, item) => sum + item.stockAvailable, 0);

  const preset = state.marketPreset || {};
  state.marketPreset = null;
  const filter = {
    scenario: preset.scenario || 'all',
    region: preset.region || '',
    gpu: preset.gpu || '',
    kind: '',
    q: '',
    inStock: false,
    sort: preset.sort || 'featured',
  };

  const scenarios = [
    ['all', '全部算力'],
    ['blackwell', `B300 / B200 旗舰 (${offerings.filter(isBlackwellOffering).length})`],
    ['cluster', '8卡整机集群'],
    ['apac', '亚太低延迟'],
    ['global-compliance', '欧美合规出海'],
    ['value', '高性价比入门'],
  ];

  root.innerHTML = `
    <section class="hero">
      <div class="hero-badge">BLACKWELL ULTRA B300 · 面向国内 AI 团队的全球算力出海平台</div>
      <h1>国内团队出海，按秒租用全球 B300 算力</h1>
      <p class="hero-sub">汇聚美国、东京、新加坡、法兰克福与香港的 B300 / B200 / H200 旗舰卡与 8 卡 NVLink 整机。人民币计价、支付宝 / 微信 / 对公充值、支持国内增值税发票，免海外信用卡与跨境运维门槛。</p>
      <div class="hero-actions">
        <button class="btn btn-primary" data-action="jump-b300">浏览 B300 / B200 旗舰卡</button>
        <a class="btn btn-ghost" href="#/overseas">出海方案与集群预约</a>
      </div>
      <div class="hero-pills">
        <span class="pill">B300 288GB HBM3e · 可用 ${b300Stock} 节点</span>
        <span class="pill">¥ 人民币计价 · 按秒计费</span>
        <span class="pill">可开国内增值税专票</span>
        <span class="pill">${regions.length} 大全球区域 · ${gpuModels.length} 种卡型 · 共 ${totalStock} 台可用</span>
      </div>
    </section>

    <section class="pillars-grid" aria-label="出海核心优势">
      <div class="pillar-card">
        <div class="pillar-k">01 · 旗舰算力直供</div>
        <div class="pillar-t">B300 288GB & 8卡整机</div>
        <p class="muted small">单卡 288GB HBM3e，支持 FP4 高吞吐推理；8×B300 2304GB NVLink 整机满足大模型全量训练。</p>
      </div>
      <div class="pillar-card">
        <div class="pillar-k">02 · 财务合规无障碍</div>
        <div class="pillar-t">人民币结算 · 国内开票</div>
        <p class="muted small">告别海外美卡拒付与外汇核销难题，支持支付宝/微信/企业对公充值，一键申请国内增值税发票。</p>
      </div>
      <div class="pillar-card">
        <div class="pillar-k">03 · 跨境研发提速</div>
        <div class="pillar-t">国内直连低延迟线路</div>
        <p class="muted small">香港 ~28ms、东京 ~58ms、新加坡 ~68ms、美西 CN2 GIA 优化，研发 SSH 与模型同步更稳定。</p>
      </div>
      <div class="pillar-card">
        <div class="pillar-k">04 · 数据合规出海</div>
        <div class="pillar-t">欧盟 GDPR / 北美 SOC2</div>
        <p class="muted small">按目标市场就近部署推理与微调节点，满足海外客户的数据本地化与低延迟访问要求。</p>
      </div>
    </section>

    <section class="scenario-tabs" role="tablist" aria-label="快捷场景筛选">
      ${scenarios.map(([key, label]) => `<button class="scenario-tab ${filter.scenario === key ? 'active' : ''}" data-action="scenario-tab" data-scenario="${key}" role="tab" aria-selected="${filter.scenario === key}">${esc(label)}</button>`).join('')}
    </section>

    <section class="filter-bar">
      <select data-filter="region" aria-label="按地区筛选">
        <option value="">全部地区</option>
        ${regions.map((r) => `<option value="${esc(r.code)}" ${filter.region === r.code ? 'selected' : ''}>${esc(regionCode(r))} · ${esc(r.name)} (~${r.latencyCnMs}ms)</option>`).join('')}
      </select>
      <select data-filter="gpu" aria-label="按显卡筛选">
        <option value="">全部显卡</option>
        ${gpuModels.map((m) => `<option value="${esc(m.code)}" ${filter.gpu === m.code ? 'selected' : ''}>${esc(m.name)} ${m.vramGb}GB</option>`).join('')}
      </select>
      <select data-filter="kind" aria-label="按来源筛选">
        <option value="">全部来源</option>
        <option value="owned">自营节点</option>
        <option value="upstream">上游算力</option>
      </select>
      <select data-filter="sort" aria-label="排序方式">
        <option value="featured" ${filter.sort === 'featured' ? 'selected' : ''}>默认推荐（B300 优先）</option>
        <option value="price" ${filter.sort === 'price' ? 'selected' : ''}>价格从低到高</option>
        <option value="vram" ${filter.sort === 'vram' ? 'selected' : ''}>总显存从大到小</option>
        <option value="stock" ${filter.sort === 'stock' ? 'selected' : ''}>库存从多到少</option>
      </select>
      <input type="search" data-filter="q" placeholder="搜索地区 / B300 / NVLink / GDPR" aria-label="搜索算力">
      <label class="check"><input type="checkbox" data-filter="inStock"> 仅看有货</label>
    </section>
    <section id="offering-grid" class="offering-grid"></section>
    <div id="compare-dock"></div>
    <section class="overseas-cta-bar">
      <div>
        <h3>需要 16 卡 / 64 卡以上 B300 专属集群或对公月结？</h3>
        <p class="muted small">支持 InfiniBand 组网、跨境专线打通、欧盟 GDPR / 北美合规机房定制与企业大额对公结算。</p>
      </div>
      <a class="btn btn-primary" href="#/overseas">预约出海集群方案</a>
    </section>
  `;

  const grid = root.querySelector('#offering-grid');
  const dock = root.querySelector('#compare-dock');

  function paintCompareDock() {
    if (!dock) return;
    const selected = state.compareIds
      .map((id) => state.catalog?.offerings?.find((o) => o.id === id))
      .filter(Boolean);
    if (!selected.length) {
      dock.innerHTML = '';
      return;
    }
    dock.innerHTML = `
      <div class="compare-dock">
        <div class="compare-dock-items">
          <span class="mono small">已选对比 (${selected.length}/3)</span>
          ${selected.map((o) => `<span class="pill">${o.gpuCount > 1 ? `${o.gpuCount}× ` : ''}${esc(o.gpuModel.name)} · ${esc(o.region.name)}</span>`).join('')}
        </div>
        <div class="compare-dock-actions">
          <button class="btn btn-ghost btn-sm" data-action="clear-compare">清空</button>
          <button class="btn btn-primary btn-sm" data-action="open-compare" ${selected.length < 2 ? 'disabled' : ''}>对比规格 (${selected.length})</button>
        </div>
      </div>`;
  }

  function paint() {
    const keyword = filter.q.trim().toLowerCase();
    const list = state.catalog.offerings.filter((o) => {
      if (filter.scenario === 'blackwell' && !isBlackwellOffering(o)) return false;
      if (filter.scenario === 'cluster' && o.gpuCount < 4) return false;
      if (filter.scenario === 'apac' && !['ap-hk', 'ap-tokyo', 'ap-singapore'].includes(o.region.code)) return false;
      if (filter.scenario === 'global-compliance' && !['us-west', 'us-east', 'eu-fra'].includes(o.region.code)) return false;
      if (filter.scenario === 'value' && o.priceHourMicro > 5_000_000) return false;
      if (filter.region && o.region.code !== filter.region) return false;
      if (filter.gpu && o.gpuModel.code !== filter.gpu) return false;
      if (filter.kind && o.provider.kind !== filter.kind) return false;
      if (filter.inStock && o.stockAvailable <= 0) return false;
      if (keyword) {
        const haystack = `${o.title} ${o.region.name} ${o.region.country} ${o.region.compliance || ''} ${o.gpuModel.name} ${o.provider.name} ${o.tags.join(' ')}`.toLowerCase();
        if (!haystack.includes(keyword)) return false;
      }
      return true;
    });
    list.sort((a, b) => {
      if (filter.sort === 'stock') return b.stockAvailable - a.stockAvailable;
      if (filter.sort === 'vram') return (b.totalVramGb || b.gpuModel.vramGb) - (a.totalVramGb || a.gpuModel.vramGb) || a.priceHourMicro - b.priceHourMicro;
      if (filter.sort === 'featured') {
        const score = (x) => (x.gpuModel.code === 'b300' ? 3 : x.gpuModel.code === 'b200' ? 2 : x.gpuCount > 1 ? 1 : 0);
        return score(b) - score(a) || a.priceHourMicro - b.priceHourMicro;
      }
      return a.priceHourMicro - b.priceHourMicro;
    });
    if (!list.length) {
      grid.innerHTML = `<div class="empty">没有符合条件的算力资源，换个筛选条件试试。</div>`;
      return;
    }
    grid.innerHTML = list.map(offerCardHtml).join('');
    paintCompareDock();
  }

  root.querySelectorAll('[data-filter]').forEach((control) => {
    const apply = () => {
      const key = control.dataset.filter;
      filter[key] = control.type === 'checkbox' ? control.checked : control.value;
      paint();
    };
    const eventName = control.tagName === 'SELECT' || control.type === 'checkbox' ? 'change' : 'input';
    control.addEventListener(eventName, apply);
  });

  on('scenario-tab', (el) => {
    filter.scenario = el.dataset.scenario;
    root.querySelectorAll('.scenario-tab').forEach((btn) => {
      const active = btn.dataset.scenario === filter.scenario;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    paint();
  });

  on('jump-b300', () => {
    filter.scenario = 'blackwell';
    root.querySelectorAll('.scenario-tab').forEach((btn) => {
      const active = btn.dataset.scenario === 'blackwell';
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    paint();
    grid.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  on('toggle-compare', (el) => {
    const id = Number(el.dataset.offering);
    if (state.compareIds.includes(id)) {
      state.compareIds = state.compareIds.filter((x) => x !== id);
    } else {
      if (state.compareIds.length >= 3) {
        toast('最多同时对比 3 款算力', 'warn');
        return;
      }
      state.compareIds = [...state.compareIds, id];
    }
    paint();
  });

  on('clear-compare', () => {
    state.compareIds = [];
    paint();
  });

  on('open-compare', () => openCompareModal());

  on('rent', (el) => {
    const offering = state.catalog.offerings.find((o) => o.id === Number(el.dataset.offering));
    if (offering) openRentModal(offering);
  });

  paint();
}

async function openRentModal(o, preset = {}) {
  if (!state.user) {
    toast('请先登录后再租用', 'warn');
    navigate('/login');
    return;
  }

  let sshKeys = state.sshKeys;
  if (!sshKeys) {
    try {
      const res = await api('/api/ssh-keys');
      sshKeys = res.items || [];
      state.sshKeys = sshKeys;
    } catch {
      sshKeys = [];
    }
  }

  const images = state.catalog?.images || [];
  const defaultImage = preset.image || (isBlackwellOffering(o) ? 'pytorch-cu128' : 'pytorch');
  const defaultName = preset.name || `${o.gpuCount > 1 ? `${o.gpuCount}x` : ''}${o.gpuModel.name} · ${o.region.name}`;
  const totalVram = o.totalVramGb || (o.gpuModel.vramGb * o.gpuCount);
  const estimateFor = (hours) => {
    const micro = Math.round(o.priceHourMicro * Number(hours || 0));
    const usd = ((micro / 1_000_000) / (state.catalog?.usdExchangeRate || 7.25)).toFixed(2);
    return `¥${yuan(micro)}（约 $${usd}）`;
  };
  const modal = openModal(`
    <div class="modal-head"><h3>租用算力</h3><button class="modal-x" data-modal-x aria-label="关闭">✕</button></div>
    <div class="rent-summary">
      <div class="rent-gpu">${regionHtml(o.region)} · ${o.gpuCount > 1 ? `${o.gpuCount}× ` : ''}${esc(o.gpuModel.name)} ${totalVram}GB</div>
      <div class="muted">${o.provider.kind === 'owned' ? '自营节点' : esc(o.provider.name)} · ${esc(o.title)}</div>
      <div class="rent-specs">${o.gpuCount}× GPU · ${o.vcpu} 核 CPU · ${o.ramGb}GB 内存 · ${o.diskGb}GB 持久化硬盘</div>
      ${o.region.networkRoute ? `<div class="muted small" style="margin-top:4px">链路：${esc(o.region.networkRoute)}（国内直连约 ${o.region.latencyCnMs}ms）</div>` : ''}
    </div>
    <label class="field"><span>实例名称</span><input id="rent-name" maxlength="40" value="${esc(defaultName)}"></label>
    <label class="field"><span>运行环境 / 镜像</span>
      <select id="rent-image">
        ${images.map((img) => `<option value="${esc(img.code)}" ${img.code === defaultImage ? 'selected' : ''}>${esc(img.name)} · ${esc(img.desc)}</option>`).join('')}
      </select>
    </label>
    <label class="field"><span>SSH 免密登录公钥（可选）</span>
      <select id="rent-ssh-key">
        <option value="">不注入（使用默认密钥 / 密码）</option>
        ${sshKeys.map((k) => `<option value="${k.id}">${esc(k.name)} (${esc(k.fingerprint.slice(0, 18))}…)</option>`).join('')}
      </select>
    </label>
    <div class="form-grid">
      <label class="field"><span>预计运行时长（小时）</span><input id="rent-hours" type="number" min="0.1" step="0.1" value="1"></label>
      <label class="field"><span>定时关机（小时，0 不限）</span><input id="rent-auto-stop" type="number" min="0" max="720" step="0.5" value="0"></label>
    </div>
    <div class="rent-estimate">预估费用 <b id="rent-estimate">${estimateFor(1)}</b><span>· 按秒计费</span></div>
    <div class="rent-balance">当前余额 <b>¥${yuan(state.user.balanceMicro)}</b> · 约可运行 <b>${fmtDuration(supportDurationMs(state.user.balanceMicro, o.priceHourMicro))}</b> <a href="#/wallet" data-modal-x class="link">去充值</a></div>
    <div class="modal-actions">
      <button class="btn btn-ghost" data-modal-x>取消</button>
      <button class="btn btn-primary" id="rent-confirm">确认租用</button>
    </div>
    <p class="hint">演示环境使用模拟节点，确认后约 1~2 秒自动开机。</p>
  `);

  const hoursInput = modal.el.querySelector('#rent-hours');
  const estimateEl = modal.el.querySelector('#rent-estimate');
  hoursInput.addEventListener('input', () => {
    estimateEl.textContent = estimateFor(hoursInput.value);
  });

  const confirmBtn = modal.el.querySelector('#rent-confirm');
  confirmBtn.addEventListener('click', async () => {
    clearFormError(modal.el);
    confirmBtn.disabled = true;
    confirmBtn.textContent = '正在调度节点…';
    try {
      const name = modal.el.querySelector('#rent-name').value.trim();
      const image = modal.el.querySelector('#rent-image')?.value || defaultImage;
      const autoStopHours = Number(modal.el.querySelector('#rent-auto-stop')?.value || 0);
      const sshKeyId = modal.el.querySelector('#rent-ssh-key')?.value || '';
      await api('/api/instances', {
        method: 'POST',
        body: { offeringId: o.id, name, image, autoStopHours, sshKeyId: sshKeyId ? Number(sshKeyId) : undefined },
      });
      state.catalog = null;
      modal.close();
      toast('实例正在创建，即将分配到全球节点', 'ok');
      navigate('/console');
      setTimeout(() => {
        refreshConsole().catch(() => {});
      }, 2200);
    } catch (err) {
      if (err.code === 'OFFERING_NOT_FOUND') {
        state.catalog = null;
        modal.close();
        toast(err.message, 'bad');
        navigate('/market');
        return;
      }
      showFormError(modal.el, err.message);
      confirmBtn.disabled = false;
      confirmBtn.textContent = '确认租用';
    }
  });
}

/* ---------- Overseas Solutions & B300 Cluster ---------- */

async function viewOverseas(root) {
  root.innerHTML = `<div class="loading">正在加载出海方案与 B300 选型数据…</div>`;
  if (!state.catalog) state.catalog = await api('/api/catalog');
  const { regions, templates = [], offerings = [], usdExchangeRate = 7.25 } = state.catalog;

  let myInquiries = [];
  if (state.user) {
    try {
      myInquiries = (await api('/api/inquiries/mine')).items || [];
    } catch {
      myInquiries = [];
    }
  }

  const gpuCompare = [
    { model: 'B300', arch: 'Blackwell Ultra', vram: '288GB HBM3e', cluster8: '2,304GB NVLink', fp4: 'FP4 推理吞吐 2.5× H200', priceRmb: 36.8, bestFor: '671B 满血推理、多模态旗舰训练、美亚高并发出海 API' },
    { model: 'B200', arch: 'Blackwell', vram: '192GB HBM3e', cluster8: '1,536GB NVLink', fp4: 'FP4 / FP8 原生加速', priceRmb: 29.8, bestFor: '千亿模型微调、欧美主干高性价比 Blackwell 部署' },
    { model: 'H200', arch: 'Hopper', vram: '141GB HBM3e', cluster8: '1,128GB NVLink', fp4: 'FP8 / BF16 成熟生态', priceRmb: 25.9, bestFor: '已有 Hopper 代码无缝迁移、稳定生产推理' },
    { model: 'H100', arch: 'Hopper', vram: '80GB HBM3', cluster8: '640GB NVLink', fp4: 'BF16 / FP8 通用主力', priceRmb: 16.8, bestFor: '70B 以下模型训练与 LoRA 批量微调' },
    { model: 'RTX 5090', arch: 'Blackwell 消费级', vram: '32GB GDDR7', cluster8: '单卡弹性扩容', fp4: 'FP4 轻量推理', priceRmb: 2.9, bestFor: '文生图/视频生成、AI Agent 出海 MVP 验证' },
    { model: 'RTX 4090', arch: 'Ada', vram: '24GB GDDR6X', cluster8: '单卡走量', fp4: '极致单位成本', priceRmb: 1.59, bestFor: 'ComfyUI 出海应用、轻量模型推理与开发测试' },
  ];

  const inquiryStatusLabel = { new: '待顾问联系', contacted: '已联系对接', quoted: '已出具方案', closed: '已完成' };

  root.innerHTML = `
    <div class="page-head">
      <div>
        <h1>B300 算力出海方案</h1>
        <p class="muted">专为国内大模型、AI 应用与具身智能团队打造：全球 B300 集群直供 · 人民币结算开票 · 跨境低延迟与合规落地</p>
      </div>
      <div class="page-actions">
        <a class="btn btn-ghost btn-sm" href="#/market">直接去租用</a>
        <button class="btn btn-primary btn-sm" data-action="scroll-inquiry">预约 B300 集群</button>
      </div>
    </div>

    <section class="panel" style="margin-bottom:18px">
      <div class="panel-head">
        <div>
          <h3>B300 / 出海业务一键部署模板</h3>
          <span class="muted small">预配置 Blackwell CUDA 12.8 / FP4 推理与分布式训练环境，开箱即用</span>
        </div>
      </div>
      <div class="template-grid">
        ${templates.map((tpl) => `
          <article class="template-card">
            <div class="template-head">
              <b>${esc(tpl.title)}</b>
              <span class="badge badge-owned">${esc(tpl.badge)}</span>
            </div>
            <p class="muted small">${esc(tpl.desc)}</p>
            <div class="ssh-box"><code>${esc(tpl.startCmd)}</code><button class="btn btn-ghost btn-sm" data-action="copy" data-text="${esc(tpl.startCmd)}" data-label="启动命令">复制</button></div>
            <div class="template-foot">
              <span class="mono small muted">推荐：${tpl.minGpuCount}× ${esc(tpl.gpuCode.toUpperCase())}</span>
              <button class="btn btn-primary btn-sm" data-action="deploy-template" data-code="${esc(tpl.code)}">按此模板租用</button>
            </div>
          </article>`).join('')}
      </div>
    </section>

    <section class="panel" style="margin-bottom:18px">
      <div class="panel-head">
        <h3>旗舰卡型出海选型对比（B300 vs B200 vs H200 / H100）</h3>
        <span class="muted small">参考汇率 1 USD ≈ ¥${usdExchangeRate}</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>卡型</th>
              <th>架构</th>
              <th>单卡显存</th>
              <th>8卡整机显存</th>
              <th>核心算力特性</th>
              <th class="num">按需参考价</th>
              <th>推荐出海场景</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            ${gpuCompare.map((g) => `
              <tr>
                <td><b>${esc(g.model)}</b></td>
                <td>${esc(g.arch)}</td>
                <td class="mono">${esc(g.vram)}</td>
                <td class="mono">${esc(g.cluster8)}</td>
                <td>${esc(g.fp4)}</td>
                <td class="num mono">¥${g.priceRmb.toFixed(2)}/时<div class="muted small">≈ $${(g.priceRmb / usdExchangeRate).toFixed(2)}</div></td>
                <td class="small">${esc(g.bestFor)}</td>
                <td class="ops"><button class="btn btn-ghost btn-sm" data-action="filter-market-gpu" data-gpu="${esc(g.model.toLowerCase().replace(/\s+/g, ''))}">查看节点</button></td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </section>

    <section class="panel" style="margin-bottom:18px">
      <div class="panel-head">
        <div>
          <h3>全球 6 大出海区域 · 实时延迟与合规矩阵</h3>
          <span class="muted small" id="probe-status">点击右侧按钮实时探测各区域国内直连 RTT 与带宽表现</span>
        </div>
        <button class="btn btn-ghost btn-sm" data-action="probe-regions" id="probe-btn">实时测速探测</button>
      </div>
      <div class="region-matrix" id="region-matrix">
        ${regions.map((r) => `
          <div class="region-card" data-region-card="${esc(r.code)}">
            <div class="region-card-head">
              <span class="region">${regionHtml(r)}</span>
              <span class="latency-chip" data-rtt="${esc(r.code)}">国内直连 ~${r.latencyCnMs}ms</span>
            </div>
            <div class="region-meta">
              <div><span>网络线路</span><b>${esc(r.networkRoute)}</b></div>
              <div><span>数据合规</span><b>${esc(r.compliance)}</b></div>
              <div><span>适用业务</span><b>${esc(r.bestFor)}</b></div>
              <div data-bw="${esc(r.code)}" class="small muted"></div>
            </div>
            <button class="btn btn-ghost btn-sm btn-block" data-action="filter-market-region" data-region="${esc(r.code)}">查看该区域可用卡</button>
          </div>`).join('')}
      </div>
    </section>

    <section class="overseas-split">
      <section class="panel">
        <div class="panel-head">
          <h3>出海算力成本估算器</h3>
          <span class="muted small">快速对比按秒按需与包月预留预算</span>
        </div>
        <div class="form-grid">
          <label class="field"><span>目标卡型</span>
            <select id="calc-gpu">
              ${gpuCompare.map((g) => `<option value="${g.priceRmb}" data-model="${esc(g.model)}">${esc(g.model)}（¥${g.priceRmb.toFixed(2)}/卡/时）</option>`).join('')}
            </select>
          </label>
          <label class="field"><span>GPU 卡数</span>
            <select id="calc-count">
              <option value="1">1 卡（单卡验证 / 推理）</option>
              <option value="4">4 卡（中小模型微调）</option>
              <option value="8" selected>8 卡（单机 NVLink 整机）</option>
              <option value="16">16 卡（2 节点 IB 集群）</option>
              <option value="32">32 卡（4 节点训练集群）</option>
              <option value="64">64 卡（8 节点大规模集群）</option>
            </select>
          </label>
          <label class="field"><span>每日运行时长（小时）</span>
            <input id="calc-hours" type="number" min="1" max="24" step="1" value="24">
          </label>
          <label class="field"><span>周期天数</span>
            <input id="calc-days" type="number" min="1" max="365" step="1" value="30">
          </label>
        </div>
        <div class="calc-result" id="calc-result"></div>
        <div class="calc-actions">
          <button class="btn btn-ghost btn-sm" id="calc-to-inquiry">将此配置填入右侧预约单</button>
          <a class="btn btn-primary btn-sm" href="#/market">按秒现开现用</a>
        </div>
      </section>

      <section class="panel" id="inquiry-section">
        <div class="panel-head">
          <h3>企业出海 / B300 集群定制预约</h3>
          <span class="muted small">支持对公月结 · 专属专线 · 增值税专票</span>
        </div>
        <form data-form="inquiry" novalidate>
          <div class="form-grid">
            <label class="field"><span>企业 / 团队名称</span><input name="company" maxlength="80" placeholder="例如：星海智算科技" required></label>
            <label class="field"><span>联系人</span><input name="contactName" maxlength="40" placeholder="您的称呼" required></label>
          </div>
          <label class="field"><span>联系方式（手机 / 微信 / 企业邮箱）</span><input name="contactInfo" maxlength="80" value="${esc(state.user?.phone || '')}" placeholder="138xxxx0000 或微信号" required></label>
          <div class="form-grid">
            <label class="field"><span>目标出海区域</span>
              <select name="targetMarket">
                <option value="北美（美西 / 美东）">北美（美西 / 美东）</option>
                <option value="欧洲（法兰克福 GDPR）">欧洲（法兰克福 GDPR）</option>
                <option value="日韩（东京低延迟）">日韩（东京低延迟）</option>
                <option value="东南亚（新加坡）">东南亚（新加坡）</option>
                <option value="全球多活部署">全球多活部署</option>
              </select>
            </label>
            <label class="field"><span>需求卡型</span>
              <select name="gpuModel" id="inq-gpu">
                <option value="B300">B300 288GB (Blackwell Ultra)</option>
                <option value="B200">B200 192GB (Blackwell)</option>
                <option value="H200">H200 141GB</option>
                <option value="H100">H100 80GB</option>
                <option value="RTX 5090 / 4090">RTX 5090 / 4090 推理池</option>
                <option value="混合集群">混合集群定制</option>
              </select>
            </label>
            <label class="field"><span>需求卡数</span><input name="gpuCount" id="inq-count" type="number" min="1" max="4096" value="8" required></label>
            <label class="field"><span>预计月预算</span>
              <select name="budgetMonth">
                <option value="5万以内/月">¥5万以内 / 月</option>
                <option value="5万-20万/月" selected>¥5万 - ¥20万 / 月</option>
                <option value="20万-100万/月">¥20万 - ¥100万 / 月</option>
                <option value="100万以上/月">¥100万以上 / 月</option>
              </select>
            </label>
          </div>
          <label class="field"><span>业务场景与补充说明</span><textarea name="notes" rows="3" maxlength="500" placeholder="例如：需要 16 卡 B300 InfiniBand 互联、国内对公付款开专票、期望美西机房 1 周内交付"></textarea></label>
          <button class="btn btn-primary btn-block" type="submit">提交出海集群预约</button>
        </form>
      </section>
    </section>

    ${state.user ? `
      <section class="panel" style="margin-top:18px">
        <div class="panel-head"><h3>我的集群预约记录</h3><span class="muted small">共 ${myInquiries.length} 条</span></div>
        ${myInquiries.length ? `
          <div class="table-wrap">
            <table>
              <thead><tr><th>编号</th><th>企业 / 团队</th><th>需求配置</th><th>目标区域</th><th>月预算</th><th>状态</th><th>顾问备注</th><th>提交时间</th></tr></thead>
              <tbody>
                ${myInquiries.map((q) => `
                  <tr>
                    <td class="mono">#${q.id}</td>
                    <td>${esc(q.company)}</td>
                    <td class="mono">${q.gpuCount}× ${esc(q.gpuModel)}</td>
                    <td>${esc(q.targetMarket)}</td>
                    <td>${esc(q.budgetMonth || '-')}</td>
                    <td><span class="badge ${q.status === 'quoted' || q.status === 'closed' ? 'online' : 'provisioning'}">${inquiryStatusLabel[q.status] || esc(q.status)}</span></td>
                    <td class="small">${esc(q.adminNote || '等待顾问跟进')}</td>
                    <td>${fmtDateTime(q.createdAt)}</td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>` : `<div class="empty">还没有提交过集群预约记录。</div>`}
      </section>` : ''}

    <section class="panel" style="margin-top:18px">
      <div class="panel-head">
        <h3>直连海外原厂 vs OpenB300 环球算力</h3>
        <span class="muted small">国内团队出海租用 B300 / H200 的核心效率差异</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>对比维度</th><th>直连海外云原厂</th><th>OpenB300 环球算力</th></tr></thead>
          <tbody>
            <tr><td><b>付款与外汇</b></td><td class="muted">需海外公司实体 / 美元信用卡，易触发风控封号</td><td><b>人民币结算</b>（支付宝 / 微信 / 企业对公最高 ¥50 万）</td></tr>
            <tr><td><b>财务合规入账</b></td><td class="muted">仅有英文 Invoice，国内财务难以抵扣与报销</td><td><b>国内增值税专用 / 普通发票</b>，线上按充值额度一键开具</td></tr>
            <tr><td><b>B300 稀缺库存</b></td><td class="muted">单家供应商常缺货或要求年付起签</td><td><b>多供应商聚合 + 自营 B300 整机</b>，支持按秒租用与包月预留</td></tr>
            <tr><td><b>跨境研发体验</b></td><td class="muted">国内直连 SSH 丢包卡顿，需自行维护代理</td><td><b>CN2 GIA / 亚太 BGP 优化</b>，香港 ~28ms / 东京 ~58ms</td></tr>
            <tr><td><b>预算风控</b></td><td class="muted">美元信用卡自动扣款，忘关 8 卡整机一夜爆刷</td><td><b>预充值 + 定时关机 + 自定义余额预警 + 一键全部停机</b></td></tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="panel" style="margin-top:18px">
      <div class="panel-head">
        <h3>典型国内团队出海实战案例</h3>
        <span class="muted small">真实业务架构与算力配置参考</span>
      </div>
      <div class="case-grid">
        <article class="case-card">
          <div class="case-tag">美区 AI Agent 出海 · 高并发推理</div>
          <h4>单卡 B300 288GB 替代 4× H100 推理集群</h4>
          <p class="muted small">某北京出海 Agent 团队采用美西自营单卡 B300 + SGLang FP4 镜像承载 235B 推理服务，免除跨卡通信延迟，美区终端首字延迟（TTFT）降低 38%，月度算力支出节省 42%。</p>
          <div class="case-metrics"><span>1× B300 美西</span><span>TTFT -38%</span><span>成本 -42%</span></div>
        </article>
        <article class="case-card">
          <div class="case-tag">大模型后训练 · 国内对公结算</div>
          <h4>8× B300 NVLink 整机 14 天完成千亿模型对齐</h4>
          <p class="muted small">某上海基础模型团队通过企业对公转账充值并开具增值税专票，在东京亚太旗舰节点按需租用 8× B300（2304GB HBM3e）完成 RLHF 后训练，训练完即刻销毁释放，零闲置成本。</p>
          <div class="case-metrics"><span>8× B300 东京</span><span>~58ms 直连</span><span>国内专票入账</span></div>
        </article>
        <article class="case-card">
          <div class="case-tag">欧洲 AIGC SaaS · GDPR 合规</div>
          <h4>法兰克福 B200 集群 + API 密钥潮汐扩缩容</h4>
          <p class="muted small">某深圳出海视频生成 SaaS 将用户素材与推理全程驻留在法兰克福 GDPR 机房，并结合 OpenB300 API 密钥按欧洲早晚高峰自动启停节点，夜间自动停机不计费。</p>
          <div class="case-metrics"><span>欧盟 GDPR</span><span>API 自动扩缩</span><span>夜间 0 费用</span></div>
        </article>
      </div>
    </section>

    <section class="panel" style="margin-top:18px">
      <div class="panel-head">
        <h3>出海算力常见问题（FAQ）</h3>
        <span class="muted small">关于计费、发票、数据与跨境网络的说明</span>
      </div>
      <div class="faq-list">
        <details class="faq-item" open>
          <summary>停机后还收费吗？磁盘里的模型权重和代码会丢失吗？</summary>
          <p class="muted small">停机后立即停止按秒计费，持久化硬盘中的模型权重、环境依赖和代码均会保留，下次开机即可继续使用；只有点击「销毁实例」才会永久释放资源与磁盘。</p>
        </details>
        <details class="faq-item">
          <summary>国内公司如何付款和开具国内发票？</summary>
          <p class="muted small">个人或小额测试可直接使用支付宝/微信充值；企业大额采购可在钱包选择「企业对公转账」（单笔最高 ¥500,000）或预约框架协议月结。所有实际充值金额均可在线一键申请国内增值税专用发票或普通发票。</p>
        </details>
        <details class="faq-item">
          <summary>B300 288GB 和 H200 141GB 应该怎么选？</summary>
          <p class="muted small">如果需要部署 200B~671B 超大模型 FP4 推理、追求单卡高吞吐或需要 8 卡 2304GB NVLink 整机训练，优先选 B300；如果现有推理栈深度绑定 Hopper FP8 且追求稳定平滑迁移，H200 性价比同样出色。</p>
        </details>
        <details class="faq-item">
          <summary>担心 8 卡 B300 整机忘记关机导致一夜耗尽余额怎么办？</summary>
          <p class="muted small">平台提供三重风控：① 租用或运行中可设置「定时关机」到点自动停机；② 钱包支持自定义「低余额预警阈值」提前站内告警；③ 控制台提供「全部停机」一键止损，且余额耗尽时系统会自动停机并保留磁盘数据。</p>
        </details>
      </div>
    </section>
  `;

  const gpuEl = root.querySelector('#calc-gpu');
  const countEl = root.querySelector('#calc-count');
  const hoursEl = root.querySelector('#calc-hours');
  const daysEl = root.querySelector('#calc-days');
  const resultEl = root.querySelector('#calc-result');

  const updateCalc = () => {
    const unit = Number(gpuEl.value || 36.8);
    const count = Number(countEl.value || 8);
    const hours = Math.max(1, Math.min(24, Number(hoursEl.value || 24)));
    const days = Math.max(1, Math.min(365, Number(daysEl.value || 30)));
    const onDemandRmb = unit * count * hours * days;
    const onDemandUsd = onDemandRmb / usdExchangeRate;
    const reservedDiscount = count >= 8 && days >= 30 ? 0.82 : count >= 4 ? 0.9 : 0.95;
    const reservedRmb = onDemandRmb * reservedDiscount;
    const model = gpuEl.options[gpuEl.selectedIndex]?.dataset.model || 'B300';
    resultEl.innerHTML = `
      <div class="calc-row">
        <div>
          <div class="stat-label">按秒按需预估（${count}× ${esc(model)}）</div>
          <div class="calc-big">¥${Math.round(onDemandRmb).toLocaleString('zh-CN')}</div>
          <div class="muted small">折合约 $${Math.round(onDemandUsd).toLocaleString('en-US')} USD · 随开随停</div>
        </div>
        <div>
          <div class="stat-label">包月 / 整机预留估价（约 ${Math.round(reservedDiscount * 100)} 折）</div>
          <div class="calc-big">¥${Math.round(reservedRmb).toLocaleString('zh-CN')}</div>
          <div class="muted small">预计节省 ¥${Math.round(onDemandRmb - reservedRmb).toLocaleString('zh-CN')} · 支持对公月结开票</div>
        </div>
      </div>`;
  };

  [gpuEl, countEl, hoursEl, daysEl].forEach((el) => el.addEventListener('input', updateCalc));
  [gpuEl, countEl].forEach((el) => el.addEventListener('change', updateCalc));
  updateCalc();

  root.querySelector('#calc-to-inquiry')?.addEventListener('click', () => {
    const model = gpuEl.options[gpuEl.selectedIndex]?.dataset.model || 'B300';
    const inqGpu = root.querySelector('#inq-gpu');
    const inqCount = root.querySelector('#inq-count');
    if (inqGpu) {
      const opt = Array.from(inqGpu.options).find((o) => o.value === model);
      if (opt) inqGpu.value = opt.value;
    }
    if (inqCount) inqCount.value = countEl.value;
    root.querySelector('#inquiry-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast('已将估算配置填入预约表单', 'ok');
  });

  on('copy', (el) => copyText(el.dataset.text, el.dataset.label, el));

  on('deploy-template', (el) => {
    const tpl = templates.find((t) => t.code === el.dataset.code);
    if (!tpl) return;
    const matched = offerings.find((o) => o.gpuModel.code === tpl.gpuCode && o.gpuCount >= tpl.minGpuCount && o.stockAvailable > 0)
      || offerings.find((o) => o.gpuModel.code === tpl.gpuCode && o.stockAvailable > 0)
      || offerings.find((o) => o.stockAvailable > 0);
    if (!matched) {
      toast('当前暂无匹配可用库存，请前往算力市场查看', 'warn');
      return;
    }
    openRentModal(matched, { image: tpl.image, name: tpl.title.slice(0, 32) });
  });

  on('probe-regions', async (el) => {
    el.disabled = true;
    el.textContent = '探测中…';
    try {
      const data = await api('/api/network/probe');
      for (const item of data.items || []) {
        const rttEl = root.querySelector(`[data-rtt="${item.code}"]`);
        const bwEl = root.querySelector(`[data-bw="${item.code}"]`);
        if (rttEl) rttEl.textContent = `实测 ${item.latencyCnMs}ms · 丢包 ${item.packetLossPct}%`;
        if (bwEl) {
          bwEl.innerHTML = `<span>实测吞吐</span><b>国内下载 ${item.cnDownloadMbps} Mbps · 机房出口 ${(item.localBandwidthMbps / 1000).toFixed(1)} Gbps</b>`;
        }
      }
      const statusEl = root.querySelector('#probe-status');
      if (statusEl) statusEl.textContent = `最近探测：${fmtDateTime(data.probedAt)} · 全部 6 区域链路健康`;
      toast('全球 6 大区域实时探测完成', 'ok');
    } catch (err) {
      toast(err.message, 'bad');
    } finally {
      el.disabled = false;
      el.textContent = '重新测速探测';
    }
  });

  on('scroll-inquiry', () => {
    root.querySelector('#inquiry-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  on('filter-market-gpu', (el) => {
    state.marketPreset = { gpu: el.dataset.gpu, scenario: 'all', sort: 'featured' };
    navigate('/market');
  });

  on('filter-market-region', (el) => {
    state.marketPreset = { region: el.dataset.region, scenario: 'all', sort: 'featured' };
    navigate('/market');
  });

  onForm('inquiry', async (form) => {
    clearFieldErrors(form);
    clearFormError(form);
    const fd = new FormData(form);
    const btn = form.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    try {
      await api('/api/inquiries', {
        method: 'POST',
        body: {
          company: fd.get('company'),
          contactName: fd.get('contactName'),
          contactInfo: fd.get('contactInfo'),
          targetMarket: fd.get('targetMarket'),
          gpuModel: fd.get('gpuModel'),
          gpuCount: Number(fd.get('gpuCount') || 8),
          workload: '出海算力集群',
          budgetMonth: fd.get('budgetMonth'),
          notes: fd.get('notes'),
        },
      });
      toast('预约已提交，专属算力顾问将在 2 小时内联系您', 'ok');
      form.reset();
      if (state.user) {
        await viewOverseas(document.getElementById('app'));
      } else if (btn) {
        btn.disabled = false;
      }
    } catch (err) {
      showFormError(form, err.message);
      if (btn) btn.disabled = false;
    }
  });
}

/* ---------- Console ---------- */

const STATUS_META = {
  provisioning: ['创建中', 'provisioning'],
  running: ['运行中', 'running'],
  stopped: ['已停机', 'stopped'],
  terminated: ['已销毁', 'terminated'],
};

function instCardHtml(i, balanceMicro = 0) {
  const [label, cls] = STATUS_META[i.status] || [i.status, 'stopped'];
  const ssh = i.sshHost ? `ssh -p ${i.sshPort} ${i.sshUser}@${i.sshHost}` : '';
  const canStop = i.status === 'running';
  const canStart = i.status === 'stopped';
  const canTerminate = ['provisioning', 'running', 'stopped'].includes(i.status);
  const canRename = i.status !== 'terminated';
  return `
    <article class="inst-card status-${i.status}">
      <div class="inst-head">
        <div>
          <h3>${esc(i.name)}</h3>
          <div class="muted">${regionHtml(i.region)} · ${esc(i.gpu.name)} ${i.gpu.vramGb}GB · ${esc(i.image?.name || 'PyTorch 2.5')} · ${i.provider.kind === 'owned' ? '自营节点' : esc(i.provider.name)}</div>
          <div class="muted small">${i.specs.vcpu} 核 CPU · ${i.specs.ramGb}GB 内存 · ${i.specs.diskGb}GB 硬盘 · ${i.specs.gpuCount}× GPU</div>
        </div>
        <span class="badge ${cls}">${label}</span>
      </div>
      <div class="inst-body">
        <div class="inst-meta">
          <div><span>单价</span><b>¥${yuan(i.priceHourMicro)}/时</b></div>
          <div><span>已用时长</span><b>${fmtDuration(i.runMs)}</b></div>
          <div><span>累计消费</span><b>¥${yuanAmount(i.estimatedCostMicro)}</b></div>
        </div>
        ${ssh ? `<div class="ssh-box"><code>${esc(ssh)}</code><button class="btn btn-ghost btn-sm" data-action="copy" data-text="${esc(ssh)}" data-label="SSH 命令">复制</button></div>` : ''}
        ${i.status === 'running' ? `<div class="muted small">账户余额约可再运行 ${fmtDuration(supportDurationMs(balanceMicro, i.priceHourMicro))}（按当前单价，耗尽后自动停机）</div>` : ''}
        ${i.status === 'running' && i.autoStopAt ? `<div class="muted small">定时关机：${fmtDateTime(i.autoStopAt)}</div>` : ''}
        ${i.jupyterUrl ? `<div class="link-row"><button class="btn btn-ghost btn-sm" data-action="copy" data-text="${esc(i.jupyterUrl)}" data-label="Jupyter 地址">复制 Jupyter 地址</button><span class="muted small ellipsis">${esc(i.jupyterUrl)}</span></div>` : ''}
        ${i.status === 'provisioning' ? `<div class="muted small">正在调度节点并初始化环境…</div>` : ''}
        ${i.stopReason && i.status === 'stopped' ? `<div class="stop-reason">${esc(i.stopReason)}</div>` : ''}
        ${i.status === 'terminated' ? `<div class="muted small">实例已销毁，资源与库存已释放。</div>` : ''}
      </div>
      ${canStop || canStart || canRename || canTerminate ? `
        <div class="inst-actions">
          <button class="btn btn-ghost btn-sm" data-action="inst-detail" data-id="${i.id}">详情</button>
          ${canStop ? `<button class="btn btn-ghost btn-sm" data-action="inst-stop" data-id="${i.id}">停机（停止计费）</button>` : ''}
          ${canStart ? `<button class="btn btn-primary btn-sm" data-action="inst-start" data-id="${i.id}">开机</button>` : ''}
          ${canRename ? `<button class="btn btn-ghost btn-sm" data-action="inst-auto-stop" data-id="${i.id}">定时关机</button>` : ''}
          ${canRename ? `<button class="btn btn-ghost btn-sm" data-action="inst-rename" data-id="${i.id}">重命名</button>` : ''}
          ${canTerminate ? `<button class="btn btn-danger-ghost btn-sm" data-action="inst-terminate" data-id="${i.id}">销毁实例</button>` : ''}
        </div>` : ''}
    </article>`;
}

function paintInstances() {
  const area = document.getElementById('instances-area');
  if (!area) return;
  const all = state.consoleItems || [];
  const filter = state.consoleFilter || '';
  const items = filter ? all.filter((i) => i.status === filter) : all;

  if (!all.length) {
    area.innerHTML = `<div class="empty big"><div>还没有实例</div><p class="muted">去算力市场挑一张卡，全球节点秒级开通。</p><a class="btn btn-primary" href="#/market">浏览算力市场</a></div>`;
    return;
  }
  if (!items.length) {
    area.innerHTML = `<div class="empty">当前筛选条件下没有实例。</div>`;
    return;
  }
  area.innerHTML = items.map((i) => instCardHtml(i, state.user?.balanceMicro || 0)).join('');
}

async function refreshConsole() {
  if (!state.user) return;
  const data = await api('/api/instances');
  state.user.balanceMicro = data.balanceMicro;
  state.consoleItems = data.items;
  if (data.unreadNotifications !== undefined) state.unreadNotifications = data.unreadNotifications;
  renderNav();

  const summary = document.getElementById('console-summary');
  if (!summary) return;

  const items = data.items;
  const runningItems = items.filter((i) => i.status === 'running');
  const running = runningItems.length;
  const active = items.filter((i) => ['provisioning', 'running', 'stopped'].includes(i.status)).length;
  const totalCost = items.reduce((sum, i) => sum + i.estimatedCostMicro, 0);
  const hourlyBurn = runningItems.reduce((sum, i) => sum + i.priceHourMicro, 0);
  const dailyBurn = hourlyBurn * 24;
  const runwayText = hourlyBurn > 0
    ? `日均 ¥${yuan(dailyBurn)} · 预计可撑 ${fmtDuration(supportDurationMs(state.user.balanceMicro, hourlyBurn))}`
    : '当前无运行中实例计费';

  summary.innerHTML = [
    statCard('账户余额', `¥${yuan(state.user.balanceMicro)}`, '余额不足自动停机'),
    statCard('运行中实例', String(running), `共 ${active} 台实例占用资源`),
    statCard('当前燃尽率', `¥${yuan(hourlyBurn)}/时`, runwayText),
    statCard('累计消费', `¥${yuanAmount(totalCost)}`, '本账号全部实例'),
  ].join('');

  const stopAllBtn = document.getElementById('stop-all-btn');
  if (stopAllBtn) {
    stopAllBtn.disabled = running === 0;
    stopAllBtn.textContent = running > 0 ? `全部停机 (${running})` : '全部停机';
  }

  const alertEl = document.getElementById('console-alert');
  if (alertEl) {
    const threshold = Number(data.lowBalanceAlertMicro || 0);
    const belowThreshold = threshold > 0 && state.user.balanceMicro <= threshold;
    const lowBalance = items.some((i) => i.status === 'running' && state.user.balanceMicro < i.priceHourMicro);
    if (lowBalance) {
      alertEl.innerHTML = `<div class="alert-banner"><span>余额不足 1 小时运行费用，运行中的实例可能很快自动停机。</span><a class="link" href="#/wallet">立即充值</a></div>`;
    } else if (belowThreshold) {
      alertEl.innerHTML = `<div class="alert-banner"><span>当前余额 ¥${yuan(state.user.balanceMicro)} 已低于你设置的预警阈值 ¥${yuan(threshold)}，请及时补充余额。</span><a class="link" href="#/wallet">去充值 / 调整阈值</a></div>`;
    } else {
      alertEl.innerHTML = '';
    }
  }

  paintInstances();
}

function openAutoStopModal(i) {
  const modal = openModal(`
    <div class="modal-head"><h3>定时关机 · ${esc(i.name)}</h3><button class="modal-x" data-modal-x>✕</button></div>
    <div class="rent-summary">
      <div class="rent-gpu">${i.status === 'running' ? `当前自动关机：${i.autoStopAt ? fmtDateTime(i.autoStopAt) : '未设置'}` : '开机后生效'}</div>
      <div class="muted small">到达设定时长将自动停机并停止计费；重新开机会重置该设置。</div>
    </div>
    <label class="field"><span>多少小时后自动关机（0 表示取消设置）</span><input id="auto-stop-hours" type="number" min="0" max="720" step="0.5" value="0"></label>
    <div class="modal-actions">
      <button class="btn btn-ghost" data-modal-x>取消</button>
      <button class="btn btn-primary" id="auto-stop-save">保存</button>
    </div>
  `);
  const saveBtn = modal.el.querySelector('#auto-stop-save');
  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    try {
      const hours = Number(modal.el.querySelector('#auto-stop-hours').value || 0);
      await api(`/api/instances/${i.id}/auto-stop`, { method: 'POST', body: { hours } });
      modal.close();
      toast(hours > 0 ? `已设置 ${hours} 小时后自动关机` : '已取消定时关机', 'ok');
      await refreshConsole();
    } catch (err) {
      toast(err.message, 'bad');
      saveBtn.disabled = false;
    }
  });
}

function openRenameModal(i) {
  const modal = openModal(`
    <div class="modal-head"><h3>重命名实例</h3><button class="modal-x" data-modal-x>✕</button></div>
    <label class="field"><span>实例名称（1-40 个字符）</span><input id="rename-input" maxlength="40" value="${esc(i.name)}"></label>
    <div class="modal-actions">
      <button class="btn btn-ghost" data-modal-x>取消</button>
      <button class="btn btn-primary" id="rename-save">保存</button>
    </div>
  `);
  const input = modal.el.querySelector('#rename-input');
  const saveBtn = modal.el.querySelector('#rename-save');
  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    try {
      await api(`/api/instances/${i.id}`, { method: 'PATCH', body: { name: input.value.trim() } });
      modal.close();
      toast('实例已重命名', 'ok');
      await refreshConsole();
    } catch (err) {
      toast(err.message, 'bad');
      saveBtn.disabled = false;
    }
  });
}

function openReimageModal(i) {
  const images = state.catalog?.images || [];
  const modal = openModal(`
    <div class="modal-head"><h3>重装镜像 · ${esc(i.name)}</h3><button class="modal-x" data-modal-x>✕</button></div>
    <div class="rent-summary">
      <div class="rent-gpu">当前镜像：${esc(i.image?.name || '-')}</div>
      <div class="muted small">仅已停机的实例可以重装镜像，重装后需重新开机。</div>
    </div>
    <label class="field"><span>运行环境 / 镜像</span>
      <select id="reimage-select">${images.map((img) => `<option value="${esc(img.code)}" ${img.code === i.image?.code ? 'selected' : ''}>${esc(img.name)} · ${esc(img.desc)}</option>`).join('')}</select>
    </label>
    <div class="modal-actions">
      <button class="btn btn-ghost" data-modal-x>取消</button>
      <button class="btn btn-primary" id="reimage-save">确认重装</button>
    </div>
  `);
  const saveBtn = modal.el.querySelector('#reimage-save');
  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    try {
      const image = modal.el.querySelector('#reimage-select').value;
      await api(`/api/instances/${i.id}/reimage`, { method: 'POST', body: { image } });
      modal.close();
      toast('镜像已重装，开机后生效', 'ok');
      await refreshConsole();
    } catch (err) {
      toast(err.message, 'bad');
      saveBtn.disabled = false;
    }
  });
}

async function openInstanceDetail(id) {
  if (!state.catalog) {
    try {
      state.catalog = await api('/api/catalog');
    } catch {
      state.catalog = null;
    }
  }
  const data = await api(`/api/instances/${id}`);
  const i = data.item;
  const [label, cls] = STATUS_META[i.status] || [i.status, 'stopped'];
  const ssh = i.sshHost ? `ssh -p ${i.sshPort} ${i.sshUser}@${i.sshHost}` : '';
  const modal = openModal(`
    <div class="modal-head"><h3>实例详情 · ${esc(i.name)}</h3><button class="modal-x" data-modal-x>✕</button></div>
    <div class="detail-badges">
      <span class="badge ${cls}">${label}</span>
      <span class="badge">${esc(i.image?.name || 'PyTorch 2.5')}</span>
      <span class="badge ${i.provider.kind === 'owned' ? 'badge-owned' : 'badge-upstream'}">${i.provider.kind === 'owned' ? '自营节点' : esc(i.provider.name)}</span>
    </div>
    <div class="detail-grid">
      <div><span>实例编号</span><b>#${i.id}</b></div>
      <div><span>地区</span><b>${regionHtml(i.region)}</b></div>
      <div><span>显卡</span><b>${esc(i.gpu.name)} ${i.gpu.vramGb * i.specs.gpuCount}GB（${i.specs.gpuCount}×）</b></div>
      <div><span>配置</span><b>${i.specs.vcpu} 核 / ${i.specs.ramGb}GB / ${i.specs.diskGb}GB</b></div>
      <div><span>单价</span><b>¥${yuan(i.priceHourMicro)}/时</b></div>
      <div><span>已用时长</span><b>${fmtDuration(i.runMs)}</b></div>
      <div><span>累计消费</span><b>¥${yuanAmount(i.estimatedCostMicro)}</b></div>
      <div><span>SSH 公钥</span><b>${esc(i.sshKeyName || '默认密钥')}</b></div>
      <div><span>节点 ID</span><b class="mono break">${esc(i.externalId || '-')}</b></div>
      <div><span>创建时间</span><b>${fmtDateTime(i.createdAt)}</b></div>
      <div><span>最近开机</span><b>${fmtDateTime(i.startedAt)}</b></div>
      <div><span>最近停机</span><b>${fmtDateTime(i.stoppedAt)}</b></div>
      <div><span>销毁时间</span><b>${fmtDateTime(i.terminatedAt)}</b></div>
      <div><span>定时关机</span><b>${i.autoStopAt ? fmtDateTime(i.autoStopAt) : '未设置'}</b></div>
    </div>
    ${i.stopReason ? `<div class="stop-reason">${esc(i.stopReason)}</div>` : ''}
    ${ssh ? (() => {
      const forwardCmd = `ssh -N -L 8000:127.0.0.1:8000 -p ${i.sshPort} ${i.sshUser}@${i.sshHost}`;
      const sshConfigSnippet = `Host openb300-${i.id}\n  HostName ${i.sshHost}\n  Port ${i.sshPort}\n  User ${i.sshUser}\n  ServerAliveInterval 30`;
      const hfPullCmd = 'HF_HUB_ENABLE_HF_TRANSFER=1 huggingface-cli download deepseek-ai/DeepSeek-R1 --local-dir /workspace/models/deepseek-r1';
      const quickCmds = {
        'sglang-fp4': 'python3 -m sglang.launch_server --model-path Qwen/Qwen3-235B-A22B-FP4 --quantization fp4 --host 0.0.0.0 --port 8000',
        'pytorch-cu128': 'nvidia-smi && torchrun --nproc_per_node=auto train.py',
        vllm: 'vllm serve meta-llama/Llama-3.3-70B-Instruct --host 0.0.0.0 --port 8000',
        comfyui: 'python3 main.py --listen 0.0.0.0 --port 8188',
      };
      const startCmd = quickCmds[i.image?.code] || 'nvidia-smi';
      return `<div class="detail-section">
        <div class="section-label">连接、VS Code Remote-SSH 与海外模型加速</div>
        <div class="ssh-box"><code>${esc(ssh)}</code><button class="btn btn-ghost btn-sm" data-action="copy" data-text="${esc(ssh)}" data-label="SSH 命令">复制 SSH</button></div>
        <div class="ssh-box" style="margin-top:8px"><code>${esc(forwardCmd)}</code><button class="btn btn-ghost btn-sm" data-action="copy" data-text="${esc(forwardCmd)}" data-label="端口转发命令">复制转发</button></div>
        <div class="ssh-box" style="margin-top:8px"><code>${esc(startCmd)}</code><button class="btn btn-ghost btn-sm" data-action="copy" data-text="${esc(startCmd)}" data-label="启动命令">复制启动</button></div>
        <div class="ssh-box" style="margin-top:8px"><code>${esc(hfPullCmd)}</code><button class="btn btn-ghost btn-sm" data-action="copy" data-text="${esc(hfPullCmd)}" data-label="海外 10Gbps 模型拉取命令">复制拉取</button></div>
        <div class="link-row" style="margin-top:8px">
          <button class="btn btn-ghost btn-sm" data-action="copy" data-text="${esc(sshConfigSnippet)}" data-label="VS Code / Cursor ~/.ssh/config 配置">复制 ~/.ssh/config（VS Code / Cursor）</button>
          ${i.jupyterUrl ? `<button class="btn btn-ghost btn-sm" data-action="copy" data-text="${esc(i.jupyterUrl)}" data-label="Jupyter 地址">复制 Jupyter</button>` : ''}
        </div>
      </div>`;
    })() : ''}
    <div class="detail-section">
      <div class="section-label" style="display:flex;justify-content:space-between;align-items:center">
        <span>消费明细</span>
        ${data.transactions.length ? `<button class="btn btn-ghost btn-sm" id="detail-export-csv">导出本机账单 CSV</button>` : ''}
      </div>
      ${txTable(data.transactions)}
    </div>
    <div class="detail-section"><div class="section-label">操作记录</div>
      <div class="timeline">${data.events.length ? data.events.map((event) => `<div class="timeline-item"><span class="timeline-time">${fmtDateTime(event.createdAt)}</span><span>${esc(event.message)}</span></div>`).join('') : '<div class="muted small">暂无记录</div>'}</div>
    </div>
    <div class="modal-actions detail-actions">
      ${i.status === 'stopped' ? '<button class="btn btn-ghost" id="detail-reimage">重装镜像</button>' : ''}
      <button class="btn btn-ghost" id="detail-rent-again">再租一台</button>
      <button class="btn btn-primary" data-modal-x>关闭</button>
    </div>
  `, 'wide');

  const exportCsvBtn = modal.el.querySelector('#detail-export-csv');
  if (exportCsvBtn) {
    exportCsvBtn.addEventListener('click', () => {
      const rows = [['时间', '实例', '说明', '金额（元）', '扣费后余额（元）']];
      for (const t of data.transactions) {
        rows.push([
          fmtDateTime(t.createdAt),
          i.name,
          t.note || t.ref || '',
          (t.amountMicro / 1_000_000).toFixed(4),
          (t.balanceAfterMicro / 1_000_000).toFixed(2),
        ]);
      }
      downloadCsv(`openb300-instance-${i.id}.csv`, rows);
      toast('本机消费账单已导出', 'ok');
    });
  }

  const reimageBtn = modal.el.querySelector('#detail-reimage');
  if (reimageBtn) {
    reimageBtn.addEventListener('click', () => {
      modal.close();
      openReimageModal(i);
    });
  }
  const rentAgainBtn = modal.el.querySelector('#detail-rent-again');
  if (rentAgainBtn) {
    rentAgainBtn.addEventListener('click', () => {
      const offering = state.catalog?.offerings?.find((o) => o.id === i.offeringId);
      if (!offering) {
        toast('该算力商品已下架，请到市场选择其他资源', 'warn');
        return;
      }
      modal.close();
      openRentModal(offering);
    });
  }
}

async function openSshKeysModal() {
  const data = await api('/api/ssh-keys');
  state.sshKeys = data.items || [];
  const listHtml = state.sshKeys.length
    ? `<div class="ssh-key-list">${state.sshKeys.map((k) => `
        <div class="ssh-key-item">
          <div>
            <b>${esc(k.name)}</b>
            <div class="mono small muted">${esc(k.fingerprint)} · 添加于 ${fmtDateTime(k.createdAt)}</div>
          </div>
          <button class="btn btn-danger-ghost btn-sm" data-del-key="${k.id}">删除</button>
        </div>`).join('')}</div>`
    : `<div class="empty">还没有保存 SSH 公钥。添加后，租用海外节点时可一键免密注入。</div>`;

  const modal = openModal(`
    <div class="modal-head"><h3>SSH 公钥管理</h3><button class="modal-x" data-modal-x aria-label="关闭">✕</button></div>
    ${listHtml}
    <div class="detail-section">
      <div class="section-label">新增公钥</div>
      <label class="field"><span>名称</span><input id="ssh-key-name" maxlength="40" placeholder="例如：MacBook-Pro / 研发机"></label>
      <label class="field"><span>OpenSSH 公钥内容</span><textarea id="ssh-key-body" rows="3" placeholder="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI... user@host"></textarea></label>
    </div>
    <div class="modal-actions detail-actions">
      <button class="btn btn-ghost" data-modal-x>关闭</button>
      <button class="btn btn-primary" id="ssh-key-save">保存公钥</button>
    </div>
  `, 'wide');

  modal.el.querySelectorAll('[data-del-key]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await api(`/api/ssh-keys/${btn.dataset.delKey}`, { method: 'DELETE' });
        toast('SSH 公钥已删除', 'ok');
        modal.close();
        await openSshKeysModal();
      } catch (err) {
        toast(err.message, 'bad');
        btn.disabled = false;
      }
    });
  });

  const saveBtn = modal.el.querySelector('#ssh-key-save');
  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    try {
      const name = modal.el.querySelector('#ssh-key-name').value.trim();
      const publicKey = modal.el.querySelector('#ssh-key-body').value.trim();
      await api('/api/ssh-keys', { method: 'POST', body: { name, publicKey } });
      toast('SSH 公钥已保存', 'ok');
      modal.close();
      await openSshKeysModal();
    } catch (err) {
      toast(err.message, 'bad');
      saveBtn.disabled = false;
    }
  });
}

async function openApiKeysModal(createdSecret = null) {
  const data = await api('/api/api-keys');
  const keys = data.items || [];
  const origin = location.origin;
  const curlSample = `curl -s ${origin}/api/instances -H "Authorization: Bearer ${createdSecret || 'ob3_your_api_key'}"`;

  const listHtml = keys.length
    ? `<div class="ssh-key-list">${keys.map((k) => `
        <div class="ssh-key-item">
          <div>
            <b>${esc(k.name)}</b>
            <div class="mono small muted">${esc(k.keyPrefix)} · ${k.lastUsedAt ? `最近调用 ${fmtDateTime(k.lastUsedAt)}` : '尚未使用'}</div>
          </div>
          <button class="btn btn-danger-ghost btn-sm" data-del-apikey="${k.id}">吊销</button>
        </div>`).join('')}</div>`
    : `<div class="empty">还没有 API 密钥。创建后可通过脚本或 CI/CD 自动扩缩容海外 B300/GPU 节点。</div>`;

  const modal = openModal(`
    <div class="modal-head"><h3>开发者 API 密钥</h3><button class="modal-x" data-modal-x aria-label="关闭">✕</button></div>
    ${createdSecret ? `
      <div class="rent-summary" style="border-color:var(--ink)">
        <div class="rent-gpu">新密钥已生成（仅展示这一次，请立即保存）</div>
        <div class="ssh-box" style="margin-top:6px"><code>${esc(createdSecret)}</code><button class="btn btn-primary btn-sm" data-action="copy" data-text="${esc(createdSecret)}" data-label="API 密钥">复制密钥</button></div>
      </div>` : ''}
    ${listHtml}
    <div class="detail-section">
      <div class="section-label">创建新密钥</div>
      <div class="redeem-row" style="margin-top:0">
        <input id="api-key-name" maxlength="40" placeholder="例如：海外推理自动扩缩容">
        <button class="btn btn-primary" id="api-key-create">生成密钥</button>
      </div>
    </div>
    <div class="detail-section">
      <div class="section-label">快速调用示例（支持所有控制台 API）</div>
      <div class="ssh-box"><code>${esc(curlSample)}</code><button class="btn btn-ghost btn-sm" data-action="copy" data-text="${esc(curlSample)}" data-label="调用示例">复制</button></div>
    </div>
    <div class="modal-actions">
      <button class="btn btn-primary" data-modal-x>关闭</button>
    </div>
  `, 'wide');

  modal.el.querySelectorAll('[data-del-apikey]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await api(`/api/api-keys/${btn.dataset.delApikey}`, { method: 'DELETE' });
        toast('API 密钥已吊销', 'ok');
        modal.close();
        await openApiKeysModal();
      } catch (err) {
        toast(err.message, 'bad');
        btn.disabled = false;
      }
    });
  });

  const createBtn = modal.el.querySelector('#api-key-create');
  createBtn.addEventListener('click', async () => {
    createBtn.disabled = true;
    try {
      const name = modal.el.querySelector('#api-key-name').value.trim();
      const created = await api('/api/api-keys', { method: 'POST', body: { name } });
      toast('API 密钥已生成', 'ok');
      modal.close();
      await openApiKeysModal(created.secretKey);
    } catch (err) {
      toast(err.message, 'bad');
      createBtn.disabled = false;
    }
  });
}

async function openTeamModal() {
  const data = await api('/api/team/members');
  const members = data.items || [];
  const listHtml = members.length
    ? `<div class="ssh-key-list">${members.map((m) => `
        <div class="ssh-key-item">
          <div>
            <b>${esc(m.name)}</b> <span class="badge">${esc(m.roleLabel)}</span>
            <div class="mono small muted">${esc(m.phone)} · 月度预算配额：${m.monthlyBudgetMicro > 0 ? `¥${yuan(m.monthlyBudgetMicro)}/月` : '不限'}</div>
          </div>
          <button class="btn btn-danger-ghost btn-sm" data-del-member="${m.id}">移除</button>
        </div>`).join('')}</div>`
    : `<div class="empty">还没有添加团队成员。主账号可为研发/财务成员分配角色与月度算力预算配额。</div>`;

  const modal = openModal(`
    <div class="modal-head"><h3>企业团队成员与预算配额</h3><button class="modal-x" data-modal-x aria-label="关闭">✕</button></div>
    ${listHtml}
    <div class="detail-section">
      <div class="section-label">新增团队成员</div>
      <div class="form-grid">
        <label class="field"><span>成员姓名 / 备注</span><input id="team-name" maxlength="30" placeholder="例如：算法工程师-王工"></label>
        <label class="field"><span>成员手机号</span><input id="team-phone" type="tel" maxlength="11" placeholder="11 位手机号"></label>
        <label class="field"><span>角色权限</span>
          <select id="team-role">
            <option value="engineer">研发工程师（可租用与管理实例）</option>
            <option value="finance">财务只读（查看账单与开票）</option>
          </select>
        </label>
        <label class="field"><span>月度算力配额（元，0 不限）</span><input id="team-budget" type="number" min="0" step="100" value="10000"></label>
      </div>
    </div>
    <div class="modal-actions detail-actions">
      <button class="btn btn-ghost" data-modal-x>关闭</button>
      <button class="btn btn-primary" id="team-add-btn">添加成员</button>
    </div>
  `, 'wide');

  modal.el.querySelectorAll('[data-del-member]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await api(`/api/team/members/${btn.dataset.delMember}`, { method: 'DELETE' });
        toast('已移除团队成员', 'ok');
        modal.close();
        await openTeamModal();
      } catch (err) {
        toast(err.message, 'bad');
        btn.disabled = false;
      }
    });
  });

  const addBtn = modal.el.querySelector('#team-add-btn');
  addBtn.addEventListener('click', async () => {
    addBtn.disabled = true;
    try {
      await api('/api/team/members', {
        method: 'POST',
        body: {
          name: modal.el.querySelector('#team-name').value.trim(),
          phone: modal.el.querySelector('#team-phone').value.trim(),
          role: modal.el.querySelector('#team-role').value,
          monthlyBudgetYuan: modal.el.querySelector('#team-budget').value.trim(),
        },
      });
      toast('团队成员已添加', 'ok');
      modal.close();
      await openTeamModal();
    } catch (err) {
      toast(err.message, 'bad');
      addBtn.disabled = false;
    }
  });
}

async function viewConsole(root) {
  if (!state.user) {
    navigate('/login');
    return;
  }

  on('refresh-console', () => refreshConsole().catch((err) => toast(err.message, 'bad')));
  on('open-ssh-keys', () => openSshKeysModal().catch((err) => toast(err.message, 'bad')));
  on('open-api-keys', () => openApiKeysModal().catch((err) => toast(err.message, 'bad')));
  on('open-team', () => openTeamModal().catch((err) => toast(err.message, 'bad')));
  on('stop-all-instances', () => {
    confirmModal({
      title: '全部停机',
      message: '将立即停止当前所有运行中的实例并停止计费，磁盘数据保留。确定继续吗？',
      confirmText: '确认全部停机',
      onConfirm: async () => {
        const res = await api('/api/instances/stop-all', { method: 'POST', body: {} });
        toast(res.stoppedCount ? `已停止 ${res.stoppedCount} 台运行中的实例` : '当前没有运行中的实例', 'ok');
        await refreshConsole();
      },
    });
  });
  on('copy', (el) => copyText(el.dataset.text, el.dataset.label, el));
  on('inst-detail', async (el) => {
    try {
      await openInstanceDetail(Number(el.dataset.id));
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  on('inst-rename', (el) => {
    const inst = (state.consoleItems || []).find((item) => item.id === Number(el.dataset.id));
    if (inst) openRenameModal(inst);
  });
  on('inst-auto-stop', (el) => {
    const inst = (state.consoleItems || []).find((item) => item.id === Number(el.dataset.id));
    if (inst) openAutoStopModal(inst);
  });
  on('inst-stop', async (el) => {
    try {
      await api(`/api/instances/${el.dataset.id}/stop`, { method: 'POST', body: {} });
      toast('已停机，停止计费', 'ok');
      await refreshConsole();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  on('inst-start', async (el) => {
    try {
      await api(`/api/instances/${el.dataset.id}/start`, { method: 'POST', body: {} });
      toast('已开机，开始计费', 'ok');
      await refreshConsole();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  on('inst-terminate', (el) => {
    confirmModal({
      title: '销毁实例',
      message: '销毁后实例将永久删除，磁盘数据不可恢复，已用费用仍会结算。确定继续吗？',
      confirmText: '确认销毁',
      danger: true,
      onConfirm: async () => {
        await api(`/api/instances/${el.dataset.id}/terminate`, { method: 'POST', body: {} });
        state.catalog = null;
        toast('实例已销毁，资源已释放', 'ok');
        await refreshConsole();
      },
    });
  });

  root.innerHTML = `
    <div class="page-head">
      <div>
        <h1>我的实例</h1>
        <p class="muted">按秒计费 · 停机后不再计费 · 销毁后释放资源</p>
      </div>
      <div class="page-actions">
        <select id="inst-status-filter" aria-label="按状态筛选">
          <option value="">全部状态</option>
          <option value="running">运行中</option>
          <option value="stopped">已停机</option>
          <option value="provisioning">创建中</option>
          <option value="terminated">已销毁</option>
        </select>
        <button class="btn btn-ghost btn-sm" data-action="open-ssh-keys">SSH 公钥</button>
        <button class="btn btn-ghost btn-sm" data-action="open-api-keys">API 密钥</button>
        <button class="btn btn-ghost btn-sm" data-action="open-team">团队成员</button>
        <button class="btn btn-ghost btn-sm" id="stop-all-btn" data-action="stop-all-instances" disabled>全部停机</button>
        <button class="btn btn-ghost btn-sm" data-action="refresh-console">刷新</button>
        <a class="btn btn-primary btn-sm" href="#/market">租用新算力</a>
      </div>
    </div>
    <section id="console-summary" class="stat-row"></section>
    <section id="console-alert"></section>
    <section id="instances-area"><div class="loading">加载中…</div></section>
  `;

  const statusFilter = root.querySelector('#inst-status-filter');
  statusFilter.value = state.consoleFilter;
  statusFilter.addEventListener('change', () => {
    state.consoleFilter = statusFilter.value;
    paintInstances();
  });

  await refreshConsole();
}

/* ---------- Wallet ---------- */

function openPayModal(payment) {
  const bankHtml = payment.bankInfo
    ? `<div class="rent-summary" style="margin-top:12px">
        <div class="section-label">对公转账收款专户</div>
        <div class="small"><b>收款户名：</b>${esc(payment.bankInfo.accountName)}</div>
        <div class="small"><b>开户银行：</b>${esc(payment.bankInfo.bankName)}</div>
        <div class="small mono"><b>收款账号：</b>${esc(payment.bankInfo.accountNo)}</div>
        <div class="small mono"><b>联行号：</b>${esc(payment.bankInfo.cnaps)}</div>
        <div class="ssh-box" style="margin-top:8px"><code>附言识别码：${esc(payment.bankInfo.remark)}</code><button class="btn btn-ghost btn-sm" data-action="copy" data-text="${esc(payment.bankInfo.remark)}" data-label="附言识别码">复制附言</button></div>
      </div>`
    : '';
  const modal = openModal(`
    <div class="modal-head"><h3>${esc(payment.channelLabel)}充值</h3><button class="modal-x" data-modal-x aria-label="关闭">✕</button></div>
    <div class="pay-box">
      <div class="pay-amount">¥${yuan(payment.amountMicro)}</div>
      <div class="muted">支付单号 ${esc(payment.tradeNo)}</div>
    </div>
    ${bankHtml}
    <div class="modal-actions">
      <button class="btn btn-ghost" data-modal-x>稍后支付</button>
      <button class="btn btn-primary" id="mock-pay-btn">${payment.channel === 'bank' ? '模拟对公到账' : '模拟支付成功'}</button>
    </div>
    <p class="hint">演示模式：点击即完成支付入账。真实环境对公转账请务必在附言中填写支付单号，财务核验后自动入账。</p>
  `, payment.bankInfo ? 'wide' : '');

  modal.el.querySelector('#mock-pay-btn').addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    btn.disabled = true;
    try {
      await api(`/api/wallet/payments/${payment.id}/pay`, { method: 'POST', body: {} });
      modal.close();
      toast('充值成功，余额已到账', 'ok');
      await viewWallet(document.getElementById('app'));
    } catch (err) {
      toast(err.message, 'bad');
      btn.disabled = false;
    }
  });
}

function paymentTableHtml(payments) {
  if (!payments.length) return `<div class="empty">暂无充值订单</div>`;
  const statusLabel = { pending: '待支付', paid: '已到账', cancelled: '已取消' };
  return `
    <div class="table-wrap">
      <table>
        <thead><tr><th>支付单号</th><th>渠道</th><th class="num">金额</th><th>状态</th><th>创建时间</th><th>操作</th></tr></thead>
        <tbody>
          ${payments.map((p) => `
            <tr>
              <td class="mono small">${esc(p.tradeNo)}</td>
              <td>${esc(p.channelLabel)}</td>
              <td class="num">¥${yuan(p.amountMicro)}</td>
              <td><span class="badge ${esc(p.status)}">${statusLabel[p.status] || esc(p.status)}</span></td>
              <td>${fmtDateTime(p.createdAt)}</td>
              <td class="ops">
                ${p.status === 'pending'
                  ? `<button class="btn btn-ghost btn-sm" data-action="pay-pending" data-id="${p.id}">继续支付</button><button class="btn btn-ghost btn-sm" data-action="cancel-payment" data-id="${p.id}">取消</button>`
                  : `<span class="muted small">${p.status === 'paid' ? `${fmtDateTime(p.paidAt)} 到账` : '-'}</span>`}
              </td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}

function openInvoiceModal(quota) {
  const maxYuan = (quota.availableMicro / 1_000_000).toFixed(2);
  const modal = openModal(`
    <div class="modal-head"><h3>申请国内增值税发票</h3><button class="modal-x" data-modal-x aria-label="关闭">✕</button></div>
    <div class="rent-summary">
      <div class="rent-gpu">当前可开票额度：¥${maxYuan}</div>
      <div class="muted small">支持开具国内增值税专用发票 / 普通发票，满足出海团队国内财务合规入账需求。</div>
    </div>
    <label class="field"><span>发票抬头（公司全称）</span><input id="inv-title" maxlength="100" placeholder="例如：北京星海智算科技有限公司"></label>
    <label class="field"><span>纳税人识别号（税号）</span><input id="inv-tax-id" maxlength="30" placeholder="15-20 位统一社会信用代码"></label>
    <div class="form-grid">
      <label class="field"><span>发票类型</span>
        <select id="inv-type">
          <option value="special">增值税专用发票</option>
          <option value="normal">增值税普通发票</option>
        </select>
      </label>
      <label class="field"><span>开票金额（元，最低 ¥10）</span><input id="inv-amount" type="number" min="10" max="${maxYuan}" step="0.01" value="${Number(maxYuan) >= 10 ? maxYuan : '10'}"></label>
    </div>
    <label class="field"><span>电子发票接收邮箱</span><input id="inv-email" type="email" maxlength="100" placeholder="finance@company.com"></label>
    <div class="modal-actions">
      <button class="btn btn-ghost" data-modal-x>取消</button>
      <button class="btn btn-primary" id="inv-submit">提交开票申请</button>
    </div>
  `);

  const submitBtn = modal.el.querySelector('#inv-submit');
  submitBtn.addEventListener('click', async () => {
    submitBtn.disabled = true;
    try {
      await api('/api/wallet/invoices', {
        method: 'POST',
        body: {
          title: modal.el.querySelector('#inv-title').value.trim(),
          taxId: modal.el.querySelector('#inv-tax-id').value.trim(),
          invoiceType: modal.el.querySelector('#inv-type').value,
          amountYuan: modal.el.querySelector('#inv-amount').value.trim(),
          email: modal.el.querySelector('#inv-email').value.trim(),
        },
      });
      modal.close();
      toast('开票申请已提交，审核后发送至邮箱', 'ok');
      await viewWallet(document.getElementById('app'));
    } catch (err) {
      toast(err.message, 'bad');
      submitBtn.disabled = false;
    }
  });
}

function invoiceTableHtml(invoices) {
  if (!invoices.length) return `<div class="empty">暂无开票记录。充值后可随时申请国内增值税专用/普通发票。</div>`;
  const statusLabel = { pending: '审核中', issued: '已开具', rejected: '已驳回' };
  return `
    <div class="table-wrap">
      <table>
        <thead><tr><th>抬头</th><th>类型</th><th class="num">金额</th><th>接收邮箱</th><th>状态</th><th>备注</th><th>申请时间</th></tr></thead>
        <tbody>
          ${invoices.map((inv) => `
            <tr>
              <td>${esc(inv.title)}<div class="mono small muted">${esc(inv.taxId)}</div></td>
              <td>${esc(inv.invoiceTypeLabel)}</td>
              <td class="num mono">¥${yuan(inv.amountMicro)}</td>
              <td class="small">${esc(inv.email)}</td>
              <td><span class="badge ${inv.status === 'issued' ? 'online' : inv.status === 'rejected' ? 'terminated' : 'provisioning'}">${statusLabel[inv.status] || esc(inv.status)}</span></td>
              <td class="small muted">${esc(inv.adminNote || '-')}</td>
              <td>${fmtDateTime(inv.createdAt)}</td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}

async function viewWallet(root) {
  if (!state.user) {
    navigate('/login');
    return;
  }
  const [w, paymentData, invoiceData] = await Promise.all([
    api('/api/wallet'),
    api('/api/wallet/payments'),
    api('/api/wallet/invoices'),
  ]);
  const payments = paymentData.items;
  const invoices = invoiceData.items || [];
  const quota = invoiceData.quota || { totalRechargeMicro: 0, usedMicro: 0, availableMicro: 0 };
  state.user.balanceMicro = w.balanceMicro;
  if (w.unreadNotifications !== undefined) state.unreadNotifications = w.unreadNotifications;
  renderNav();

  on('export-csv', () => {
    const typeLabel = { recharge: '充值', consume: '消费', adjust: '调整', refund: '退款', coupon: '兑换' };
    const rows = [['时间', '类型', '说明', '金额（元）', '余额（元）']];
    for (const t of w.transactions) {
      rows.push([
        fmtDateTime(t.createdAt),
        typeLabel[t.type] || t.type,
        t.note || t.ref || '',
        (t.amountMicro / 1_000_000).toFixed(4),
        (t.balanceAfterMicro / 1_000_000).toFixed(2),
      ]);
    }
    downloadCsv(`openb300-transactions-${Date.now()}.csv`, rows);
    toast('流水已导出', 'ok');
  });
  on('pay-pending', (el) => {
    const payment = payments.find((p) => p.id === Number(el.dataset.id));
    if (payment) openPayModal(payment);
  });
  on('cancel-payment', (el) => {
    confirmModal({
      title: '取消充值单',
      message: '取消后该充值单将不可再支付，确定取消吗？',
      confirmText: '确认取消',
      onConfirm: async () => {
        await api(`/api/wallet/payments/${el.dataset.id}/cancel`, { method: 'POST', body: {} });
        toast('充值单已取消', 'ok');
        await viewWallet(document.getElementById('app'));
      },
    });
  });

  on('redeem', async () => {
    const input = document.getElementById('redeem-code');
    const panel = document.querySelector('.recharge-panel');
    clearFieldErrors(panel);
    clearFormError(panel);
    const code = input ? input.value.trim() : '';
    if (!code) {
      setFieldError(input, '请输入兑换码');
      input?.focus();
      return;
    }
    try {
      const result = await api('/api/wallet/redeem', { method: 'POST', body: { code } });
      toast(`兑换成功，到账 ¥${yuan(result.amountMicro)}`, 'ok');
      await viewWallet(document.getElementById('app'));
    } catch (err) {
      showFormError(panel, err.message);
    }
  });
  on('quick-amount', (el) => {
    const input = document.getElementById('recharge-amount');
    if (input) input.value = el.dataset.value;
  });
  on('create-payment', async () => {
    const input = document.getElementById('recharge-amount');
    const panel = document.querySelector('.recharge-panel');
    clearFieldErrors(panel);
    clearFormError(panel);
    const amount = input ? input.value.trim() : '';
    const channelEl = document.querySelector('input[name="pay-channel"]:checked');
    const channel = channelEl ? channelEl.value : 'alipay';
    if (!amount || Number(amount) < 1) {
      setFieldError(input, '请输入至少 1 元的充值金额');
      input?.focus();
      return;
    }
    try {
      const payment = await api('/api/wallet/payments', { method: 'POST', body: { amountYuan: amount, channel } });
      openPayModal(payment);
    } catch (err) {
      showFormError(panel, err.message);
    }
  });

  on('save-alert-threshold', async () => {
    const input = document.getElementById('alert-threshold-input');
    const raw = input ? input.value.trim() : '0';
    try {
      const saved = await api('/api/wallet/settings', { method: 'PATCH', body: { lowBalanceAlertYuan: raw || '0' } });
      toast(saved.lowBalanceAlertMicro > 0 ? `低余额预警阈值已设为 ¥${yuan(saved.lowBalanceAlertMicro)}` : '已关闭低余额预警', 'ok');
      await viewWallet(document.getElementById('app'));
    } catch (err) {
      toast(err.message, 'bad');
    }
  });

  on('open-invoice-modal', () => {
    if (quota.availableMicro < 10_000_000) {
      toast('当前可开票额度不足 ¥10.00，请先完成充值', 'warn');
      return;
    }
    openInvoiceModal(quota);
  });

  const quickAmounts = [100, 500, 1000, 5000, 50000];
  root.innerHTML = `
    <div class="page-head">
      <div><h1>钱包与国内开票</h1><p class="muted">人民币余额按秒结算全球算力 · 支持支付宝 / 微信 / 企业对公转账与国内增值税发票</p></div>
    </div>
    <section class="stat-row">
      ${statCard('累计充值', `¥${yuanAmount(w.totals.rechargeMicro)}`, '支付宝 / 微信 / 对公')}
      ${statCard('兑换码收入', `¥${yuanAmount(w.totals.couponMicro)}`, '兑换码到账合计')}
      ${statCard('累计消费', `¥${yuanAmount(w.totals.consumeMicro)}`, '实例运行费用合计')}
      ${statCard('可开票额度', `¥${yuan(quota.availableMicro)}`, `已申请 ¥${yuan(quota.usedMicro)}`)}
    </section>
    <div class="wallet-grid">
      <section class="panel balance-panel">
        <div class="muted">当前余额</div>
        <div class="big-balance">¥<span>${yuan(w.balanceMicro)}</span></div>
        <div class="muted small">余额不足覆盖 1 分钟费用时，运行中的实例会自动停机，磁盘数据保留。</div>
        <div class="corp-transfer-box">
          <div class="section-label">低余额预警阈值（防 B300 整机意外中断）</div>
          <div class="redeem-row" style="margin-top:6px">
            <input id="alert-threshold-input" type="number" min="0" max="1000000" step="10" value="${w.lowBalanceAlertMicro ? yuan(w.lowBalanceAlertMicro) : '0'}" placeholder="0 表示关闭，如 500" aria-label="低余额预警阈值（元）">
            <button class="btn btn-ghost" data-action="save-alert-threshold">保存阈值</button>
          </div>
          <p class="muted small" style="margin-top:6px">当余额低于此金额（元）时，控制台将高亮提示并发送站内预警消息。</p>
        </div>
        <div class="corp-transfer-box">
          <div class="section-label">企业大额对公转账 / 月结</div>
          <p class="muted small">右侧可直接选择「企业对公转账」（单笔最高 ¥500,000）；如需签署框架协议或 8×B300 包月授信，<a href="#/overseas" class="link">前往出海方案预约顾问</a></p>
        </div>
      </section>
      <section class="panel recharge-panel">
        <h3>充值</h3>
        <div class="amount-chips">${quickAmounts.map((v) => `<button class="chip" data-action="quick-amount" data-value="${v}">¥${v.toLocaleString('zh-CN')}</button>`).join('')}</div>
        <label class="field"><span>充值金额（元）</span><input id="recharge-amount" type="number" min="1" step="1" value="100" placeholder="最低 1 元，对公最低 100 元" aria-label="充值金额（元）"></label>
        <div class="channel-row">
          <label class="channel"><input type="radio" name="pay-channel" value="alipay" checked><span>支付宝</span></label>
          <label class="channel"><input type="radio" name="pay-channel" value="wechat"><span>微信支付</span></label>
          <label class="channel"><input type="radio" name="pay-channel" value="bank"><span>企业对公</span></label>
        </div>
        <button class="btn btn-primary btn-block" data-action="create-payment">发起充值</button>
        <div class="redeem-row">
          <input id="redeem-code" placeholder="输入兑换码" maxlength="24" autocomplete="off" aria-label="兑换码">
          <button class="btn btn-ghost" data-action="redeem">兑换</button>
        </div>
        <p class="hint">人民币收款 · 演示环境提供模拟支付 · 充值到账后可申请国内增值税发票</p>
      </section>
    </div>
    <section class="panel" style="margin-bottom:14px">
      <div class="panel-head">
        <div>
          <h3>邀请好友 · 出海算力返佣（5%）</h3>
          <span class="muted small">好友通过你的链接注册立赠 ¥20 体验金，每次充值你自动获得 5% 现金算力返佣</span>
        </div>
        <span class="badge badge-owned">邀请码 ${esc(w.referral?.inviteCode || '-')}</span>
      </div>
      ${(() => {
        const ref = w.referral || { inviteCode: '', invitedCount: 0, totalRewardMicro: 0, rewards: [] };
        const inviteUrl = `${location.origin}/#/login?ref=${encodeURIComponent(ref.inviteCode)}`;
        return `
          <div class="ssh-box" style="margin-bottom:12px">
            <code>${esc(inviteUrl)}</code>
            <button class="btn btn-primary btn-sm" data-action="copy" data-text="${esc(inviteUrl)}" data-label="专属邀请链接">复制邀请链接</button>
          </div>
          <div class="muted small" style="margin-bottom:10px">已邀请 <b>${ref.invitedCount}</b> 位好友 · 累计获得返佣 <b class="mono">¥${yuanAmount(ref.totalRewardMicro)}</b></div>
          ${ref.rewards.length ? `
            <div class="table-wrap">
              <table>
                <thead><tr><th>时间</th><th>说明</th><th class="num">返佣金额</th></tr></thead>
                <tbody>
                  ${ref.rewards.map((r) => `
                    <tr>
                      <td>${fmtDateTime(r.createdAt)}</td>
                      <td>${esc(r.note)}</td>
                      <td class="num pos">+¥${yuanAmount(r.rewardMicro)}</td>
                    </tr>`).join('')}
                </tbody>
              </table>
            </div>` : ''}`;
      })()}
    </section>
    <section class="panel" style="margin-bottom:14px">
      <div class="panel-head">
        <div>
          <h3>国内增值税发票</h3>
          <span class="muted small">可开票额度 ¥${yuan(quota.availableMicro)} · 电子发票直发财务邮箱</span>
        </div>
        <button class="btn btn-primary btn-sm" data-action="open-invoice-modal">申请开票</button>
      </div>
      ${invoiceTableHtml(invoices)}
    </section>
    <section class="panel" style="margin-bottom:14px">
      <div class="panel-head"><h3>充值订单</h3></div>
      ${paymentTableHtml(payments)}
    </section>
    <section class="panel">
      <div class="panel-head">
        <h3>交易流水</h3>
        <button class="btn btn-ghost btn-sm" data-action="export-csv" ${w.transactions.length ? '' : 'disabled'}>导出 CSV</button>
      </div>
      ${txTable(w.transactions)}
    </section>
  `;
}

/* ---------- Login ---------- */

function viewLogin(root, mode = 'login') {
  const hashQuery = location.hash.includes('?') ? new URLSearchParams(location.hash.split('?')[1]) : null;
  const refFromUrl = (hashQuery?.get('ref') || '').trim().toUpperCase();
  if (refFromUrl && mode === 'login' && !root.dataset.refTabHandled) {
    root.dataset.refTabHandled = '1';
    mode = 'register';
  }
  on('auth-tab', (el) => viewLogin(root, el.dataset.mode));

  const sendSms = async () => {
    const phoneInput = root.querySelector('input[name="phone"]');
    const codeInput = root.querySelector('input[name="code"]');
    const phone = phoneInput ? phoneInput.value.trim() : '';
    const form = root.querySelector('form');
    clearFieldErrors(form);
    clearFormError(form);
    if (!/^1[3-9]\d{9}$/.test(phone)) {
      setFieldError(phoneInput, '请输入正确的 11 位手机号');
      phoneInput?.focus();
      return;
    }
    try {
      const data = await api('/api/auth/sms-code', { method: 'POST', body: { phone } });
      if (codeInput) codeInput.value = data.code;
      toast(`演示验证码：${data.code}，已自动填入`, 'ok');
    } catch (err) {
      showFormError(form, err.message);
    }
  };

  onForm('auth', async (form) => {
    clearFieldErrors(form);
    clearFormError(form);
    const fd = new FormData(form);
    const phoneInput = form.querySelector('input[name="phone"]');
    const phone = String(fd.get('phone') || '').trim();
    const btn = form.querySelector('button[type="submit"]');
    if (!/^1[3-9]\d{9}$/.test(phone)) {
      setFieldError(phoneInput, '请输入正确的 11 位手机号');
      phoneInput?.focus();
      return;
    }

    if (mode === 'sms') {
      const codeInput = form.querySelector('input[name="code"]');
      const code = String(fd.get('code') || '').trim();
      const inviteCode = String(fd.get('inviteCode') || '').trim();
      if (code.length !== 6) {
        setFieldError(codeInput, '请输入 6 位验证码');
        codeInput?.focus();
        return;
      }
      if (btn) btn.disabled = true;
      try {
        const data = await api('/api/auth/login-sms', { method: 'POST', body: { phone, code, inviteCode } });
        state.token = data.token;
        localStorage.setItem('ob_token', data.token);
        state.user = data.user;
        toast(data.registered ? '已自动注册并登录' : '登录成功', 'ok');
        navigate('/market');
      } catch (err) {
        showFormError(form, err.message);
        if (btn) btn.disabled = false;
      }
      return;
    }

    const passwordInput = form.querySelector('input[name="password"]');
    const password = String(fd.get('password') || '');
    const inviteCode = String(fd.get('inviteCode') || '').trim();
    if (password.length < 6) {
      setFieldError(passwordInput, '密码至少 6 位');
      passwordInput?.focus();
      return;
    }
    if (btn) btn.disabled = true;
    try {
      const data = await api(mode === 'login' ? '/api/auth/login' : '/api/auth/register', {
        method: 'POST',
        body: mode === 'login' ? { phone, password } : { phone, password, inviteCode },
      });
      state.token = data.token;
      localStorage.setItem('ob_token', data.token);
      state.user = data.user;
      toast(mode === 'login' ? '登录成功' : '注册成功，已自动登录', 'ok');
      navigate('/market');
    } catch (err) {
      showFormError(form, err.message);
      if (btn) btn.disabled = false;
    }
  });

  const tabs = [
    ['login', '密码登录'],
    ['sms', '验证码登录'],
    ['register', '注册'],
  ];
  const inviteField = `<label class="field"><span>邀请码（选填，新注册立赠 ¥20 出海算力金）</span><input name="inviteCode" maxlength="16" value="${esc(refFromUrl)}" placeholder="例如：OB3DEMO8"></label>`;
  const formHtml = mode === 'sms'
    ? `<form data-form="auth" novalidate>
         <label class="field"><span>手机号</span><input name="phone" type="tel" placeholder="11 位手机号" maxlength="11" autocomplete="tel" required></label>
         <label class="field"><span>验证码</span>
           <div class="code-row">
             <input name="code" type="text" inputmode="numeric" placeholder="6 位验证码" maxlength="6" autocomplete="one-time-code" required>
             <button class="btn btn-ghost" type="button" id="sms-send-btn">获取验证码</button>
           </div>
         </label>
         ${inviteField}
         <button class="btn btn-primary btn-block" type="submit">登录 / 注册</button>
       </form>`
    : `<form data-form="auth" novalidate>
         <label class="field"><span>手机号</span><input name="phone" type="tel" placeholder="11 位手机号" maxlength="11" autocomplete="username" required></label>
         <label class="field"><span>密码</span><input name="password" type="password" placeholder="至少 6 位" minlength="6" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}" required></label>
         ${mode === 'register' ? inviteField : ''}
         <button class="btn btn-primary btn-block" type="submit">${mode === 'login' ? '登录' : '注册并登录'}</button>
       </form>`;

  root.innerHTML = `
    <div class="auth-wrap">
      <div class="auth-card panel">
        <div class="auth-tabs">
          ${tabs.map(([key, label]) => `<button class="${mode === key ? 'active' : ''}" data-action="auth-tab" data-mode="${key}">${label}</button>`).join('')}
        </div>
        ${formHtml}
        <div class="auth-hint">
          <div>演示账号：普通用户 13900000000 / demo1234 · 管理员 13800000000 / admin123<br>验证码登录：演示环境固定 000000，新手机号自动注册</div>
          ${mode !== 'sms' ? `<div class="demo-fill-row"><button type="button" class="btn btn-ghost btn-sm" data-action="fill-login" data-role="user">填入演示用户</button><button type="button" class="btn btn-ghost btn-sm" data-action="fill-login" data-role="admin">填入管理员</button></div>` : ''}
        </div>
      </div>
    </div>`;

  const sendBtn = root.querySelector('#sms-send-btn');
  if (sendBtn) sendBtn.addEventListener('click', sendSms);

  on('fill-login', (el) => {
    const isAdmin = el.dataset.role === 'admin';
    const form = root.querySelector('form');
    const phoneInput = root.querySelector('input[name="phone"]');
    const passwordInput = root.querySelector('input[name="password"]');
    if (phoneInput) phoneInput.value = isAdmin ? '13800000000' : '13900000000';
    if (passwordInput) passwordInput.value = isAdmin ? 'admin123' : 'demo1234';
    clearFieldErrors(form);
    clearFormError(form);
    passwordInput?.focus();
  });

  root.querySelectorAll('.auth-card input').forEach((input) => {
    input.addEventListener('input', () => {
      setFieldError(input, '');
      clearFormError(root.querySelector('form'));
    });
  });
}

/* ---------- Admin ---------- */

function openOfferingModal(o) {
  const modal = openModal(`
    <div class="modal-head"><h3>调价 / 库存</h3><button class="modal-x" data-modal-x>✕</button></div>
    <div class="rent-summary">
      <div class="rent-gpu">${esc(o.title)}</div>
      <div class="muted">${esc(o.region.name)} · ${esc(o.gpuModel.name)} ${o.gpuModel.vramGb}GB · ${o.provider.kind === 'owned' ? '自营节点' : esc(o.provider.name)}</div>
      <div class="muted small">当前占用 ${o.inUse} 台，库存总量不能低于占用量。</div>
    </div>
    <label class="field"><span>单价（元 / 小时）</span><input id="off-price" type="number" min="0.01" step="0.01" value="${(o.priceHourMicro / 1_000_000).toFixed(2)}"></label>
    <label class="field"><span>库存总量（台）</span><input id="off-stock" type="number" min="${o.inUse}" step="1" value="${o.stockTotal}"></label>
    <label class="field"><span>状态</span>
      <select id="off-status">
        <option value="online" ${o.status === 'online' ? 'selected' : ''}>上架</option>
        <option value="offline" ${o.status === 'offline' ? 'selected' : ''}>下架</option>
      </select>
    </label>
    <div class="modal-actions">
      <button class="btn btn-ghost" data-modal-x>取消</button>
      <button class="btn btn-primary" id="off-save">保存</button>
    </div>
  `);

  modal.el.querySelector('#off-save').addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    btn.disabled = true;
    try {
      const priceYuan = modal.el.querySelector('#off-price').value.trim();
      const stockTotal = Number(modal.el.querySelector('#off-stock').value);
      const status = modal.el.querySelector('#off-status').value;
      await api(`/api/admin/offerings/${o.id}`, { method: 'PATCH', body: { priceYuan, stockTotal, status } });
      state.catalog = null;
      modal.close();
      toast('已保存', 'ok');
      await loadAdminTab('offerings');
    } catch (err) {
      toast(err.message, 'bad');
      btn.disabled = false;
    }
  });
}

function openNewOfferingModal({ regions, gpuModels, providers }) {
  const modal = openModal(`
    <div class="modal-head"><h3>新增算力商品</h3><button class="modal-x" data-modal-x>✕</button></div>
    <div class="form-grid">
      <label class="field"><span>供应商</span>
        <select id="new-off-provider">${providers.map((p) => `<option value="${p.id}">${esc(p.name)}（${p.kind === 'owned' ? '自营' : '上游'}）</option>`).join('')}</select>
      </label>
      <label class="field"><span>地区</span>
        <select id="new-off-region">${regions.map((r) => `<option value="${r.id}">${esc(regionCode(r))} · ${esc(r.name)}</option>`).join('')}</select>
      </label>
      <label class="field"><span>显卡</span>
        <select id="new-off-gpu">${gpuModels.map((m) => `<option value="${m.id}">${esc(m.name)} ${m.vramGb}GB</option>`).join('')}</select>
      </label>
      <label class="field"><span>显卡数量</span><input id="new-off-gpu-count" type="number" min="1" max="8" step="1" value="1"></label>
    </div>
    <label class="field"><span>商品标题（留空自动生成）</span><input id="new-off-title" maxlength="60" placeholder="例如：RTX 4090 单卡 · 东京特惠"></label>
    <div class="form-grid">
      <label class="field"><span>CPU 核数</span><input id="new-off-vcpu" type="number" min="1" step="1" value="16"></label>
      <label class="field"><span>内存（GB）</span><input id="new-off-ram" type="number" min="1" step="1" value="64"></label>
      <label class="field"><span>硬盘（GB）</span><input id="new-off-disk" type="number" min="1" step="1" value="120"></label>
      <label class="field"><span>库存总量（台）</span><input id="new-off-stock" type="number" min="0" step="1" value="5"></label>
      <label class="field"><span>单价（元 / 小时）</span><input id="new-off-price" type="number" min="0.01" step="0.01" value="1.80"></label>
      <label class="field"><span>标签（逗号分隔）</span><input id="new-off-tags" maxlength="80" placeholder="热门,国内直连优化"></label>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" data-modal-x>取消</button>
      <button class="btn btn-primary" id="new-off-save">创建并上架</button>
    </div>
  `, 'wide');

  const saveBtn = modal.el.querySelector('#new-off-save');
  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    try {
      const body = {
        providerId: Number(modal.el.querySelector('#new-off-provider').value),
        regionId: Number(modal.el.querySelector('#new-off-region').value),
        gpuModelId: Number(modal.el.querySelector('#new-off-gpu').value),
        gpuCount: Number(modal.el.querySelector('#new-off-gpu-count').value),
        title: modal.el.querySelector('#new-off-title').value.trim(),
        vcpu: Number(modal.el.querySelector('#new-off-vcpu').value),
        ramGb: Number(modal.el.querySelector('#new-off-ram').value),
        diskGb: Number(modal.el.querySelector('#new-off-disk').value),
        stockTotal: Number(modal.el.querySelector('#new-off-stock').value),
        priceYuan: modal.el.querySelector('#new-off-price').value.trim(),
        tags: modal.el.querySelector('#new-off-tags').value.trim(),
        status: 'online',
      };
      await api('/api/admin/offerings', { method: 'POST', body });
      state.catalog = null;
      modal.close();
      toast('已新增算力商品并上架', 'ok');
      await loadAdminTab('offerings');
    } catch (err) {
      toast(err.message, 'bad');
      saveBtn.disabled = false;
    }
  });
}

function openAdjustModal(u) {
  const modal = openModal(`
    <div class="modal-head"><h3>调整余额</h3><button class="modal-x" data-modal-x>✕</button></div>
    <div class="rent-summary">
      <div class="rent-gpu">${esc(u.phone)}</div>
      <div class="muted">当前余额 ¥${yuan(u.balanceMicro)}</div>
    </div>
    <label class="field"><span>调整金额（元，正数增加，负数扣减）</span><input id="adj-delta" type="number" step="0.01" placeholder="例如 100 或 -50" value="100"></label>
    <label class="field"><span>备注</span><input id="adj-note" maxlength="100" placeholder="例如：活动赠送 / 对账补差" value="活动赠送"></label>
    <div class="modal-actions">
      <button class="btn btn-ghost" data-modal-x>取消</button>
      <button class="btn btn-primary" id="adj-save">保存</button>
    </div>
  `);

  modal.el.querySelector('#adj-save').addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    btn.disabled = true;
    try {
      const deltaYuan = modal.el.querySelector('#adj-delta').value.trim();
      const note = modal.el.querySelector('#adj-note').value.trim();
      await api(`/api/admin/users/${u.id}/balance`, { method: 'POST', body: { deltaYuan, note } });
      modal.close();
      toast('余额已调整', 'ok');
      await loadAdminTab('users');
    } catch (err) {
      toast(err.message, 'bad');
      btn.disabled = false;
    }
  });
}

function couponTableHtml(coupons) {
  if (!coupons.length) return `<div class="empty">还没有兑换码，点击右上角「新增兑换码」创建。</div>`;
  return `
    <div class="table-wrap">
      <table>
        <thead><tr><th>兑换码</th><th class="num">面额</th><th class="num">已用 / 上限</th><th>状态</th><th>过期时间</th><th>创建时间</th><th>操作</th></tr></thead>
        <tbody>
          ${coupons.map((c) => `
            <tr>
              <td class="mono">${esc(c.code)}</td>
              <td class="num">¥${yuan(c.amountMicro)}</td>
              <td class="num">${c.usedCount} / ${c.maxUses}</td>
              <td><span class="badge ${c.status === 'active' ? 'online' : 'offline'}">${c.status === 'active' ? '启用中' : '已停用'}</span></td>
              <td>${c.expiresAt ? fmtDateTime(c.expiresAt) : '长期有效'}</td>
              <td>${fmtDateTime(c.createdAt)}</td>
              <td class="ops"><button class="btn btn-ghost btn-sm" data-action="toggle-coupon" data-id="${c.id}" data-next="${c.status === 'active' ? 'disabled' : 'active'}">${c.status === 'active' ? '停用' : '启用'}</button></td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}

function openNewCouponModal() {
  const modal = openModal(`
    <div class="modal-head"><h3>新增兑换码</h3><button class="modal-x" data-modal-x>✕</button></div>
    <label class="field"><span>兑换码（留空自动生成）</span><input id="coupon-code" maxlength="24" placeholder="例如：WELCOME50" autocomplete="off"></label>
    <div class="form-grid">
      <label class="field"><span>面额（元）</span><input id="coupon-amount" type="number" min="1" step="1" value="20"></label>
      <label class="field"><span>可用次数（人）</span><input id="coupon-max-uses" type="number" min="1" step="1" value="10"></label>
    </div>
    <label class="field"><span>有效期（天，0 表示长期有效）</span><input id="coupon-days" type="number" min="0" step="1" value="30"></label>
    <div class="modal-actions">
      <button class="btn btn-ghost" data-modal-x>取消</button>
      <button class="btn btn-primary" id="coupon-save">创建兑换码</button>
    </div>
  `);
  const saveBtn = modal.el.querySelector('#coupon-save');
  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    try {
      const days = Number(modal.el.querySelector('#coupon-days').value || 0);
      const body = {
        code: modal.el.querySelector('#coupon-code').value.trim(),
        amountYuan: modal.el.querySelector('#coupon-amount').value.trim(),
        maxUses: Number(modal.el.querySelector('#coupon-max-uses').value),
        expiresAt: days > 0 ? Date.now() + days * 86_400_000 : null,
      };
      const created = await api('/api/admin/coupons', { method: 'POST', body });
      modal.close();
      toast(`兑换码 ${created.code} 已创建`, 'ok');
      await loadAdminTab('ops');
    } catch (err) {
      toast(err.message, 'bad');
      saveBtn.disabled = false;
    }
  });
}

function openUserDetailModal(userId) {
  return api(`/api/admin/users/${userId}`).then((data) => {
    const u = data.user;
    const statusLabel = { provisioning: '创建中', running: '运行中', stopped: '已停机', terminated: '已销毁' };
    const modal = openModal(`
      <div class="modal-head"><h3>用户详情 · ${esc(u.phone)}</h3><button class="modal-x" data-modal-x>✕</button></div>
      <div class="detail-badges">
        <span class="badge ${u.role === 'admin' ? 'badge-admin' : ''}">${u.role === 'admin' ? '管理员' : '普通用户'}</span>
        <span class="badge">注册于 ${fmtDateTime(u.createdAt)}</span>
      </div>
      <div class="detail-grid">
        <div><span>用户编号</span><b>#${u.id}</b></div>
        <div><span>手机号</span><b class="mono">${esc(u.phone)}</b></div>
        <div><span>当前余额</span><b>¥${yuan(u.balanceMicro)}</b></div>
        <div><span>累计消费</span><b>¥${yuanAmount(u.consumedMicro)}</b></div>
        <div><span>实例总数</span><b>${u.instanceCount}</b></div>
        <div><span>占用中实例</span><b>${u.activeCount}</b></div>
      </div>
      <div class="detail-section">
        <div class="section-label">实例（${data.instances.length}）</div>
        ${data.instances.length ? `
          <div class="table-wrap">
            <table>
              <thead><tr><th>ID</th><th>名称</th><th>地区 / 显卡</th><th>状态</th><th class="num">累计消费</th></tr></thead>
              <tbody>
                ${data.instances.map((i) => `
                  <tr>
                    <td>${i.id}</td>
                    <td>${esc(i.name)}</td>
                    <td>${regionHtml(i.region)}<div class="muted small">${esc(i.gpu.name)} ${i.gpu.vramGb}GB · ${esc(i.image?.name || '-')}</div></td>
                    <td><span class="badge ${i.status}">${statusLabel[i.status] || esc(i.status)}</span></td>
                    <td class="num">¥${yuanAmount(i.estimatedCostMicro)}</td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>` : '<div class="empty">该用户暂无实例</div>'}
      </div>
      <div class="detail-section">
        <div class="section-label">交易流水（最近 100 条）</div>
        ${txTable(data.transactions)}
      </div>
      <div class="modal-actions detail-actions">
        <button class="btn btn-ghost" id="user-detail-adjust">调整余额</button>
        <button class="btn btn-primary" data-modal-x>关闭</button>
      </div>
    `, 'wide');
    modal.el.querySelector('#user-detail-adjust').addEventListener('click', () => {
      modal.close();
      openAdjustModal(u);
    });
  });
}

async function loadAdminTab(tab) {
  const area = document.getElementById('admin-area');
  if (!area) return;

  if (tab === 'overview') {
    const o = await api('/api/admin/overview');
    const maxMicro = Math.max(1, ...o.revenue7d.map((day) => day.micro));
    const barsHtml = o.revenue7d.map((day) => {
      const pct = day.micro > 0 ? Math.max(4, Math.round((day.micro / maxMicro) * 100)) : 0;
      return `<div class="bar-col">
        <div class="bar-value">¥${yuanAmount(day.micro)}</div>
        <div class="bar-track"><div class="bar-fill" style="height:${pct}%"></div></div>
        <div class="bar-label">${esc(day.date)}</div>
      </div>`;
    }).join('');
    area.innerHTML = `
      <div class="stat-row">
        ${statCard('用户总数', String(o.usersCount), `今日新增 ${o.todayNewUsers}`)}
        ${statCard('运行中实例', String(o.runningInstances), `累计实例 ${o.totalInstances}`)}
        ${statCard('累计收入', `¥${yuanAmount(o.revenueMicro)}`, '实例消费合计')}
        ${statCard('今日收入', `¥${yuanAmount(o.todayRevenueMicro)}`)}
        ${statCard('今日充值', `¥${yuanAmount(o.todayRechargeMicro)}`, `待支付订单 ${o.pendingPayments}`)}
        ${statCard('用户余额总额', `¥${yuan(o.walletLiabilityMicro)}`, '待消耗预收款')}
        ${statCard('出海集群咨询', String(o.pendingInquiries ?? 0), `待审核开票 ${o.pendingInvoices ?? 0}`)}
      </div>
      <section class="panel" style="margin-bottom:14px">
        <div class="panel-head"><h3>近 7 日消费收入</h3><span class="muted small">单位：元</span></div>
        <div class="bars">${barsHtml}</div>
      </section>
      <section class="panel">
        <div class="panel-head"><h3>最近交易</h3></div>
        ${txTable(o.recentTransactions)}
      </section>`;
    return;
  }

  if (tab === 'offerings') {
    const [data, providerData] = await Promise.all([api('/api/admin/offerings'), api('/api/admin/providers')]);
    const { items, regions, gpuModels, providers } = data;
    const providerHealth = providerData.items || [];
    on('new-offering', () => openNewOfferingModal({ regions, gpuModels, providers }));
    on('edit-offering', (el) => {
      const offering = items.find((x) => x.id === Number(el.dataset.id));
      if (offering) openOfferingModal(offering);
    });
    on('toggle-offering', async (el) => {
      const id = Number(el.dataset.id);
      const status = el.dataset.next;
      try {
        await api(`/api/admin/offerings/${id}`, { method: 'PATCH', body: { status } });
        state.catalog = null;
        toast(status === 'online' ? '已上架' : '已下架', 'ok');
        await loadAdminTab('offerings');
      } catch (err) {
        toast(err.message, 'bad');
      }
    });
    const modeLabel = { 'live-adapter': '真实适配器已接入', 'env-ready': '已配密钥（就绪）', mock: '模拟调度模式' };
    area.innerHTML = `
      <section class="panel" style="margin-bottom:14px">
        <div class="panel-head">
          <h3>上游算力供应商与自营节点状态</h3>
          <span class="muted small">配置对应环境变量即可切换真实 API 调度</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>供应商</th><th>类型</th><th>覆盖区域</th><th>SLA</th><th>接入环境变量</th><th>当前模式</th></tr></thead>
            <tbody>
              ${providerHealth.map((p) => `
                <tr>
                  <td><b>${esc(p.name)}</b></td>
                  <td>${p.kind === 'owned' ? '<span class="badge badge-owned">自营</span>' : '<span class="badge badge-upstream">上游</span>'}</td>
                  <td class="small">${esc(p.regions)}</td>
                  <td class="mono small">${esc(p.sla)}</td>
                  <td class="mono small muted">${esc(p.envKey)}</td>
                  <td><span class="badge ${p.mode === 'mock' ? 'provisioning' : 'online'}">${modeLabel[p.mode] || esc(p.mode)}</span></td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </section>
      <div class="toolbar">
        <div class="muted small">共 ${items.length} 个算力商品</div>
        <button class="btn btn-primary btn-sm" data-action="new-offering">新增算力商品</button>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>ID</th><th>商品</th><th>地区 / 显卡</th><th>来源</th><th class="num">单价</th><th>库存（可用/总量）</th><th>占用</th><th>状态</th><th>操作</th></tr></thead>
          <tbody>
            ${items.map((o) => `
              <tr>
                <td>${o.id}</td>
                <td><div class="cell-title">${esc(o.title)}</div></td>
                <td>${regionHtml(o.region)}<div class="muted small">${esc(o.gpuModel.name)} ${o.gpuModel.vramGb}GB · ${o.vcpu} 核 / ${o.ramGb}GB / ${o.diskGb}GB</div></td>
                <td>${o.provider.kind === 'owned' ? '<span class="badge badge-owned">自营</span>' : `<span class="badge badge-upstream">${esc(o.provider.name)}</span>`}</td>
                <td class="num">¥${yuan(o.priceHourMicro)}/时</td>
                <td>${o.stockAvailable} / ${o.stockTotal}</td>
                <td>${o.inUse}</td>
                <td><span class="badge ${o.status === 'online' ? 'online' : 'offline'}">${o.status === 'online' ? '已上架' : '已下架'}</span></td>
                <td class="ops">
                  <button class="btn btn-ghost btn-sm" data-action="edit-offering" data-id="${o.id}">调价 / 库存</button>
                  <button class="btn btn-ghost btn-sm" data-action="toggle-offering" data-id="${o.id}" data-next="${o.status === 'online' ? 'offline' : 'online'}">${o.status === 'online' ? '下架' : '上架'}</button>
                </td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
    return;
  }

  if (tab === 'users') {
    const { items } = await api('/api/admin/users');
    on('adjust-balance', (el) => {
      const user = items.find((x) => x.id === Number(el.dataset.id));
      if (user) openAdjustModal(user);
    });
    on('user-detail', async (el) => {
      try {
        await openUserDetailModal(Number(el.dataset.id));
      } catch (err) {
        toast(err.message, 'bad');
      }
    });
    const rowHtml = (u) => `
      <tr>
        <td>${u.id}</td>
        <td>${esc(u.phone)}</td>
        <td>${u.role === 'admin' ? '<span class="badge badge-admin">管理员</span>' : '普通用户'}</td>
        <td class="num">¥${yuan(u.balanceMicro)}</td>
        <td class="num">${u.instanceCount}（占用 ${u.activeCount}）</td>
        <td class="num">¥${yuanAmount(u.consumedMicro)}</td>
        <td>${fmtDateTime(u.createdAt)}</td>
        <td class="ops"><button class="btn btn-ghost btn-sm" data-action="user-detail" data-id="${u.id}">详情</button><button class="btn btn-ghost btn-sm" data-action="adjust-balance" data-id="${u.id}">调整余额</button></td>
      </tr>`;
    area.innerHTML = `
      <div class="toolbar">
        <input id="user-search" class="search-input" type="search" placeholder="按手机号搜索用户">
        <div class="muted small">共 ${items.length} 位用户</div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>ID</th><th>手机号</th><th>角色</th><th class="num">余额</th><th class="num">实例数</th><th class="num">累计消费</th><th>注册时间</th><th>操作</th></tr></thead>
          <tbody id="user-rows"></tbody>
        </table>
      </div>`;
    const tbody = area.querySelector('#user-rows');
    const renderRows = (keyword = '') => {
      const list = items.filter((u) => !keyword || u.phone.includes(keyword));
      tbody.innerHTML = list.length ? list.map(rowHtml).join('') : '<tr><td colspan="8" class="muted">没有匹配的用户</td></tr>';
    };
    area.querySelector('#user-search').addEventListener('input', (event) => renderRows(event.target.value.trim()));
    renderRows();
    return;
  }

  if (tab === 'instances') {
    const { items } = await api('/api/admin/instances');
    const statusLabel = { provisioning: '创建中', running: '运行中', stopped: '已停机', terminated: '已销毁' };
    const rowHtml = (i) => `
      <tr>
        <td>${i.id}</td>
        <td>${esc(i.userPhone)}</td>
        <td>${esc(i.name)}</td>
        <td>${regionHtml(i.region)}<div class="muted small">${esc(i.gpu.name)} ${i.gpu.vramGb}GB · ${esc(i.image?.name || 'PyTorch 2.5')}</div></td>
        <td>${i.provider.kind === 'owned' ? '自营' : esc(i.provider.name)}</td>
        <td><span class="badge ${i.status}">${statusLabel[i.status] || esc(i.status)}</span></td>
        <td class="num">¥${yuan(i.priceHourMicro)}</td>
        <td class="num">¥${yuanAmount(i.estimatedCostMicro)}</td>
        <td class="num">${fmtDuration(i.runMs)}</td>
        <td>${fmtDateTime(i.createdAt)}</td>
      </tr>`;
    area.innerHTML = `
      <div class="toolbar">
        <div class="toolbar-left">
          <input id="inst-search" class="search-input" type="search" placeholder="搜索手机号 / 实例名称">
          <select id="inst-status">
            <option value="">全部状态</option>
            <option value="provisioning">创建中</option>
            <option value="running">运行中</option>
            <option value="stopped">已停机</option>
            <option value="terminated">已销毁</option>
          </select>
        </div>
        <div class="muted small">共 ${items.length} 条</div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>ID</th><th>用户</th><th>名称</th><th>地区 / 显卡</th><th>来源</th><th>状态</th><th class="num">单价</th><th class="num">累计消费</th><th class="num">已用时长</th><th>创建时间</th></tr></thead>
          <tbody id="inst-rows"></tbody>
        </table>
      </div>`;
    const tbody = area.querySelector('#inst-rows');
    const search = area.querySelector('#inst-search');
    const statusSelect = area.querySelector('#inst-status');
    const renderRows = () => {
      const keyword = search.value.trim().toLowerCase();
      const status = statusSelect.value;
      const list = items.filter((i) =>
        (!status || i.status === status)
        && (!keyword || i.userPhone.includes(keyword) || i.name.toLowerCase().includes(keyword)));
      tbody.innerHTML = list.length ? list.map(rowHtml).join('') : '<tr><td colspan="10" class="muted">没有匹配的实例</td></tr>';
    };
    search.addEventListener('input', renderRows);
    statusSelect.addEventListener('change', renderRows);
    renderRows();
    return;
  }

  if (tab === 'ops') {
    const [couponData, paymentData] = await Promise.all([api('/api/admin/coupons'), api('/api/admin/payments')]);
    const coupons = couponData.items;
    const payments = paymentData.items;

    on('new-coupon', () => openNewCouponModal());
    on('toggle-coupon', async (el) => {
      const id = Number(el.dataset.id);
      const status = el.dataset.next;
      try {
        await api(`/api/admin/coupons/${id}`, { method: 'PATCH', body: { status } });
        toast(status === 'active' ? '已启用' : '已停用', 'ok');
        await loadAdminTab('ops');
      } catch (err) {
        toast(err.message, 'bad');
      }
    });

    const payStatusLabel = { pending: '待支付', paid: '已到账', cancelled: '已取消' };
    const payRowHtml = (p) => `
      <tr>
        <td class="mono small">${esc(p.tradeNo)}</td>
        <td>${esc(p.userPhone)}</td>
        <td>${esc(p.channelLabel)}</td>
        <td class="num">¥${yuan(p.amountMicro)}</td>
        <td><span class="badge ${esc(p.status)}">${payStatusLabel[p.status] || esc(p.status)}</span></td>
        <td>${fmtDateTime(p.createdAt)}</td>
        <td>${fmtDateTime(p.paidAt)}</td>
      </tr>`;

    area.innerHTML = `
      <section class="panel" style="margin-bottom:14px">
        <div class="panel-head">
          <h3>兑换码</h3>
          <button class="btn btn-primary btn-sm" data-action="new-coupon">新增兑换码</button>
        </div>
        ${couponTableHtml(coupons)}
      </section>
      <section class="panel">
        <div class="panel-head"><h3>充值订单</h3><span class="muted small">共 ${payments.length} 笔</span></div>
        <div class="toolbar">
          <div class="toolbar-left">
            <input id="pay-search" class="search-input" type="search" placeholder="搜索手机号 / 支付单号" aria-label="搜索手机号或支付单号">
            <select id="pay-status" aria-label="按状态筛选充值订单">
              <option value="">全部状态</option>
              <option value="pending">待支付</option>
              <option value="paid">已到账</option>
              <option value="cancelled">已取消</option>
            </select>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>支付单号</th><th>用户</th><th>渠道</th><th class="num">金额</th><th>状态</th><th>创建时间</th><th>到账时间</th></tr></thead>
            <tbody id="pay-rows"></tbody>
          </table>
        </div>
      </section>`;

    const payTbody = area.querySelector('#pay-rows');
    const paySearch = area.querySelector('#pay-search');
    const payStatus = area.querySelector('#pay-status');
    const renderPayments = () => {
      const keyword = paySearch.value.trim().toLowerCase();
      const status = payStatus.value;
      const list = payments.filter((p) =>
        (!status || p.status === status)
        && (!keyword || p.userPhone.includes(keyword) || p.tradeNo.toLowerCase().includes(keyword)));
      payTbody.innerHTML = list.length ? list.map(payRowHtml).join('') : '<tr><td colspan="7" class="muted">没有匹配的充值订单</td></tr>';
    };
    paySearch.addEventListener('input', renderPayments);
    payStatus.addEventListener('change', renderPayments);
    renderPayments();
    return;
  }

  if (tab === 'enterprise') {
    const [inquiryData, invoiceData] = await Promise.all([api('/api/admin/inquiries'), api('/api/admin/invoices')]);
    const inquiries = inquiryData.items || [];
    const invoices = invoiceData.items || [];

    const inquiryStatusLabel = { new: '待跟进', contacted: '已联系', quoted: '已报价', closed: '已完成' };
    const invoiceStatusLabel = { pending: '待审核', issued: '已开具', rejected: '已驳回' };

    on('edit-inquiry', (el) => {
      const q = inquiries.find((item) => item.id === Number(el.dataset.id));
      if (!q) return;
      const modal = openModal(`
        <div class="modal-head"><h3>跟进出海咨询 #${q.id}</h3><button class="modal-x" data-modal-x aria-label="关闭">✕</button></div>
        <div class="rent-summary">
          <div class="rent-gpu">${esc(q.company)} · ${q.gpuCount}× ${esc(q.gpuModel)}</div>
          <div class="muted small">联系人：${esc(q.contactName)}（${esc(q.contactInfo)}） · 目标区域：${esc(q.targetMarket)}</div>
          ${q.notes ? `<div class="small" style="margin-top:6px">客户说明：${esc(q.notes)}</div>` : ''}
        </div>
        <label class="field"><span>跟进状态</span>
          <select id="admin-inq-status">
            <option value="new" ${q.status === 'new' ? 'selected' : ''}>待跟进</option>
            <option value="contacted" ${q.status === 'contacted' ? 'selected' : ''}>已联系</option>
            <option value="quoted" ${q.status === 'quoted' ? 'selected' : ''}>已出具方案报价</option>
            <option value="closed" ${q.status === 'closed' ? 'selected' : ''}>已完成</option>
          </select>
        </label>
        <label class="field"><span>顾问备注（状态变更时会通知客户）</span><textarea id="admin-inq-note" rows="3" maxlength="300">${esc(q.adminNote || '')}</textarea></label>
        <div class="modal-actions">
          <button class="btn btn-ghost" data-modal-x>取消</button>
          <button class="btn btn-primary" id="admin-inq-save">保存</button>
        </div>
      `);
      modal.el.querySelector('#admin-inq-save').addEventListener('click', async (event) => {
        const btn = event.currentTarget;
        btn.disabled = true;
        try {
          await api(`/api/admin/inquiries/${q.id}`, {
            method: 'PATCH',
            body: {
              status: modal.el.querySelector('#admin-inq-status').value,
              adminNote: modal.el.querySelector('#admin-inq-note').value.trim(),
            },
          });
          modal.close();
          toast('咨询状态已更新', 'ok');
          await loadAdminTab('enterprise');
        } catch (err) {
          toast(err.message, 'bad');
          btn.disabled = false;
        }
      });
    });

    on('process-invoice', async (el) => {
      const id = Number(el.dataset.id);
      const status = el.dataset.status;
      try {
        await api(`/api/admin/invoices/${id}`, {
          method: 'PATCH',
          body: { status, adminNote: status === 'issued' ? '电子发票已发送至财务邮箱' : '发票抬头或税号有误，请核对后重提' },
        });
        toast(status === 'issued' ? '已标记为已开具' : '已驳回开票申请', 'ok');
        await loadAdminTab('enterprise');
      } catch (err) {
        toast(err.message, 'bad');
      }
    });

    area.innerHTML = `
      <section class="panel" style="margin-bottom:14px">
        <div class="panel-head"><h3>出海集群预约 / B300 咨询</h3><span class="muted small">共 ${inquiries.length} 条</span></div>
        ${inquiries.length ? `
          <div class="table-wrap">
            <table>
              <thead><tr><th>ID</th><th>企业 / 联系人</th><th>需求配置</th><th>目标区域</th><th>预算</th><th>状态</th><th>提交时间</th><th>操作</th></tr></thead>
              <tbody>
                ${inquiries.map((q) => `
                  <tr>
                    <td>#${q.id}</td>
                    <td><b>${esc(q.company)}</b><div class="muted small">${esc(q.contactName)} · ${esc(q.contactInfo)}</div></td>
                    <td class="mono">${q.gpuCount}× ${esc(q.gpuModel)}</td>
                    <td>${esc(q.targetMarket)}</td>
                    <td class="small">${esc(q.budgetMonth || '-')}</td>
                    <td><span class="badge ${q.status === 'quoted' || q.status === 'closed' ? 'online' : 'provisioning'}">${inquiryStatusLabel[q.status] || esc(q.status)}</span></td>
                    <td>${fmtDateTime(q.createdAt)}</td>
                    <td class="ops"><button class="btn btn-ghost btn-sm" data-action="edit-inquiry" data-id="${q.id}">跟进</button></td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>` : `<div class="empty">暂无企业出海咨询记录</div>`}
      </section>
      <section class="panel">
        <div class="panel-head"><h3>国内增值税发票审核</h3><span class="muted small">共 ${invoices.length} 条</span></div>
        ${invoices.length ? `
          <div class="table-wrap">
            <table>
              <thead><tr><th>ID</th><th>用户</th><th>抬头 / 税号</th><th>类型</th><th class="num">金额</th><th>邮箱</th><th>状态</th><th>操作</th></tr></thead>
              <tbody>
                ${invoices.map((inv) => `
                  <tr>
                    <td>#${inv.id}</td>
                    <td class="mono small">${esc(inv.userPhone || '-')}</td>
                    <td>${esc(inv.title)}<div class="mono small muted">${esc(inv.taxId)}</div></td>
                    <td class="small">${esc(inv.invoiceTypeLabel)}</td>
                    <td class="num mono">¥${yuan(inv.amountMicro)}</td>
                    <td class="small">${esc(inv.email)}</td>
                    <td><span class="badge ${inv.status === 'issued' ? 'online' : inv.status === 'rejected' ? 'terminated' : 'provisioning'}">${invoiceStatusLabel[inv.status] || esc(inv.status)}</span></td>
                    <td class="ops">
                      ${inv.status === 'pending'
                        ? `<button class="btn btn-primary btn-sm" data-action="process-invoice" data-id="${inv.id}" data-status="issued">标记已开具</button><button class="btn btn-ghost btn-sm" data-action="process-invoice" data-id="${inv.id}" data-status="rejected">驳回</button>`
                        : `<span class="muted small">${fmtDateTime(inv.processedAt)}</span>`}
                    </td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>` : `<div class="empty">暂无发票审核记录</div>`}
      </section>`;
  }
}

async function viewAdmin(root) {
  if (!state.user) {
    navigate('/login');
    return;
  }
  if (state.user.role !== 'admin') {
    root.innerHTML = `<div class="empty big"><div>需要管理员权限</div><p class="muted">请使用管理员账号登录。</p></div>`;
    return;
  }

  const tab = state.adminTab || 'overview';
  root.innerHTML = `
    <div class="page-head">
      <div><h1>管理后台</h1><p class="muted">全球资源定价 · 用户余额 · 实例与营收</p></div>
    </div>
    <div class="tabs">
      ${[['overview', '概览'], ['offerings', '资源与定价'], ['users', '用户'], ['instances', '实例'], ['ops', '运营'], ['enterprise', '企业与出海']]
        .map(([key, label]) => `<button class="tab ${tab === key ? 'active' : ''}" data-action="admin-tab" data-tab="${key}">${label}</button>`)
        .join('')}
    </div>
    <section id="admin-area"><div class="loading">加载中…</div></section>`;

  on('admin-tab', (el) => {
    state.adminTab = el.dataset.tab;
    viewAdmin(document.getElementById('app')).catch((err) => toast(err.message, 'bad'));
  });

  await loadAdminTab(tab);
}

/* ---------- Boot ---------- */

async function openNotificationsModal() {
  const data = await api('/api/notifications');
  state.unreadNotifications = data.unread;
  renderNav();
  const itemsHtml = data.items.length
    ? data.items.map((n) => `
        <div class="notif-item ${n.read ? '' : 'unread'}" data-notif-id="${n.id}">
          <div class="notif-head"><b>${esc(n.title)}</b><span class="notif-time">${fmtDateTime(n.createdAt)}</span></div>
          <div class="notif-msg">${esc(n.message)}</div>
        </div>`).join('')
    : `<div class="empty">暂无消息</div>`;
  const modal = openModal(`
    <div class="modal-head"><h3>消息通知</h3><button class="modal-x" data-modal-x>✕</button></div>
    <div class="notif-list">${itemsHtml}</div>
    <div class="modal-actions detail-actions">
      <button class="btn btn-ghost" id="notif-read-all" ${data.unread ? '' : 'disabled'}>全部标为已读</button>
      <button class="btn btn-primary" data-modal-x>关闭</button>
    </div>
  `, 'wide');

  modal.el.querySelector('#notif-read-all')?.addEventListener('click', async () => {
    try {
      await api('/api/notifications/read-all', { method: 'POST', body: {} });
      toast('已全部标为已读', 'ok');
      modal.close();
      await openNotificationsModal();
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  modal.el.querySelectorAll('.notif-item.unread').forEach((el) => {
    el.addEventListener('click', async () => {
      try {
        await api(`/api/notifications/${el.dataset.notifId}/read`, { method: 'POST', body: {} });
        el.classList.remove('unread');
        state.unreadNotifications = Math.max(0, Number(state.unreadNotifications || 1) - 1);
        renderNav();
      } catch (err) {
        toast(err.message, 'bad');
      }
    });
  });
}

async function refreshMe() {
  const data = await api('/api/auth/me');
  state.user = data.user;
  state.unreadNotifications = data.unreadNotifications ?? 0;
  renderNav();
}

async function render() {
  const root = document.getElementById('app');
  renderNav();
  const path = currentPath();
  try {
    if (path === '/overseas') await viewOverseas(root);
    else if (path === '/console') await viewConsole(root);
    else if (path === '/wallet') await viewWallet(root);
    else if (path === '/login') viewLogin(root, 'login');
    else if (path === '/admin') await viewAdmin(root);
    else await viewMarket(root);
  } catch (err) {
    root.innerHTML = `<div class="empty big"><div>页面加载失败</div><p class="muted">${esc(err.message)}</p><button class="btn btn-primary" data-action="reload">重试</button></div>`;
    on('reload', () => render());
  }
}

document.addEventListener('click', async (event) => {
  const el = event.target.closest('[data-action]');
  if (!el) return;
  const handler = clickHandlers[el.dataset.action];
  if (!handler) return;
  event.preventDefault();
  try {
    await handler(el, event);
  } catch (err) {
    toast(err.message || '操作失败', 'bad');
  }
});

document.addEventListener('submit', async (event) => {
  const form = event.target.closest('form[data-form]');
  if (!form) return;
  event.preventDefault();
  const handler = submitHandlers[form.dataset.form];
  if (handler) await handler(form);
});

on('copy', (el) => copyText(el.dataset.text, el.dataset.label, el));
on('open-notifications', () => openNotificationsModal().catch((err) => toast(err.message, 'bad')));

on('logout', () => {
  state.token = '';
  state.user = null;
  state.catalog = null;
  state.sshKeys = null;
  state.unreadNotifications = 0;
  localStorage.removeItem('ob_token');
  toast('已退出登录');
  navigate('/market');
});

setInterval(() => {
  if (currentPath() === '/console' && state.user) {
    refreshConsole().catch(() => {});
  }
}, 3000);

async function boot() {
  document.addEventListener('input', (event) => {
    const input = event.target;
    if (input instanceof HTMLElement && input.classList.contains('is-invalid')) {
      setFieldError(input, '');
      const scope = input.closest('form, .modal, .panel');
      if (scope) clearFormError(scope);
    }
  });
  initTableScrollEnhance();
  if (state.token) {
    try {
      await refreshMe();
    } catch {
      state.token = '';
      state.user = null;
      localStorage.removeItem('ob_token');
    }
  }
  window.addEventListener('hashchange', () => {
    window.scrollTo(0, 0);
    render();
  });
  await render();
}

boot();
