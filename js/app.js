/* POS Matoom — main application logic */
(function () {
  'use strict';

  // ---------- helpers ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const money = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmt = (n) => '฿' + money.format(Number(n) || 0);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  const dateKey = (d) => {
    const x = new Date(d);
    return x.getFullYear() + String(x.getMonth() + 1).padStart(2, '0') + String(x.getDate()).padStart(2, '0');
  };
  const fmtDateTime = (iso) => new Date(iso).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' });

  let toastTimer;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('is-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-show'), 2200);
  }

  function confirmDialog(text) {
    return new Promise((resolve) => {
      const dlg = $('#confirmDialog');
      $('#confirmText').textContent = text;
      const ok = $('#confirmOkBtn');
      const onOk = () => { cleanup(); dlg.close(); resolve(true); };
      const onClose = () => { cleanup(); resolve(false); };
      const cleanup = () => { ok.removeEventListener('click', onOk); dlg.removeEventListener('close', onClose); };
      ok.addEventListener('click', onOk);
      dlg.addEventListener('close', onClose);
      dlg.showModal();
    });
  }

  function download(filename, text, type = 'application/json') {
    const blob = new Blob([text], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function makeQrImg(payload, cellSize = 6) {
    const qr = window.qrcode(0, 'M');
    qr.addData(payload);
    qr.make();
    const img = new Image();
    img.src = qr.createDataURL(cellSize, 2);
    img.alt = 'PromptPay QR';
    return img;
  }

  // ---------- state ----------
  Store.seedIfEmpty();
  let products = Store.getProducts();
  let sales = Store.getSales();
  let settings = Store.getSettings();

  let cart = [];                       // [{ id, name, price, qty }]
  let discount = { type: 'amt', value: 0 };
  let activeCategory = 'all';
  let search = '';
  let payMethod = 'cash';
  let currentPayload = null;           // PromptPay payload shown in the dialog

  // ---------- navigation ----------
  function showView(name) {
    $$('.view').forEach((v) => v.classList.toggle('is-active', v.id === 'view-' + name));
    $$('.tab').forEach((t) => t.classList.toggle('is-active', t.dataset.view === name));
    if (name === 'history') renderHistory();
    if (name === 'products') renderProducts();
    if (name === 'settings') renderSettings();
    window.scrollTo(0, 0);
  }
  $$('.tab').forEach((t) => t.addEventListener('click', () => showView(t.dataset.view)));

  // generic close buttons inside dialogs
  $$('dialog [data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));

  // ---------- header ----------
  const CARD_SIZES = ['sm', 'md', 'lg'];
  function applyCardSize(size) {
    document.body.dataset.cardSize = CARD_SIZES.includes(size) ? size : 'lg';
  }
  function renderHeader() {
    $('#shopNameDisplay').textContent = settings.shopName || 'POS Matoom';
    document.title = (settings.shopName ? settings.shopName + ' — ' : '') + 'POS Matoom';
    applyCardSize(settings.cardSize);
  }

  // ---------- catalog ----------
  function categories() {
    const set = new Set(products.filter((p) => p.active !== false).map((p) => (p.category || '').trim()).filter(Boolean));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'th'));
  }

  function renderCatalog() {
    const cats = categories();
    if (activeCategory !== 'all' && !cats.includes(activeCategory)) activeCategory = 'all';
    $('#categoryChips').innerHTML =
      `<button class="chip ${activeCategory === 'all' ? 'is-active' : ''}" data-cat="all">ทั้งหมด</button>` +
      cats.map((c) => `<button class="chip ${activeCategory === c ? 'is-active' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');

    const q = search.trim().toLowerCase();
    const list = products.filter((p) =>
      p.active !== false &&
      (activeCategory === 'all' || (p.category || '').trim() === activeCategory) &&
      (!q || p.name.toLowerCase().includes(q)));

    const grid = $('#productGrid');
    if (!list.length) {
      grid.innerHTML = `<div class="empty">${products.length ? 'ไม่พบสินค้า' : 'ยังไม่มีสินค้า ไปที่เมนู “สินค้า” เพื่อเพิ่ม'}</div>`;
      return;
    }
    grid.innerHTML = list.map((p) => {
      const tracked = hasStock(p);
      const out = tracked && p.stock <= 0;
      const badge = !tracked ? '' :
        out ? '<span class="stock-badge is-out">หมด</span>' :
        `<span class="stock-badge ${p.stock <= LOW_STOCK ? 'is-low' : ''}">เหลือ ${p.stock}</span>`;
      const visual = p.image ? `<img class="product-img" src="${esc(p.image)}" alt="">` : '';
      return `
      <button class="product-card ${out ? 'is-out' : ''}" data-id="${esc(p.id)}" ${out ? 'aria-disabled="true"' : ''}>
        ${badge}
        ${visual}
        <span class="product-name">${esc(p.name)}</span>
        <span class="product-price">${fmt(p.price)}</span>
      </button>`;
    }).join('');
  }

  // ---------- stock helpers ----------
  const LOW_STOCK = 5;
  function hasStock(p) { return p && p.stock !== null && p.stock !== undefined && p.stock !== '' && Number.isFinite(Number(p.stock)); }
  function inCart(id) { const l = cart.find((x) => x.id === id); return l ? l.qty : 0; }
  // true if one more unit of product p can be added to the cart
  function canAddOne(p) {
    if (!hasStock(p)) return true;
    return inCart(p.id) + 1 <= Number(p.stock);
  }
  function stockWarn(p) {
    toast(hasStock(p) && p.stock <= 0 ? `“${p.name}” หมดสต็อก` : `“${p.name}” เหลือในสต็อก ${p.stock} ชิ้น`);
  }

  $('#categoryChips').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    activeCategory = chip.dataset.cat;
    renderCatalog();
  });
  $('#searchInput').addEventListener('input', (e) => { search = e.target.value; renderCatalog(); });
  $('#productGrid').addEventListener('click', (e) => {
    const card = e.target.closest('.product-card');
    if (card) addToCart(card.dataset.id);
  });

  // ---------- cart ----------
  function addToCart(id) {
    const p = products.find((x) => x.id === id);
    if (!p) return;
    if (!canAddOne(p)) { stockWarn(p); return; }
    const line = cart.find((l) => l.id === id);
    if (line) line.qty += 1;
    else cart.push({ id: p.id, name: p.name, price: Number(p.price), qty: 1 });
    renderCart();
  }
  function changeQty(id, delta) {
    const line = cart.find((l) => l.id === id);
    if (!line) return;
    if (delta > 0) {
      const p = products.find((x) => x.id === id);
      if (p && !canAddOne(p)) { stockWarn(p); return; }
    }
    line.qty += delta;
    if (line.qty <= 0) cart = cart.filter((l) => l.id !== id);
    renderCart();
  }
  function clearCart() {
    cart = [];
    discount = { type: 'amt', value: 0 };
    $('#discountValue').value = '';
    $('#discountType').value = 'amt';
    renderCart();
  }
  function totals() {
    const subtotal = round2(cart.reduce((s, l) => s + l.price * l.qty, 0));
    let disc = discount.type === 'pct' ? subtotal * Math.min(discount.value, 100) / 100 : discount.value;
    disc = round2(Math.min(Math.max(disc, 0), subtotal));
    return { subtotal, discount: disc, total: round2(subtotal - disc) };
  }

  function renderCart() {
    const box = $('#cartLines');
    if (!cart.length) {
      box.innerHTML = '<div class="empty">แตะสินค้าเพื่อเพิ่มลงตะกร้า</div>';
    } else {
      box.innerHTML = cart.map((l) => `
        <div class="cart-line" data-id="${esc(l.id)}">
          <div>
            <div class="cart-line-name">${esc(l.name)}</div>
            <div class="cart-line-price">${fmt(l.price)} × ${l.qty}</div>
            <div class="qty">
              <button data-act="dec" aria-label="ลด">−</button>
              <span>${l.qty}</span>
              <button data-act="inc" aria-label="เพิ่ม">+</button>
              <button data-act="rm" class="remove" aria-label="ลบ">✕</button>
            </div>
          </div>
          <div class="cart-line-total">${fmt(l.price * l.qty)}</div>
        </div>`).join('');
    }
    const t = totals();
    $('#cartSubtotal').textContent = fmt(t.subtotal);
    $('#cartTotal').textContent = fmt(t.total);
    $('#checkoutBtn').disabled = cart.length === 0;
    $('#checkoutBtn').textContent = cart.length ? `ชำระเงิน ${fmt(t.total)}` : 'ชำระเงิน';
    const count = cart.reduce((s, l) => s + l.qty, 0);
    $('#cartBarCount').textContent = count;
    $('#cartBarTotal').textContent = fmt(t.total);
    $('#cartBar').classList.toggle('is-hidden', count === 0 && !$('#cartPanel').classList.contains('is-open'));
    if (count === 0) $('#cartPanel').classList.remove('is-open');
  }

  $('#cartLines').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const id = btn.closest('.cart-line').dataset.id;
    if (btn.dataset.act === 'inc') changeQty(id, 1);
    if (btn.dataset.act === 'dec') changeQty(id, -1);
    if (btn.dataset.act === 'rm') changeQty(id, -Infinity);
  });
  $('#clearCartBtn').addEventListener('click', clearCart);
  $('#discountValue').addEventListener('input', (e) => { discount.value = Number(e.target.value) || 0; renderCart(); });
  $('#discountType').addEventListener('change', (e) => { discount.type = e.target.value; renderCart(); });
  $('#cartBar').addEventListener('click', () => {
    $('#cartPanel').classList.toggle('is-open');
  });
  // tapping outside the sheet on mobile closes it.
  // Runs in the capture phase so the check happens before the cart's own click
  // handler re-renders the lines (which would detach the tapped +/- button and
  // make it look like a tap outside the sheet).
  document.addEventListener('click', (e) => {
    const panel = $('#cartPanel');
    if (!panel.classList.contains('is-open')) return;
    if (panel.contains(e.target) || $('#cartBar').contains(e.target)) return;
    if (document.querySelector('dialog[open]')) return;
    panel.classList.remove('is-open');
  }, true);

  // ---------- payment ----------
  const payDialog = $('#payDialog');
  function openPayment() {
    if (!cart.length) return;
    const t = totals();
    $('#payTotal').textContent = fmt(t.total);
    $('#cashReceived').value = '';
    $('#payNote').value = '';
    setPayMethod('cash');
    renderQuickCash(t.total);
    renderCashChange();
    payDialog.showModal();
    setTimeout(() => $('#cashReceived').focus(), 50);
  }
  function setPayMethod(m) {
    payMethod = m;
    $$('.seg').forEach((s) => s.classList.toggle('is-active', s.dataset.method === m));
    $('#payCash').classList.toggle('is-active', m === 'cash');
    $('#payQr').classList.toggle('is-active', m === 'promptpay');
    if (m === 'promptpay') renderQr();
    else renderCashChange();
  }
  $$('.seg').forEach((s) => s.addEventListener('click', () => setPayMethod(s.dataset.method)));

  function renderQuickCash(total) {
    const notes = [20, 50, 100, 500, 1000];
    const options = [Math.ceil(total)];
    notes.forEach((n) => { const v = Math.ceil(total / n) * n; if (v > total && !options.includes(v)) options.push(v); });
    const uniq = Array.from(new Set(options)).sort((a, b) => a - b).slice(0, 6);
    $('#quickCash').innerHTML = uniq.map((v, i) =>
      `<button type="button" class="btn btn-ghost" data-amt="${v}">${i === 0 && v === total ? 'พอดี' : fmt(v)}</button>`).join('');
  }
  $('#quickCash').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-amt]');
    if (!b) return;
    $('#cashReceived').value = b.dataset.amt;
    renderCashChange();
  });
  function renderCashChange() {
    const t = totals();
    const received = Number($('#cashReceived').value) || 0;
    const change = round2(received - t.total);
    const row = $('.change-row');
    row.classList.toggle('is-short', change < 0);
    $('#cashChange').textContent = change < 0 ? `ขาดอีก ${fmt(-change)}` : fmt(change);
    $('#confirmPayBtn').disabled = payMethod === 'cash' && received < t.total;
  }
  $('#cashReceived').addEventListener('input', renderCashChange);
  // Enter in the note field confirms the payment, like finishing a form
  $('#payNote').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const btn = $('#confirmPayBtn');
    if (!btn.disabled) btn.click();
  });

  function renderQr() {
    const t = totals();
    const box = $('#qrBox');
    const info = $('#qrInfo');
    currentPayload = null;
    box.innerHTML = '';
    if (!settings.promptpayId) {
      box.innerHTML = '<div class="qr-error">ยังไม่ได้ตั้งค่าพร้อมเพย์<br><small>ไปที่เมนู “ตั้งค่า” แล้วใส่หมายเลขพร้อมเพย์ของร้าน</small></div>';
      info.textContent = '';
      $('#confirmPayBtn').disabled = true;
      $('#qrFullBtn').disabled = true;
      return;
    }
    try {
      currentPayload = PromptPay.generatePayload(settings.promptpayType, settings.promptpayId, t.total);
      box.appendChild(makeQrImg(currentPayload, 6));
      info.textContent = `${settings.shopName} · พร้อมเพย์ ${PromptPay.displayTarget(settings.promptpayType, settings.promptpayId)} · ${fmt(t.total)}`;
      $('#confirmPayBtn').disabled = false;
      $('#qrFullBtn').disabled = false;
    } catch (err) {
      box.innerHTML = `<div class="qr-error">${esc(err.message)}</div>`;
      info.textContent = '';
      $('#confirmPayBtn').disabled = true;
      $('#qrFullBtn').disabled = true;
    }
  }
  $('#qrFullBtn').addEventListener('click', () => {
    if (!currentPayload) return;
    const t = totals();
    $('#qrFullShop').textContent = settings.shopName;
    $('#qrFullBox').innerHTML = '';
    $('#qrFullBox').appendChild(makeQrImg(currentPayload, 10));
    $('#qrFullAmount').textContent = fmt(t.total);
    $('#qrFullDialog').showModal();
  });

  $('#checkoutBtn').addEventListener('click', openPayment);
  $('#confirmPayBtn').addEventListener('click', () => {
    const t = totals();
    const received = payMethod === 'cash' ? Number($('#cashReceived').value) || 0 : t.total;
    if (payMethod === 'cash' && received < t.total) return;
    if (payMethod === 'promptpay' && !currentPayload) return;
    const sale = createSale(payMethod, received);
    payDialog.close();
    clearCart();
    showReceipt(sale);
    toast('บันทึกการขายแล้ว ' + sale.no);
  });

  function nextBillNo(now) {
    const key = dateKey(now);
    const todayCount = sales.filter((s) => s.no.startsWith(key)).length;
    return key + '-' + String(todayCount + 1).padStart(3, '0');
  }
  function createSale(method, received) {
    const now = new Date();
    const t = totals();
    const sale = {
      id: Store.uid(),
      no: nextBillNo(now),
      at: now.toISOString(),
      items: cart.map((l) => ({ id: l.id, name: l.name, price: l.price, qty: l.qty })),
      subtotal: t.subtotal,
      discount: t.discount,
      total: t.total,
      method,                          // 'cash' | 'promptpay'
      received: round2(received),
      change: method === 'cash' ? round2(received - t.total) : 0,
      note: $('#payNote').value.trim(),
      voided: false,
    };
    sales.push(sale);
    Store.saveSales(sales);
    adjustStock(sale.items, -1);
    return sale;
  }
  // direction -1 = sold (deduct), +1 = voided (return to stock)
  function adjustStock(items, direction) {
    let touched = false;
    items.forEach((i) => {
      if (!i.id) return;
      const p = products.find((x) => x.id === i.id);
      if (!p || !hasStock(p)) return;
      p.stock = Math.max(0, Number(p.stock) + direction * i.qty);
      touched = true;
    });
    if (touched) { Store.saveProducts(products); renderCatalog(); renderProducts(); }
  }

  // ---------- receipt ----------
  function receiptHtml(sale) {
    const method = sale.method === 'cash' ? 'เงินสด' : 'พร้อมเพย์';
    return `
      <div class="r-center r-shop">${esc(settings.shopName)}</div>
      <div class="r-center r-muted">เลขที่ ${esc(sale.no)} · ${esc(fmtDateTime(sale.at))}</div>
      ${sale.voided ? '<div class="r-center" style="color:#c2410c;font-weight:700">— ยกเลิกแล้ว —</div>' : ''}
      <hr>
      <table>
        ${sale.items.map((i) => `<tr><td>${esc(i.name)} × ${i.qty}</td><td class="num">${fmt(i.price * i.qty)}</td></tr>`).join('')}
      </table>
      <hr>
      <table>
        <tr><td>ยอดรวม</td><td class="num">${fmt(sale.subtotal)}</td></tr>
        ${sale.discount ? `<tr><td>ส่วนลด</td><td class="num">−${fmt(sale.discount)}</td></tr>` : ''}
        <tr class="r-total"><td>สุทธิ</td><td class="num">${fmt(sale.total)}</td></tr>
        <tr><td>ชำระโดย</td><td class="num">${method}</td></tr>
        ${sale.method === 'cash' ? `<tr><td>รับเงิน</td><td class="num">${fmt(sale.received)}</td></tr><tr><td>เงินทอน</td><td class="num">${fmt(sale.change)}</td></tr>` : ''}
      </table>
      ${sale.note ? `<div class="r-note">หมายเหตุ: ${esc(sale.note)}</div>` : ''}
      <hr>
      <div class="r-center r-muted">${esc(settings.receiptFooter || '')}</div>`;
  }
  let receiptSale = null;
  function showReceipt(sale) {
    receiptSale = sale;
    $('#receiptBody').innerHTML = receiptHtml(sale);
    $('#voidBtn')?.remove();
    if (!sale.voided) {
      const b = document.createElement('button');
      b.id = 'voidBtn';
      b.className = 'btn btn-danger';
      b.textContent = 'ยกเลิกบิล';
      b.addEventListener('click', async () => {
        $('#receiptDialog').close();
        const ok = await confirmDialog(`ยกเลิกบิล ${sale.no} ยอด ${fmt(sale.total)} ใช่ไหม? รายการนี้จะไม่ถูกนับในยอดขาย`);
        if (!ok) return;
        sale.voided = true;
        Store.saveSales(sales);
        adjustStock(sale.items, +1);
        renderHistory();
        toast('ยกเลิกบิลแล้ว');
      });
      $('#receiptDialog .dialog-actions').prepend(b);
    }
    $('#receiptDialog').showModal();
  }
  $('#printReceiptBtn').addEventListener('click', () => {
    if (!receiptSale) return;
    $('#printArea').innerHTML = `<div class="receipt">${receiptHtml(receiptSale)}</div>`;
    window.print();
  });

  // ---------- history ----------
  function rangeFilter(range) {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (range === 'today') return (s) => new Date(s.at) >= start;
    if (range === 'yesterday') {
      const y = new Date(start); y.setDate(y.getDate() - 1);
      return (s) => { const d = new Date(s.at); return d >= y && d < start; };
    }
    if (range === '7d') { const d = new Date(start); d.setDate(d.getDate() - 6); return (s) => new Date(s.at) >= d; }
    if (range === 'month') { const d = new Date(now.getFullYear(), now.getMonth(), 1); return (s) => new Date(s.at) >= d; }
    return () => true;
  }
  function renderHistory() {
    const range = $('#historyRange').value;
    const list = sales.filter(rangeFilter(range)).sort((a, b) => (a.at < b.at ? 1 : -1));
    const live = list.filter((s) => !s.voided);
    $('#statTotal').textContent = fmt(live.reduce((s, x) => s + x.total, 0));
    $('#statCount').textContent = live.length;
    $('#statCash').textContent = fmt(live.filter((x) => x.method === 'cash').reduce((s, x) => s + x.total, 0));
    $('#statQr').textContent = fmt(live.filter((x) => x.method === 'promptpay').reduce((s, x) => s + x.total, 0));

    const box = $('#salesList');
    if (!list.length) { box.innerHTML = '<div class="empty">ยังไม่มีรายการขายในช่วงนี้</div>'; return; }
    box.innerHTML = list.map((s) => `
      <div class="sale ${s.voided ? 'is-void' : ''}" data-id="${esc(s.id)}">
        <div>
          <div class="sale-no">${esc(s.no)}${s.voided ? '<span class="tag">ยกเลิก</span>' : ''}</div>
          <div class="sale-meta">${esc(fmtDateTime(s.at))} · ${s.items.reduce((n, i) => n + i.qty, 0)} รายการ · ${esc(s.items.map((i) => i.name).join(', '))}</div>
          ${s.note ? `<div class="sale-note">📝 ${esc(s.note)}</div>` : ''}
        </div>
        <div>
          <div class="sale-total">${fmt(s.total)}</div>
          <div class="sale-method">${s.method === 'cash' ? '💵 เงินสด' : '📱 พร้อมเพย์'}</div>
        </div>
      </div>`).join('');
  }
  $('#historyRange').addEventListener('change', renderHistory);
  $('#salesList').addEventListener('click', async (e) => {
    const row = e.target.closest('.sale');
    if (!row) return;
    const sale = sales.find((s) => s.id === row.dataset.id);
    if (!sale) return;
    showReceipt(sale);
  });
  $('#exportCsvBtn').addEventListener('click', () => {
    const range = $('#historyRange').value;
    const list = sales.filter(rangeFilter(range)).sort((a, b) => (a.at < b.at ? -1 : 1));
    const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const rows = [['เลขที่บิล', 'วันเวลา', 'รายการ', 'ยอดรวม', 'ส่วนลด', 'สุทธิ', 'วิธีชำระ', 'รับเงิน', 'เงินทอน', 'สถานะ', 'หมายเหตุ']];
    list.forEach((s) => rows.push([
      s.no, new Date(s.at).toLocaleString('th-TH'), s.items.map((i) => `${i.name} x${i.qty}`).join('; '),
      s.subtotal, s.discount, s.total, s.method === 'cash' ? 'เงินสด' : 'พร้อมเพย์', s.received, s.change, s.voided ? 'ยกเลิก' : 'ปกติ',
      s.note || '',
    ]));
    const csv = '\uFEFF' + rows.map((r) => r.map(q).join(',')).join('\r\n');
    download(`sales-${range}-${dateKey(new Date())}.csv`, csv, 'text/csv;charset=utf-8');
  });

  // ---------- products ----------
  function renderProducts() {
    const box = $('#productTable');
    if (!products.length) { box.innerHTML = '<div class="empty">ยังไม่มีสินค้า กด “+ เพิ่มสินค้า”</div>'; return; }
    const list = [...products].sort((a, b) => (a.category || '').localeCompare(b.category || '', 'th') || a.name.localeCompare(b.name, 'th'));
    box.innerHTML = `<table>
      <thead><tr><th></th><th>ชื่อ</th><th>หมวดหมู่</th><th class="num">ราคา</th><th class="num">สต็อก</th><th>สถานะ</th><th></th></tr></thead>
      <tbody>${list.map((p) => `
        <tr class="${p.active === false ? 'is-inactive' : ''}" data-id="${esc(p.id)}">
          <td>${p.image ? `<img class="thumb" src="${esc(p.image)}" alt="">` : '<span class="thumb thumb-empty"></span>'}</td>
          <td>${esc(p.name)}</td>
          <td>${esc(p.category || '')}</td>
          <td class="num">${fmt(p.price)}</td>
          <td class="num stock-cell ${hasStock(p) ? (p.stock <= 0 ? 'is-out' : p.stock <= LOW_STOCK ? 'is-low' : '') : ''}">${hasStock(p) ? (p.stock <= 0 ? 'หมด' : p.stock) : '<span class="muted">—</span>'}</td>
          <td>${p.active === false ? 'ซ่อน' : 'แสดง'}</td>
          <td class="actions">
            <button class="btn btn-ghost btn-sm" data-act="edit">แก้ไข</button>
            <button class="btn btn-danger btn-sm" data-act="del">ลบ</button>
          </td>
        </tr>`).join('')}</tbody></table>`;
    $('#categoryList').innerHTML = categories().map((c) => `<option value="${esc(c)}">`).join('');
  }
  const productDialog = $('#productDialog');
  const productForm = $('#productForm');
  let pendingImage = null; // data URL of the image chosen in the open form, or null
  function setImagePreview(dataUrl) {
    pendingImage = dataUrl || null;
    const box = $('#productImgPreview');
    box.innerHTML = pendingImage ? `<img src="${esc(pendingImage)}" alt="">` : '<span class="muted">ไม่มีรูป</span>';
    $('#productImgRemove').hidden = !pendingImage;
  }
  // Shrink the chosen photo to a small JPEG so many products fit in localStorage.
  function shrinkImage(file, maxSide = 320) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.8));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('อ่านไฟล์รูปไม่ได้')); };
      img.src = url;
    });
  }
  $('#productImgInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try { setImagePreview(await shrinkImage(file)); }
    catch (err) { toast(err.message || 'อ่านไฟล์รูปไม่ได้'); }
  });
  $('#productImgRemove').addEventListener('click', () => setImagePreview(null));
  function openProductForm(p) {
    productForm.reset();
    setImagePreview(p ? p.image : null);
    productForm.elements.stock.value = p && hasStock(p) ? p.stock : '';
    $('#productFormTitle').textContent = p ? 'แก้ไขสินค้า' : 'เพิ่มสินค้า';
    productForm.elements.id.value = p ? p.id : '';
    productForm.elements.name.value = p ? p.name : '';
    productForm.elements.price.value = p ? p.price : '';
    productForm.elements.category.value = p ? p.category || '' : '';
    productForm.elements.active.checked = p ? p.active !== false : true;
    productDialog.showModal();
    setTimeout(() => productForm.elements.name.focus(), 50);
  }
  $('#addProductBtn').addEventListener('click', () => openProductForm(null));
  $('#productTable').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const id = btn.closest('tr').dataset.id;
    const p = products.find((x) => x.id === id);
    if (!p) return;
    if (btn.dataset.act === 'edit') openProductForm(p);
    if (btn.dataset.act === 'del') {
      const ok = await confirmDialog(`ลบสินค้า “${p.name}” ใช่ไหม?`);
      if (!ok) return;
      products = products.filter((x) => x.id !== id);
      cart = cart.filter((l) => l.id !== id);
      Store.saveProducts(products);
      renderProducts(); renderCatalog(); renderCart();
      toast('ลบสินค้าแล้ว');
    }
  });
  productForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = productForm.elements;
    const data = {
      name: f.name.value.trim(),
      price: round2(f.price.value),
      category: f.category.value.trim(),
      image: pendingImage,
      stock: f.stock.value.trim() === '' ? null : Math.max(0, Math.floor(Number(f.stock.value))),
      active: f.active.checked,
    };
    if (!data.name || !(data.price >= 0)) return;
    if (data.stock !== null && !Number.isFinite(data.stock)) data.stock = null;
    const before = JSON.stringify(products);
    if (f.id.value) {
      const p = products.find((x) => x.id === f.id.value);
      Object.assign(p, data);
      cart.forEach((l) => { if (l.id === p.id) { l.name = p.name; l.price = p.price; } });
      if (hasStock(p) && inCart(p.id) > p.stock) cart = cart.filter((l) => l.id !== p.id);
    } else {
      products.push({ id: Store.uid(), ...data });
    }
    try { Store.saveProducts(products); }
    catch (err) { products = JSON.parse(before); toast(err.message); return; }
    productDialog.close();
    renderProducts(); renderCatalog(); renderCart();
    toast('บันทึกสินค้าแล้ว');
  });

  // ---------- settings ----------
  const settingsForm = $('#settingsForm');
  function renderSettings() {
    const f = settingsForm.elements;
    f.shopName.value = settings.shopName;
    f.receiptFooter.value = settings.receiptFooter || '';
    f.promptpayType.value = settings.promptpayType;
    f.promptpayId.value = settings.promptpayId || '';
    f.cardSize.value = CARD_SIZES.includes(settings.cardSize) ? settings.cardSize : 'lg';
    applyCardSize(settings.cardSize); // undo any unsaved preview
    $('#settingsMsg').textContent = '';
    $('#settingsMsg').className = 'msg';
  }
  function readSettingsForm() {
    const f = settingsForm.elements;
    return {
      ...settings,
      shopName: f.shopName.value.trim() || 'ร้านของฉัน',
      receiptFooter: f.receiptFooter.value.trim(),
      promptpayType: f.promptpayType.value,
      promptpayId: f.promptpayId.value.replace(/\D/g, ''),
      cardSize: CARD_SIZES.includes(f.cardSize.value) ? f.cardSize.value : 'lg',
    };
  }
  // live preview while choosing; renderSettings() reverts it if not saved
  settingsForm.elements.cardSize.addEventListener('change', (e) => applyCardSize(e.target.value));
  settingsForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const next = readSettingsForm();
    const msg = $('#settingsMsg');
    if (next.promptpayId) {
      try { PromptPay.normalizeTarget(next.promptpayType, next.promptpayId); }
      catch (err) { msg.textContent = err.message; msg.className = 'msg err'; return; }
    }
    settings = next;
    Store.saveSettings(settings);
    renderHeader(); renderCatalog();
    msg.textContent = 'บันทึกแล้ว';
    msg.className = 'msg ok';
    toast('บันทึกการตั้งค่าแล้ว');
  });
  $('#testQrBtn').addEventListener('click', () => {
    const next = readSettingsForm();
    const msg = $('#settingsMsg');
    try {
      const payload = PromptPay.generatePayload(next.promptpayType, next.promptpayId, 1);
      $('#qrFullShop').textContent = next.shopName;
      $('#qrFullBox').innerHTML = '';
      $('#qrFullBox').appendChild(makeQrImg(payload, 10));
      $('#qrFullAmount').textContent = fmt(1) + ' (ทดสอบ)';
      $('#qrFullDialog').showModal();
      msg.textContent = 'ลองสแกนด้วยแอปธนาคาร ควรขึ้นชื่อบัญชีของคุณและยอด 1.00 บาท (ไม่ต้องกดโอน)';
      msg.className = 'msg ok';
    } catch (err) {
      msg.textContent = err.message;
      msg.className = 'msg err';
    }
  });

  $('#exportJsonBtn').addEventListener('click', () => {
    download(`pos-matoom-backup-${dateKey(new Date())}.json`, JSON.stringify(Store.exportAll(), null, 2));
  });
  $('#importJsonInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const ok = await confirmDialog(`กู้คืนข้อมูลจาก “${file.name}”? ข้อมูลปัจจุบันจะถูกแทนที่ทั้งหมด`);
      if (!ok) return;
      Store.importAll(data);
      reloadState();
      toast('กู้คืนข้อมูลแล้ว');
    } catch (err) {
      toast('กู้คืนไม่สำเร็จ: ' + err.message);
    }
  });
  $('#resetDemoBtn').addEventListener('click', async () => {
    const ok = await confirmDialog('แทนที่รายการสินค้าทั้งหมดด้วยสินค้าตัวอย่าง?');
    if (!ok) return;
    Store.resetDemoProducts();
    reloadState();
    toast('โหลดสินค้าตัวอย่างแล้ว');
  });
  $('#clearAllBtn').addEventListener('click', async () => {
    const ok = await confirmDialog('ล้างข้อมูลทั้งหมด (สินค้า ประวัติการขาย และการตั้งค่า)? การกระทำนี้ย้อนกลับไม่ได้');
    if (!ok) return;
    Store.clearAll();
    Store.seedIfEmpty();
    reloadState();
    toast('ล้างข้อมูลแล้ว');
  });

  function reloadState() {
    products = Store.getProducts();
    sales = Store.getSales();
    settings = Store.getSettings();
    cart = [];
    renderHeader(); renderCatalog(); renderCart(); renderSettings(); renderProducts(); renderHistory();
  }

  // ---------- keyboard shortcuts ----------
  document.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return;
    if (e.key === 'F2') { e.preventDefault(); openPayment(); }
    if (e.key === '/' && document.activeElement !== $('#searchInput')) { e.preventDefault(); $('#searchInput').focus(); }
  });

  // ---------- init ----------
  renderHeader();
  renderCatalog();
  renderCart();
})();
