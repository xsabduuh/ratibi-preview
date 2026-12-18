/* راتبي — UI logic */
(function () {
  'use strict';
  var C = window.RatibiCalc;
  var CFG = window.RatibiConfig || { PREVIEW: false, STORAGE_KEY: 'ratibi_v1' };
  var KEY = CFG.STORAGE_KEY;
  var MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'ماي', 'يونيو', 'يوليوز', 'غشت', 'شتنبر', 'أكتوبر', 'نونبر', 'دجنبر'];
  var PRIO_LABEL = { must: 'ضروري', important: 'مهم', later: 'يتصبر' };
  var CAT_COLORS = ['#E85D75', '#9B7EBD', '#E9A13B', '#5FA8A0', '#7FB069', '#B08968', '#E8845F', '#6B8FD4'];
  var Native = window.RatibiNative || null;

  var state = load();
  var currentTab = 'home';
  var filterCat = 'all';
  var sheetState = null; // {kind, ...}
  var toastTimer = null, toastUndo = null;
  var pendingImport = null;

  function load() {
    try {
      if (Native && Native.getState) {
        var nativeRaw = Native.getState();
        if (nativeRaw) {
          var ns = JSON.parse(nativeRaw);
          if (!C.validateState(ns)) return ns;
        }
      }
    } catch (e) {}
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return C.createBlankState();
      var s = JSON.parse(raw);
      if (C.validateState(s)) return C.createBlankState();
      return s;
    } catch (e) { return C.createBlankState(); }
  }
  function save() {
    var json = JSON.stringify(state);
    try { localStorage.setItem(KEY, json); } catch (e) {}
    try { if (Native && Native.setState) Native.setState(json); } catch (e) {}
  }

  /*PREVIEW-ONLY-START*/
  function loadDemo() {
    var s = C.createBlankState();
    s = C.setSalary(s, 3000, 28).state;
    var allocs = { 'العناية والجمال': 500, 'الملابس': 800, 'المواصلات': 400, 'ادخار': 500 };
    Object.keys(allocs).forEach(function (name) {
      var c = s.categories.filter(function (x) { return x.name === name; })[0];
      s = C.upsertCategory(s, { id: c.id, name: name, alloc: allocs[name] }).state;
    });
    var clothes = s.categories.filter(function (x) { return x.name === 'الملابس'; })[0];
    var beauty = s.categories.filter(function (x) { return x.name === 'العناية والجمال'; })[0];
    var r1 = C.addItem(s, { name: 'حذاء', est: 600, catId: clothes.id, priority: 'must' });
    s = r1.state;
    s = C.buyItem(s, r1.item.id, 550).state;
    s = C.addItem(s, { name: 'كريم', est: 150, catId: beauty.id, priority: 'important' }).state;
    state = s; save(); render(); setTab('home');
    toast('تعمرات البيانات التجريبية');
  }
  /*PREVIEW-ONLY-END*/
  function applyTheme() { document.body.setAttribute('data-theme', state.theme); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function money(n) { return '<bdi>' + C.formatMoney(n) + '</bdi>'; }
  function moneyDh(n) { return money(n) + ' درهم'; }
  function monthName(key) {
    var p = String(key || '').split('-');
    var m = parseInt(p[1], 10);
    return (MONTHS[m - 1] || '') + ' ' + (p[0] || '');
  }
  function fmtDate(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d)) return '';
    return d.getDate() + '/' + (d.getMonth() + 1) + '/' + d.getFullYear();
  }
  function parseAmount(v) {
    if (typeof v === 'number') return v;
    var s = String(v || '').replace(/\s/g, '').replace(',', '.');
    var n = parseFloat(s);
    return isNaN(n) ? NaN : n;
  }
  function catName(id) {
    var c = state.categories.filter(function (x) { return x.id === id; })[0];
    return c ? c.name : 'أخرى';
  }
  function catColor(id) {
    var c = state.categories.filter(function (x) { return x.id === id; })[0];
    return c ? c.color : '#B08968';
  }

  /* ---------- navigation + history ---------- */
  function setTab(tab, push) {
    currentTab = tab;
    document.querySelectorAll('.tab-panel').forEach(function (p) {
      p.hidden = p.getAttribute('data-panel') !== tab;
    });
    document.querySelectorAll('.tab-btn').forEach(function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-tab') === tab);
    });
    window.scrollTo(0, 0);
    if (push !== false) { try { history.pushState({ tab: tab }, ''); } catch (e) {} }
  }
  window.addEventListener('popstate', function (e) {
    if (sheetState) { closeSheet(false); return; }
    if (e.state && e.state.tab) setTab(e.state.tab, false);
  });

  /* ---------- sheets ---------- */
  var backdrop = document.getElementById('sheetBackdrop');
  var sheetContent = document.getElementById('sheetContent');
  function openSheet(html, kind, data) {
    document.getElementById('toast').hidden = true;
    sheetState = { kind: kind, data: data || {} };
    sheetContent.innerHTML = html;
    backdrop.hidden = false;
    try { history.pushState({ sheet: kind }, ''); } catch (e) {}
    var first = sheetContent.querySelector('input, textarea, select');
    if (first) setTimeout(function () { first.focus(); }, 60);
  }
  function closeSheet(pushBack) {
    sheetState = null;
    backdrop.hidden = true;
    sheetContent.innerHTML = '';
    if (pushBack) { try { history.back(); } catch (e) {} }
  }
  backdrop.addEventListener('click', function (e) { if (e.target === backdrop) closeSheet(true); });

  function sheetError(msg) {
    var el = sheetContent.querySelector('.form-error');
    if (el) el.textContent = msg || '';
  }

  function confirmSheet(title, body, confirmLabel, onConfirm, danger) {
    openSheet(
      '<h3>' + esc(title) + '</h3><p class="sheet-sub">' + esc(body) + '</p>' +
      '<div class="btn-row"><button type="button" class="btn ' + (danger ? 'danger' : '') + '" data-action="confirm-yes">' + esc(confirmLabel) + '</button>' +
      '<button type="button" class="btn ghost" data-action="sheet-close">لا، رجعي</button></div>',
      'confirm', { onConfirm: onConfirm }
    );
  }

  /* ---------- toast ---------- */
  var toastEl = document.getElementById('toast');
  var toastText = document.getElementById('toastText');
  var toastAction = document.getElementById('toastAction');
  function toast(msg, undoFn) {
    toastText.textContent = msg;
    toastUndo = undoFn || null;
    toastAction.hidden = !undoFn;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.hidden = true; toastUndo = null; }, 4500);
  }
  toastAction.addEventListener('click', function () {
    if (toastUndo) toastUndo();
    toastEl.hidden = true; toastUndo = null;
  });

  function showCheckAnimation(done) {
    var ov = document.getElementById('checkOverlay');
    ov.hidden = false;
    var svg = ov.querySelector('.check-svg');
    var clone = svg.cloneNode(true);
    svg.parentNode.replaceChild(clone, svg);
    setTimeout(function () { ov.hidden = true; if (done) done(); }, 950);
  }

  /* ---------- render: home ---------- */
  function checkBtnHtml(item) {
    var done = item.status === 'bought';
    return '<button type="button" class="check-btn' + (done ? ' done' : '') + '" data-action="' + (done ? 'uncheck' : 'check') + '" data-id="' + item.id + '" aria-label="علامة الشراء">' +
      '<svg viewBox="0 0 24 24"><path d="M4 12.5 9.5 18 20 6.5"/></svg></button>';
  }
  var CAT_META = {
    'العناية والجمال': { icon: '<path d="M7 3.5 11 2.6v5H7z"/><rect x="6.2" y="7.6" width="5.6" height="2.6" rx=".8"/><rect x="5.6" y="10.2" width="6.8" height="10.3" rx="1.2"/><circle cx="17.4" cy="14.8" r="4.6"/><circle cx="17.4" cy="14.8" r="2.2" fill="#fff" opacity=".55" stroke="none"/>' },
    'الملابس': { icon: '<path d="M9.2 3.2c.5 1.5 1.5 2.3 2.8 2.3s2.3-.8 2.8-2.3l1.3 5.3c1.8 2.4 2.9 5.5 3.2 9H4.7c.3-3.5 1.4-6.6 3.2-9z"/><path d="M7.6 12.2h8.8v1.7H7.6z" fill="#fff" opacity=".5" stroke="none"/>' },
    'الأكل والخروجات': { icon: '<path d="M5.4 2.8h1.7v4.6c0 .5.4.9.9.9s.9-.4.9-.9V2.8h1.7v4.6c0 1.6-1.1 2.9-2.6 3.2v10.6H6.3V10.6C4.8 10.3 3.7 9 3.7 7.4V2.8h1.7z"/><path d="M13 11h6.5v3.4a3.6 3.6 0 0 1-3.6 3.6h-.9A3.6 3.6 0 0 1 13 14.4z"/><path d="M19.5 12h.8a2 2 0 0 1 0 4h-.9z"/><path d="M12.4 19.6h8.4v1.6h-8.4z"/><path d="M15.4 8.2c0-1.1.9-1.4.9-2.6M18.2 8.2c0-1.1.9-1.4.9-2.6" fill="none" stroke-width="1.6"/>' },
    'المواصلات': { icon: '<rect x="3.8" y="3.4" width="16.4" height="13" rx="2.8"/><rect x="6" y="5.8" width="12" height="4.4" rx="1" fill="#fff" opacity=".6" stroke="none"/><circle cx="8" cy="19.6" r="1.9"/><circle cx="16" cy="19.6" r="1.9"/><circle cx="7.2" cy="13.6" r="1" fill="#fff" stroke="none"/><circle cx="16.8" cy="13.6" r="1" fill="#fff" stroke="none"/>' },
    'ادخار': { icon: '<path d="M12.6 6.2A6.8 6.8 0 0 1 19.4 13c0 3.4-3 6-6.8 6-3 0-5.6-1.7-6.5-4.2L3 13.6l1.2-2.4A6.8 6.8 0 0 1 12.6 6.2z"/><circle cx="16.2" cy="12.4" r=".8" fill="#fff" stroke="none"/><path d="M8.6 19.4v1.8h2v-1.5M14 19.4v1.8h2v-1.5"/><circle cx="11.6" cy="4.6" r="2.4"/><path d="M11.6 3.4v2.4" stroke="#fff" stroke-width="1.4"/>' },
    'أخرى': { icon: '<path d="M12 20.4S4.6 15.7 4.6 10.4A4.2 4.2 0 0 1 12 7.4a4.2 4.2 0 0 1 7.4 3c0 5.3-7.4 10-7.4 10z"/>' }
  };
  function catMeta(c) {
    return CAT_META[c.name] || { icon: '<path d="M4 4h7l9 9-7 7-9-9z"/><circle cx="8" cy="8" r="1.6"/>' };
  }
  function catIconHtml(c) {
    var m = catMeta(c);
    return '<span class="cat-ico" style="color:' + c.color + ';background:color-mix(in srgb, ' + c.color + ' 15%, #fff);border-color:color-mix(in srgb, ' + c.color + ' 38%, #fff)"><svg viewBox="0 0 24 24">' + m.icon + '</svg><svg class="cat-spark" viewBox="0 0 24 24"><path d="M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8z"/></svg><svg class="cat-spark s2" viewBox="0 0 24 24"><path d="M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8z"/></svg></span>';
  }
  function catCardHtml(c, withActions) {
    var tintBtn = 'style="color:' + c.color + ';background:color-mix(in srgb, ' + c.color + ' 13%, #fff)"';
    return '<div class="cat-card" style="background:linear-gradient(160deg, color-mix(in srgb, ' + c.color + ' 11%, #fff), color-mix(in srgb, ' + c.color + ' 5%, #fff));border-color:color-mix(in srgb, ' + c.color + ' 26%, #fff)">' +
      '<div class="cat-top">' + catIconHtml(c) +
      '<div class="cat-main"><div class="cat-name">' + esc(c.name) + '</div><div class="cat-amtline">' + money(c.alloc) + ' درهم · ' + c.allocPct + '%</div></div>' +
      (withActions
        ? '<button type="button" class="icon-btn" ' + tintBtn + ' data-action="edit-cat" data-id="' + c.id + '" aria-label="تعديل"><svg viewBox="0 0 24 24"><path d="M3 17.3V21h3.7L17.9 9.8l-3.7-3.7L3 17.3zM20.7 7l-3.7-3.7a1 1 0 0 0-1.4 0l-1.9 1.9 3.7 3.7 1.9-1.9a1 1 0 0 0 0-1.4z"/></svg></button>' +
          '<button type="button" class="icon-btn danger" data-action="del-cat" data-id="' + c.id + '" aria-label="حذف"><svg viewBox="0 0 24 24"><path d="M9 3h6l1 2h4v2H4V5h4l1-2zm-3 6h12l-1 12H7L6 9z"/></svg></button>'
        : '') +
      '</div>' +
      '<div class="cat-bar" style="background:color-mix(in srgb, ' + c.color + ' 18%, #fff)"><div style="width:' + c.spentPct + '%;background:' + c.color + '"></div></div>' +
      '<div class="cat-sub"><span>تصرف ' + moneyDh(c.spent) + '</span><span class="rem-pill' + (c.remaining < 0 ? ' neg' : '') + '" style="background:color-mix(in srgb, ' + c.color + ' 14%, #fff)">متبقي ' + moneyDh(c.remaining) + '</span></div></div>';
  }
  function itemRowHtml(item, withActions) {
    var bought = item.status === 'bought';
    var meta = '<span style="color:' + catColor(item.catId) + '">●</span> ' + esc(catName(item.catId)) +
      ' · <span class="prio ' + item.priority + '">' + PRIO_LABEL[item.priority] + '</span>' +
      (item.note ? ' · ' + esc(item.note) : '') +
      (bought && item.boughtDate ? ' · تشريت في ' + fmtDate(item.boughtDate) : '');
    var price = bought
      ? '<div class="item-price">' + moneyDh(item.actual) + '<small>التقدير ' + moneyDh(item.est) + '</small></div>'
      : '<div class="item-price">' + moneyDh(item.est) + '<small>تقدير</small></div>';
    var actions = '';
    if (withActions) {
      actions = (bought
        ? '<button type="button" class="icon-btn" data-action="edit-actual" data-id="' + item.id + '" aria-label="تعديل الثمن"><svg viewBox="0 0 24 24"><path d="M3 17.3V21h3.7L17.9 9.8l-3.7-3.7L3 17.3zM20.7 7l-3.7-3.7a1 1 0 0 0-1.4 0l-1.9 1.9 3.7 3.7 1.9-1.9a1 1 0 0 0 0-1.4z"/></svg></button>'
        : '<button type="button" class="icon-btn" data-action="edit-item" data-id="' + item.id + '" aria-label="تعديل"><svg viewBox="0 0 24 24"><path d="M3 17.3V21h3.7L17.9 9.8l-3.7-3.7L3 17.3zM20.7 7l-3.7-3.7a1 1 0 0 0-1.4 0l-1.9 1.9 3.7 3.7 1.9-1.9a1 1 0 0 0 0-1.4z"/></svg></button>') +
        '<button type="button" class="icon-btn danger" data-action="del-item" data-id="' + item.id + '" aria-label="حذف"><svg viewBox="0 0 24 24"><path d="M9 3h6l1 2h4v2H4V5h4l1-2zm-3 6h12l-1 12H7L6 9z"/></svg></button>';
    }
    return '<div class="row-item">' + checkBtnHtml(item) +
      '<div class="item-main"><div class="item-name' + (bought ? ' bought' : '') + '">' + esc(item.name) + '</div><div class="item-meta">' + meta + '</div></div>' +
      price + actions + '</div>';
  }

  function renderHome() {
    var t = C.totals(state);
    var el = document.getElementById('homeContent');
    document.getElementById('monthLabel').textContent = monthName(state.monthKey) + (state.payday ? ' · يوم الراتب ' + state.payday : '');
    var trEl = document.getElementById('topRemaining');
    if (trEl) trEl.innerHTML = t.salary > 0 ? 'المتبقي <b>' + moneyDh(t.remaining) + '</b>' : '';

    if (t.salary === 0) {
      el.innerHTML =
        '<div class="card empty"><div class="big">أهلاً بيك في راتبي</div>' +
        '<p>هنا غادي تنظمي راتبك بهدوء: تقسميه على احتياجاتك، وتكتبي شنو بغيتي تشري، وتعلّمي بصح عند الشراء.</p>' +
        '<button type="button" class="btn" data-action="goto-split">أدخلي راتبك</button></div>' +
        (state.items.length
          ? '<div class="card"><h3>قائمة الشراء ديالك</h3>' + C.sortUnbought(state.items).slice(0, 3).map(function (i) { return itemRowHtml(i, false); }).join('') + '</div>'
          : '');
      return;
    }

    var next3 = C.sortUnbought(state.items).slice(0, 3);
    var cats = C.catStats(state).filter(function (c) { return c.alloc > 0 || c.spent > 0; });

    el.innerHTML =
      '<div class="card hero"><div class="hero-label">المتبقي من الراتب</div>' +
      '<div class="hero-amount">' + money(t.remaining) + ' <small>درهم</small></div>' +
      '<div class="hero-line"><span>الراتب ' + moneyDh(t.salary) + '</span><span>تصرف ' + moneyDh(t.spent) + '</span><span>' + t.spentPct + '%</span></div>' +
      '<div class="progress"><div style="width:' + t.spentPct + '%"></div></div></div>' +

      '<div class="stats3">' +
      '<div class="stat"><div class="v">' + money(t.allocSum) + ' <small>درهم</small></div><div class="k">المخصص للاحتياجات</div></div>' +
      '<div class="stat"><div class="v' + (t.unallocated < 0 ? ' neg' : '') + '">' + money(t.unallocated) + ' <small>درهم</small></div><div class="k">غير مخصص</div></div>' +
      '<div class="stat"><div class="v' + (t.projected < 0 ? ' neg' : '') + '">' + money(t.projected) + ' <small>درهم</small></div><div class="k">إلا شريتي كل القائمة غادي يبقى</div></div>' +
      '</div>' +

      (t.overAllocated ? '<div class="warn">المخصص فات الراتب بـ ' + moneyDh(-t.unallocated) + ' — نقصي شوية من شي احتياج.</div>' : '') +

      '<div class="card"><h3>التالي في الشراء</h3>' +
      (next3.length
        ? next3.map(function (i) { return itemRowHtml(i, false); }).join('') +
          '<button type="button" class="btn secondary" data-action="goto-list" style="margin-top:10px">شوفي القائمة كاملة</button>'
        : '<p class="sub" style="margin:0">القائمة خاوية. زيدي أول حاجة بغيتي تشريها.</p><button type="button" class="btn secondary" data-action="goto-list" style="margin-top:10px">زيدي حاجة للشراء</button>') +
      '</div>' +

      (cats.length
        ? '<div class="section-title">احتياجاتك</div>' + cats.map(function (c) { return catCardHtml(c, false); }).join('')
        : '<div class="card"><h3>احتياجاتك</h3><p class="sub" style="margin:0">مازال ما قسمتيش الراتب. دخلي لقسم تقسيم الراتب وخصصي مبلغ لكل احتياج.</p></div>');
  }

  /* ---------- render: split ---------- */
  function renderSplit() {
    var t = C.totals(state);
    var cs = C.catStats(state);
    var el = document.getElementById('splitContent');
    var base = t.salary > 0 ? t.salary : (t.allocSum || 1);
    var stack = cs.filter(function (c) { return c.alloc > 0; }).map(function (c) {
      return '<div style="width:' + Math.min(100, (c.alloc / base) * 100) + '%;background:' + c.color + '"></div>';
    }).join('');

    el.innerHTML =
      '<div class="split-wrap"><svg class="split-leaf" viewBox="0 0 80 60" aria-hidden="true"><path d="M8 54C14 34 28 18 52 8" fill="none" stroke="#B9CFA8" stroke-width="2"/><path d="M20 40c-6-1-10-5-11-11 6 1 10 5 11 11zM32 28c-6-1-10-5-11-11 6 1 10 5 11 11zM44 18c-6-1-10-5-11-11 6 1 10 5 11 11z" fill="#CBE0B8"/><path d="M14 48c4-4 9-5 14-3-3 5-8 6-14 3zM26 36c4-4 9-5 14-3-3 5-8 6-14 3z" fill="#DDEBCB"/></svg>' +
      '<h2>تقسيم الراتب على الاحتياجات</h2>' +
      '<p>المخصص هو خطة، ماشي صرف. الصرف كيتحسب غير ملي كتعلّمي بصح على شي شراء.</p>' +
      '<div class="sum-pills"><span class="sum-pill">المخصص: ' + moneyDh(t.allocSum) + '</span>' +
      '<span class="sum-pill gold"><svg viewBox="0 0 24 24"><circle cx="9" cy="15" r="5.5"/><circle cx="15.5" cy="9" r="5.5"/></svg>غير مخصص: ' + moneyDh(t.unallocated) + '</span></div>' +

      '<div class="salary-inset"><div class="salary-inset-t">راتب هاد الشهر</div>' +
      '<div class="two-col">' +
      '<label class="field"><span>الراتب (درهم)</span><input type="tel" inputmode="decimal" id="salaryInput" placeholder="مثال: 3000" value="' + (state.salary || '') + '"></label>' +
      '<label class="field"><span>يوم الراتب (اختياري)</span><input type="tel" inputmode="numeric" id="paydayInput" placeholder="1 – 31" value="' + (state.payday || '') + '"></label>' +
      '</div><div class="form-error" id="salaryError"></div>' +
      '<button type="button" class="btn save-salary" data-action="save-salary">حفظ الراتب</button></div>' +

      cs.map(function (c) { return catCardHtml(c, true); }).join('') +
      '<button type="button" class="btn secondary" data-action="add-cat" style="margin-top:2px">زيدي احتياج</button></div>' +

      (t.overAllocated ? '<div class="warn">المخصص فات الراتب بـ ' + moneyDh(-t.unallocated) + '. نقصي من شي احتياج باش يتوازن التقسيم.</div>' : '');
  }

  /* ---------- render: list ---------- */
  function renderList() {
    var t = C.totals(state);
    var el = document.getElementById('listContent');
    var unbought = C.sortUnbought(state.items);
    var bought = state.items.filter(function (i) { return i.status === 'bought'; })
      .slice().sort(function (a, b) { return String(b.boughtDate || '').localeCompare(String(a.boughtDate || '')); });
    if (filterCat !== 'all') {
      unbought = unbought.filter(function (i) { return i.catId === filterCat; });
      bought = bought.filter(function (i) { return i.catId === filterCat; });
    }
    var chips = '<button type="button" class="chip' + (filterCat === 'all' ? ' on' : '') + '" data-action="filter" data-id="all">الكل</button>' +
      state.categories.map(function (c) {
        return '<button type="button" class="chip' + (filterCat === c.id ? ' on' : '') + '" data-action="filter" data-id="' + c.id + '">' + esc(c.name) + '</button>';
      }).join('');

    el.innerHTML =
      '<div class="stats3" style="grid-template-columns:1fr 1fr">' +
      '<div class="stat"><div class="v">' + t.unboughtCount + ' <small>حاجة</small></div><div class="k">باقي نشري · تقدير ' + moneyDh(t.estUnbought) + '</div></div>' +
      '<div class="stat"><div class="v">' + money(t.spent) + ' <small>درهم</small></div><div class="k">تم شراؤه · ' + t.boughtCount + ' حاجة</div></div></div>' +
      '<button type="button" class="btn" data-action="add-item" style="margin-bottom:12px">زيدي حاجة للشراء</button>' +
      '<div class="chips">' + chips + '</div>' +
      '<div class="section-title">باقي نشري <small>' + unbought.length + '</small></div>' +
      '<div class="card">' + (unbought.length
        ? unbought.map(function (i) { return itemRowHtml(i, true); }).join('')
        : '<p class="sub" style="margin:0">ما كاين والو هنا. زيدي حاجة من الزر اللي فوق.</p>') + '</div>' +
      '<div class="section-title">تم شراؤه <small>' + bought.length + '</small></div>' +
      '<div class="card">' + (bought.length
        ? bought.map(function (i) { return itemRowHtml(i, true); }).join('')
        : '<p class="sub" style="margin:0">مازال ما شريتي والو هاد الشهر.</p>') + '</div>';
  }

  /* ---------- render: settings ---------- */
  function renderSettings() {
    var el = document.getElementById('settingsContent');
    var themes = [
      { id: 'rose', name: 'وردي ناعم', grad: 'linear-gradient(135deg,#E85D75,#F48CA0)' },
      { id: 'violet', name: 'بنفسجي هادئ', grad: 'linear-gradient(135deg,#8E6FB8,#B79FD9)' },
      { id: 'peach', name: 'خوخي ذهبي', grad: 'linear-gradient(135deg,#E8845F,#F2A65A)' }
    ];
    el.innerHTML =
      '<div class="card"><h3>لون التطبيق</h3><div class="theme-pick">' +
      themes.map(function (th) {
        return '<button type="button" class="' + (state.theme === th.id ? 'on' : '') + '" data-action="theme" data-id="' + th.id + '"><span class="theme-swatch" style="background:' + th.grad + '"></span>' + th.name + '</button>';
      }).join('') + '</div></div>' +

      '<div class="card"><h3>شهر جديد</h3><p class="sub">كيتحفظ ملخص هاد الشهر في الأرشيف، وكيتصفر الصرف. الحاجات اللي مازال ما تشريتش كتبقى في القائمة.</p>' +
      '<button type="button" class="btn secondary" data-action="new-month">بداي شهر جديد</button></div>' +

      '<div class="card"><h3>النسخة الاحتياطية</h3>' +
      '<p class="sub">' + (state.lastBackup ? 'آخر نسخة: ' + fmtDate(state.lastBackup) : 'مازال ما درتي حتى نسخة احتياطية.') + '</p>' +
      '<div class="btn-row"><button type="button" class="btn secondary" data-action="export">تصدير النسخة</button>' +
      '<button type="button" class="btn ghost" data-action="import">استيراد نسخة</button></div></div>' +

      (state.archive.length
        ? '<div class="card"><h3>الشهور اللي فاتت</h3>' + state.archive.map(function (a) {
            return '<div class="archive-row"><div><b>' + monthName(a.month) + '</b><div style="color:var(--muted);font-size:12.5px">شريتي ' + a.boughtCount + ' حاجة</div></div>' +
              '<div style="text-align:left"><div>الراتب ' + moneyDh(a.salary) + '</div><div style="color:var(--muted);font-size:12.5px">تصرف ' + moneyDh(a.spent) + ' · بقى ' + moneyDh(a.saved) + '</div></div></div>';
          }).join('') + '</div>'
        : '') +

      '<div class="card"><h3>تصفير التطبيق</h3><p class="sub">كيمسح كلشي وكيرجع التطبيق خاوي بحال النهار الأول.</p>' +
      '<button type="button" class="btn danger" data-action="reset">صفري كلشي</button></div>' +

      '<p class="privacy-line">بياناتك كتبقى غير في تيليفونك — ما كاين لا حساب لا إنترنت.</p>';
  }

  function render() {
    applyTheme();
    renderHome(); renderSplit(); renderList(); renderSettings();
  }

  /* ---------- item sheets ---------- */
  function catOptions(selected) {
    return state.categories.map(function (c) {
      return '<option value="' + c.id + '"' + (c.id === selected ? ' selected' : '') + '>' + esc(c.name) + '</option>';
    }).join('');
  }
  function itemSheet(item) {
    var isEdit = !!item;
    var prio = item ? item.priority : 'important';
    openSheet(
      '<h3>' + (isEdit ? 'تعديل الحاجة' : 'حاجة جديدة للشراء') + '</h3><p class="sheet-sub">كتبي شنو بغيتي تشري والثمن التقديري.</p>' +
      '<label class="field"><span>شنو بغيتي تشري؟</span><input type="text" id="itemName" placeholder="مثال: حذاء رياضي" value="' + esc(item ? item.name : '') + '"></label>' +
      '<div class="two-col">' +
      '<label class="field"><span>الثمن التقديري (درهم)</span><input type="tel" inputmode="decimal" id="itemEst" placeholder="0" value="' + (item ? item.est : '') + '"></label>' +
      '<label class="field"><span>الاحتياج</span><select id="itemCat">' + catOptions(item ? item.catId : '') + '</select></label></div>' +
      '<label class="field"><span>الأولوية</span><div class="segmented" id="itemPrio">' +
      C.PRIORITIES.map(function (p) { return '<button type="button" data-prio="' + p + '" class="' + (p === prio ? 'on' : '') + '">' + PRIO_LABEL[p] + '</button>'; }).join('') +
      '</div></label>' +
      '<label class="field"><span>ملاحظة (اختيارية)</span><input type="text" id="itemNote" placeholder="مثال: اللون الأسود" value="' + esc(item ? item.note : '') + '"></label>' +
      '<div class="form-error"></div>' +
      '<button type="button" class="btn" data-action="save-item">' + (isEdit ? 'حفظ التعديل' : 'زيديها للقائمة') + '</button>',
      'item', { id: item ? item.id : null, prio: prio }
    );
    sheetContent.querySelectorAll('#itemPrio button').forEach(function (b) {
      b.addEventListener('click', function () {
        sheetState.data.prio = b.getAttribute('data-prio');
        sheetContent.querySelectorAll('#itemPrio button').forEach(function (x) { x.classList.toggle('on', x === b); });
      });
    });
  }

  function buySheet(item) {
    openSheet(
      '<h3>شحال خلصتي بالصح؟</h3><p class="sheet-sub">' + esc(item.name) + ' · التقدير كان ' + moneyDh(item.est) + '</p>' +
      '<label class="field"><span>الثمن اللي خلصتي (درهم)</span><input type="tel" inputmode="decimal" id="actualInput" value="' + item.est + '"></label>' +
      '<div class="form-error"></div>' +
      '<button type="button" class="btn" data-action="confirm-buy">تم الشراء ✓</button>',
      'buy', { id: item.id }
    );
  }

  function editActualSheet(item) {
    openSheet(
      '<h3>تعديل ثمن الشراء</h3><p class="sheet-sub">' + esc(item.name) + '</p>' +
      '<label class="field"><span>الثمن اللي خلصتي (درهم)</span><input type="tel" inputmode="decimal" id="actualInput" value="' + item.actual + '"></label>' +
      '<div class="form-error"></div>' +
      '<button type="button" class="btn" data-action="save-actual">حفظ الثمن</button>',
      'edit-actual', { id: item.id }
    );
  }

  function catSheet(cat) {
    var isEdit = !!cat;
    var color = cat ? cat.color : CAT_COLORS[state.categories.length % CAT_COLORS.length];
    openSheet(
      '<h3>' + (isEdit ? 'تعديل الاحتياج' : 'احتياج جديد') + '</h3><p class="sheet-sub">سمّي الاحتياج وخصصي ليه مبلغ من الراتب.</p>' +
      '<label class="field"><span>اسم الاحتياج</span><input type="text" id="catName" placeholder="مثال: العناية والجمال" value="' + esc(cat ? cat.name : '') + '"></label>' +
      '<label class="field"><span>المبلغ المخصص (درهم)</span><input type="tel" inputmode="decimal" id="catAlloc" placeholder="0" value="' + (cat ? cat.alloc : '') + '"></label>' +
      '<label class="field"><span>اللون</span><div class="color-pick" id="catColors">' +
      CAT_COLORS.map(function (c) { return '<button type="button" data-color="' + c + '" class="' + (c === color ? 'on' : '') + '" style="background:' + c + '" aria-label="لون"></button>'; }).join('') +
      '</div></label><div class="form-error"></div>' +
      '<button type="button" class="btn" data-action="save-cat">' + (isEdit ? 'حفظ التعديل' : 'زيدي الاحتياج') + '</button>',
      'cat', { id: cat ? cat.id : null, color: color }
    );
    sheetContent.querySelectorAll('#catColors button').forEach(function (b) {
      b.addEventListener('click', function () {
        sheetState.data.color = b.getAttribute('data-color');
        sheetContent.querySelectorAll('#catColors button').forEach(function (x) { x.classList.toggle('on', x === b); });
      });
    });
  }

  /* ---------- export / import ---------- */
  function markBackup() {
    state.lastBackup = new Date().toISOString();
    save(); renderSettings();
  }
  function exportSheet() {
    var text = C.exportData(state);
    openSheet(
      '<h3>النسخة الاحتياطية</h3><p class="sheet-sub">حفظي هاد النسخة في بلاصة آمنة. إلا بدلتي التيليفون، استورديها من إعداداتي.</p>' +
      '<div class="btn-row" style="margin-bottom:10px">' +
      (Native ? '<button type="button" class="btn secondary" data-action="export-save">حفظ في التنزيلات</button>' : '') +
      '<button type="button" class="btn secondary" data-action="export-share">' + (Native ? 'مشاركة' : 'نسخ النص') + '</button></div>' +
      '<label class="field"><span>نص النسخة</span><textarea id="exportText" readonly>' + esc(text) + '</textarea></label>',
      'export', { text: text }
    );
  }
  function importSheet() {
    openSheet(
      '<h3>استيراد نسخة</h3><p class="sheet-sub">الاستيراد غادي يبدّل البيانات الحالية باللي في النسخة. غادي نأكدو معاك قبل ما يتبدّل والو.</p>' +
      (Native ? '<button type="button" class="btn secondary" data-action="import-pick" style="margin-bottom:12px">اختاري ملف النسخة</button>' : '') +
      '<label class="field"><span>ولا لصقي نص النسخة هنا</span><textarea id="importText" placeholder="لصقي النص هنا"></textarea></label>' +
      '<div class="form-error"></div>' +
      '<button type="button" class="btn" data-action="import-paste">استيراد</button>',
      'import', {}
    );
  }
  function handleImportText(text) {
    var r = C.importData(text);
    if (!r.ok) {
      if (sheetState && sheetState.kind === 'import') sheetError(r.error);
      else toast(r.error);
      return;
    }
    pendingImport = r.state;
    var t = C.totals(r.state);
    confirmSheet('تأكيد الاستيراد',
      'هاد النسخة فيها راتب ' + C.formatMoney(t.salary) + ' درهم و ' + r.state.items.length + ' حاجة في القائمة. غادي تبدّل بياناتك الحالية. متأكدة؟',
      'أييه، استوردي', function () {
        state = pendingImport; pendingImport = null;
        save(); render(); closeSheet(true);
        toast('تم الاستيراد بنجاح');
      }, false);
  }
  window.__ratibiImport = function (text) { handleImportText(text); };

  /* ---------- actions ---------- */
  function findItem(id) { return state.items.filter(function (i) { return i.id === id; })[0]; }
  function findCat(id) { return state.categories.filter(function (c) { return c.id === id; })[0]; }

  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-action]');
    if (!btn) return;
    var action = btn.getAttribute('data-action');
    var id = btn.getAttribute('data-id');

    /*PREVIEW-ONLY-START*/
    if (action === 'demo-load' && CFG.PREVIEW) loadDemo();
    else if (action === 'demo-clear' && CFG.PREVIEW) {
      state = C.createBlankState(); save(); render(); setTab('home');
      toast('تمسحات التجربة');
    }
    else /*PREVIEW-ONLY-END*/ if (action === 'tab') setTab(btn.getAttribute('data-tab'));
    else if (action === 'goto-split') setTab('split');
    else if (action === 'goto-list') setTab('list');
    else if (action === 'sheet-close') closeSheet(true);
    else if (action === 'confirm-yes') { var cb = sheetState && sheetState.data.onConfirm; if (cb) cb(); }

    else if (action === 'save-salary') {
      var salary = parseAmount(document.getElementById('salaryInput').value);
      var paydayRaw = document.getElementById('paydayInput').value.trim();
      var r = C.setSalary(state, salary, paydayRaw === '' ? null : parseAmount(paydayRaw));
      if (!r.ok) { document.getElementById('salaryError').textContent = r.error; return; }
      state = r.state; save(); render();
      toast('تحفظ الراتب');
    }

    else if (action === 'add-cat') catSheet(null);
    else if (action === 'edit-cat') catSheet(findCat(id));
    else if (action === 'save-cat') {
      var rc = C.upsertCategory(state, {
        id: sheetState.data.id,
        name: document.getElementById('catName').value,
        alloc: parseAmount(document.getElementById('catAlloc').value || '0'),
        color: sheetState.data.color
      });
      if (!rc.ok) { sheetError(rc.error); return; }
      state = rc.state; save(); render(); closeSheet(true);
      toast('تحفظ الاحتياج');
    }
    else if (action === 'del-cat') {
      var cat = findCat(id);
      confirmSheet('حذف الاحتياج', 'غادي يتحذف «' + (cat ? cat.name : '') + '» والحاجات ديالو غادي تمشي لأول احتياج. متأكدة؟', 'أييه، احذفي', function () {
        state = C.deleteCategory(state, id).state; save(); render(); closeSheet(true); toast('تحذف الاحتياج');
      }, true);
    }

    else if (action === 'add-item') itemSheet(null);
    else if (action === 'edit-item') itemSheet(findItem(id));
    else if (action === 'save-item') {
      var input = {
        name: document.getElementById('itemName').value,
        est: parseAmount(document.getElementById('itemEst').value),
        catId: document.getElementById('itemCat').value,
        priority: sheetState.data.prio,
        note: document.getElementById('itemNote').value
      };
      if (sheetState.data.id) {
        var probe = C.addItem(state, input); // reuse validation
        if (!probe.ok) { sheetError(probe.error); return; }
        var it = findItem(sheetState.data.id);
        it.name = input.name.trim(); it.est = input.est; it.catId = input.catId; it.priority = input.priority; it.note = input.note.trim();
        save(); render(); closeSheet(true); toast('تحفظ التعديل');
      } else {
        var ri = C.addItem(state, input);
        if (!ri.ok) { sheetError(ri.error); return; }
        state = ri.state; save(); render(); closeSheet(true); toast('تزادت للقائمة');
      }
    }
    else if (action === 'check') { var itc = findItem(id); if (itc) buySheet(itc); }
    else if (action === 'confirm-buy') {
      var bid = sheetState.data.id;
      var actual = parseAmount(document.getElementById('actualInput').value);
      var rb = C.buyItem(state, bid, actual);
      if (!rb.ok) { sheetError(rb.error); return; }
      state = rb.state; save();
      closeSheet(true);
      showCheckAnimation(function () {
        render();
        toast('تم الشراء ✓', function () {
          state = C.unbuyItem(state, bid).state; save(); render();
        });
      });
    }
    else if (action === 'uncheck') {
      state = C.unbuyItem(state, id).state; save(); render();
      toast('رجعات الحاجة للقائمة');
    }
    else if (action === 'edit-actual') { var ita = findItem(id); if (ita) editActualSheet(ita); }
    else if (action === 'save-actual') {
      var ra = C.editActual(state, sheetState.data.id, parseAmount(document.getElementById('actualInput').value));
      if (!ra.ok) { sheetError(ra.error); return; }
      state = ra.state; save(); render(); closeSheet(true); toast('تحفظ الثمن');
    }
    else if (action === 'del-item') {
      var itd = findItem(id);
      var wasBought = itd && itd.status === 'bought';
      confirmSheet('حذف الحاجة', 'غادي تتحذف «' + (itd ? itd.name : '') + '»' + (wasBought ? ' وغادي يرجع ثمنها ' + C.formatMoney(itd.actual) + ' درهم للمتبقي.' : '.') + ' متأكدة؟', 'أييه، احذفي', function () {
        state = C.deleteItem(state, id).state; save(); render(); closeSheet(true); toast('تحذفات الحاجة');
      }, true);
    }
    else if (action === 'filter') { filterCat = id; renderList(); }

    else if (action === 'theme') { state.theme = id; save(); render(); }
    else if (action === 'new-month') {
      openSheet(
        '<h3>شهر جديد</h3><p class="sheet-sub">غادي يتحفظ ملخص ' + monthName(state.monthKey) + ' في الأرشيف، وغادي يتصفر الراتب والصرف باش تدخلي راتب الشهر الجديد.</p>' +
        '<label class="checkline"><input type="checkbox" id="carryCheck" checked> خلي الحاجات اللي مازال ما تشريتش في القائمة</label>' +
        '<button type="button" class="btn" data-action="confirm-new-month">بداي الشهر الجديد</button>',
        'new-month', {}
      );
    }
    else if (action === 'confirm-new-month') {
      var carry = document.getElementById('carryCheck').checked;
      state = C.archiveMonth(state, { carry: carry }).state;
      save(); render(); closeSheet(true); setTab('split');
      toast('بدا شهر جديد — أدخلي راتبك');
    }
    else if (action === 'export') exportSheet();
    else if (action === 'export-save') {
      var d = new Date();
      var fname = 'ratibi-backup-' + d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate() + '.json';
      if (Native) { Native.saveBackup(fname, sheetState.data.text); markBackup(); }
    }
    else if (action === 'export-share') {
      if (Native) { Native.shareBackup(sheetState.data.text); markBackup(); }
      else {
        var ta = document.getElementById('exportText');
        ta.focus(); ta.select();
        var copied = false;
        try { copied = document.execCommand('copy'); } catch (err) {}
        if (navigator.clipboard) navigator.clipboard.writeText(sheetState.data.text).then(function () {}, function () {});
        markBackup();
        toast(copied ? 'تنسخ النص — لصقيه في بلاصة آمنة' : 'حددي النص وانسخيه يدوياً');
      }
    }
    else if (action === 'import') importSheet();
    else if (action === 'import-pick') { if (Native) Native.pickImport(); }
    else if (action === 'import-paste') { handleImportText(document.getElementById('importText').value); }
    else if (action === 'reset') {
      confirmSheet('تصفير التطبيق', 'غادي يتمسح كلشي: الراتب، الاحتياجات، القائمة والأرشيف. ما كاين حتى رجوع. متأكدة؟', 'أييه، صفري كلشي', function () {
        confirmSheet('تأكيد أخير', 'متأكدة بالصح؟ إلا عندك نسخة احتياطية تقدر ترجعي بيها من بعد.', 'أييه، متأكدة', function () {
          var theme = state.theme;
          state = C.createBlankState(); state.theme = theme;
          save(); render(); closeSheet(true); setTab('home');
          toast('تصفر التطبيق');
        }, true);
      }, true);
    }
  });

  /* expose for DOM tests */
  window.__ratibi = { getState: function () { return state; }, setTab: setTab, render: render };

  if (CFG.PREVIEW) document.getElementById('previewBanner').hidden = false;
  render();
  setTab('home', false);
  try { history.replaceState({ tab: 'home' }, ''); } catch (e) {}
})();
