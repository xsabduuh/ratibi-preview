/* راتبي — pure money logic. No DOM, no storage. Tested by tests/calc.test.mjs */
(function (global) {
  'use strict';

  var PRIORITIES = ['must', 'important', 'later'];
  var THEMES = ['rose', 'violet', 'peach'];
  var STARTER_CATEGORIES = [
    { name: 'العناية والجمال', color: '#E85D75' },
    { name: 'الملابس', color: '#9B7EBD' },
    { name: 'الأكل والخروجات', color: '#E9A13B' },
    { name: 'المواصلات', color: '#5FA8A0' },
    { name: 'ادخار', color: '#7FB069' },
    { name: 'أخرى', color: '#B08968' }
  ];

  function uid(prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  function monthKeyOf(date) {
    var d = date || new Date();
    var m = d.getMonth() + 1;
    return d.getFullYear() + '-' + (m < 10 ? '0' + m : '' + m);
  }

  function starterCategories() {
    return STARTER_CATEGORIES.map(function (c, i) {
      return { id: 'cat_' + (i + 1), name: c.name, alloc: 0, color: c.color };
    });
  }

  function createBlankState() {
    return {
      salary: 0,
      payday: null,
      monthKey: monthKeyOf(),
      categories: starterCategories(),
      items: [],
      archive: [],
      theme: 'rose',
      lastBackup: null
    };
  }

  function isPos(n) { return typeof n === 'number' && isFinite(n) && n > 0; }
  function isNonNeg(n) { return typeof n === 'number' && isFinite(n) && n >= 0; }

  function spentOf(state) {
    return state.items.reduce(function (s, it) {
      return s + (it.status === 'bought' && isPos(it.actual) ? it.actual : 0);
    }, 0);
  }

  function allocSumOf(state) {
    return state.categories.reduce(function (s, c) { return s + (isNonNeg(c.alloc) ? c.alloc : 0); }, 0);
  }

  function estUnboughtOf(state) {
    return state.items.reduce(function (s, it) {
      return s + (it.status !== 'bought' && isNonNeg(it.est) ? it.est : 0);
    }, 0);
  }

  function totals(state) {
    var salary = isNonNeg(state.salary) ? state.salary : 0;
    var spent = spentOf(state);
    var allocSum = allocSumOf(state);
    var estUnbought = estUnboughtOf(state);
    var bought = state.items.filter(function (i) { return i.status === 'bought'; });
    var unbought = state.items.filter(function (i) { return i.status !== 'bought'; });
    return {
      salary: salary,
      spent: spent,
      remaining: salary - spent,
      allocSum: allocSum,
      unallocated: salary - allocSum,
      overAllocated: allocSum > salary,
      estUnbought: estUnbought,
      projected: salary - spent - estUnbought,
      boughtCount: bought.length,
      unboughtCount: unbought.length,
      spentPct: salary > 0 ? Math.min(100, Math.round((spent / salary) * 100)) : 0
    };
  }

  function catStats(state) {
    var t = totals(state);
    return state.categories.map(function (c) {
      var spent = state.items.reduce(function (s, it) {
        return s + (it.catId === c.id && it.status === 'bought' && isPos(it.actual) ? it.actual : 0);
      }, 0);
      return {
        id: c.id, name: c.name, color: c.color, alloc: c.alloc,
        spent: spent,
        remaining: c.alloc - spent,
        allocPct: t.salary > 0 ? Math.round((c.alloc / t.salary) * 100) : 0,
        spentPct: c.alloc > 0 ? Math.min(100, Math.round((spent / c.alloc) * 100)) : 0
      };
    });
  }

  function sortUnbought(items) {
    var rank = { must: 0, important: 1, later: 2 };
    return items.filter(function (i) { return i.status !== 'bought'; }).slice().sort(function (a, b) {
      var r = (rank[a.priority] != null ? rank[a.priority] : 1) - (rank[b.priority] != null ? rank[b.priority] : 1);
      if (r !== 0) return r;
      return (a.created || 0) - (b.created || 0);
    });
  }

  function clone(state) { return JSON.parse(JSON.stringify(state)); }

  function validateItemInput(input) {
    if (!input || typeof input.name !== 'string' || !input.name.trim()) return 'خاصك تكتبي شنو بغيتي تشري';
    if (!isPos(Number(input.est))) return 'الثمن التقديري خاصو يكون أكبر من صفر';
    if (PRIORITIES.indexOf(input.priority) === -1) return 'اختاري الأولوية';
    return null;
  }

  function addItem(state, input) {
    var err = validateItemInput(input);
    if (err) return { ok: false, error: err };
    var next = clone(state);
    var item = {
      id: uid('item'),
      name: input.name.trim(),
      est: Number(input.est),
      catId: input.catId || (next.categories[0] && next.categories[0].id) || '',
      priority: input.priority,
      note: (input.note || '').trim(),
      status: 'todo',
      actual: null,
      boughtDate: null,
      created: Date.now()
    };
    next.items.push(item);
    return { ok: true, state: next, item: item };
  }

  function buyItem(state, id, actual, dateISO) {
    if (!isPos(Number(actual))) return { ok: false, error: 'الثمن اللي خلصتي خاصو يكون أكبر من صفر' };
    var next = clone(state);
    var it = next.items.filter(function (i) { return i.id === id; })[0];
    if (!it) return { ok: false, error: 'ما لقينا هاد الحاجة في القائمة' };
    it.status = 'bought';
    it.actual = Number(actual);
    it.boughtDate = dateISO || new Date().toISOString();
    return { ok: true, state: next };
  }

  function unbuyItem(state, id) {
    var next = clone(state);
    var it = next.items.filter(function (i) { return i.id === id; })[0];
    if (!it) return { ok: false, error: 'ما لقينا هاد الحاجة في القائمة' };
    it.status = 'todo';
    it.actual = null;
    it.boughtDate = null;
    return { ok: true, state: next };
  }

  function deleteItem(state, id) {
    var next = clone(state);
    var before = next.items.length;
    next.items = next.items.filter(function (i) { return i.id !== id; });
    if (next.items.length === before) return { ok: false, error: 'ما لقينا هاد الحاجة في القائمة' };
    return { ok: true, state: next };
  }

  function editActual(state, id, actual) {
    if (!isPos(Number(actual))) return { ok: false, error: 'الثمن خاصو يكون أكبر من صفر' };
    var next = clone(state);
    var it = next.items.filter(function (i) { return i.id === id; })[0];
    if (!it || it.status !== 'bought') return { ok: false, error: 'هاد الحاجة مازال ما تشريتش' };
    it.actual = Number(actual);
    return { ok: true, state: next };
  }

  function setSalary(state, salary, payday) {
    if (!isPos(Number(salary))) return { ok: false, error: 'الراتب خاصو يكون أكبر من صفر' };
    if (payday !== null && payday !== undefined && payday !== '') {
      var p = Number(payday);
      if (!Number.isInteger(p) || p < 1 || p > 31) return { ok: false, error: 'يوم الراتب خاصو يكون بين 1 و 31' };
    }
    var next = clone(state);
    next.salary = Number(salary);
    next.payday = (payday === null || payday === undefined || payday === '') ? null : Number(payday);
    return { ok: true, state: next };
  }

  function upsertCategory(state, cat) {
    if (!cat || typeof cat.name !== 'string' || !cat.name.trim()) return { ok: false, error: 'خاصك تكتبي اسم الاحتياج' };
    if (!isNonNeg(Number(cat.alloc))) return { ok: false, error: 'المبلغ المخصص ما يقدرش يكون سالب' };
    var next = clone(state);
    if (cat.id) {
      var found = next.categories.filter(function (c) { return c.id === cat.id; })[0];
      if (!found) return { ok: false, error: 'ما لقينا هاد الاحتياج' };
      found.name = cat.name.trim();
      found.alloc = Number(cat.alloc);
      if (cat.color) found.color = cat.color;
    } else {
      next.categories.push({ id: uid('cat'), name: cat.name.trim(), alloc: Number(cat.alloc), color: cat.color || '#E85D75' });
    }
    return { ok: true, state: next };
  }

  function deleteCategory(state, id) {
    var next = clone(state);
    next.categories = next.categories.filter(function (c) { return c.id !== id; });
    var fallback = next.categories[0] ? next.categories[0].id : '';
    next.items.forEach(function (it) { if (it.catId === id) it.catId = fallback; });
    return { ok: true, state: next };
  }

  function archiveMonth(state, opts) {
    var carry = !opts || opts.carry !== false;
    var t = totals(state);
    var next = clone(state);
    next.archive.unshift({
      month: state.monthKey,
      salary: t.salary,
      spent: t.spent,
      boughtCount: t.boughtCount,
      saved: t.salary - t.spent
    });
    next.items = carry ? next.items.filter(function (i) { return i.status !== 'bought'; }) : [];
    next.salary = 0;
    next.monthKey = monthKeyOf();
    return { ok: true, state: next };
  }

  function exportData(state) {
    return JSON.stringify({ app: 'ratibi', version: 1, exportedAt: new Date().toISOString(), data: state }, null, 2);
  }

  function validateState(s) {
    if (!s || typeof s !== 'object' || Array.isArray(s)) return 'الملف ماشي صالح';
    if (!isNonNeg(s.salary)) return 'الراتب في الملف ماشي صالح';
    if (!(s.payday === null || (Number.isInteger(s.payday) && s.payday >= 1 && s.payday <= 31))) return 'يوم الراتب في الملف ماشي صالح';
    if (typeof s.monthKey !== 'string') return 'الشهر في الملف ماشي صالح';
    if (!Array.isArray(s.categories)) return 'الاحتياجات في الملف ماشي صالحة';
    for (var i = 0; i < s.categories.length; i++) {
      var c = s.categories[i];
      if (!c || typeof c.id !== 'string' || typeof c.name !== 'string' || !isNonNeg(c.alloc)) return 'احتياج في الملف ماشي صالح';
    }
    if (!Array.isArray(s.items)) return 'قائمة الشراء في الملف ماشي صالحة';
    for (var j = 0; j < s.items.length; j++) {
      var it = s.items[j];
      if (!it || typeof it.id !== 'string' || typeof it.name !== 'string' || !isNonNeg(it.est)) return 'حاجة في القائمة ماشي صالحة';
      if (PRIORITIES.indexOf(it.priority) === -1) return 'أولوية في الملف ماشي صالحة';
      if (it.status === 'bought' && !isPos(it.actual)) return 'ثمن شراء في الملف ماشي صالح';
      if (it.status !== 'bought' && it.status !== 'todo') return 'حالة في الملف ماشي صالحة';
    }
    if (!Array.isArray(s.archive)) return 'الأرشيف في الملف ماشي صالح';
    if (THEMES.indexOf(s.theme) === -1) return 'الثيم في الملف ماشي صالح';
    return null;
  }

  function importData(text) {
    var parsed;
    try { parsed = JSON.parse(text); } catch (e) { return { ok: false, error: 'هاد النص ماشي ملف نسخة صالح' }; }
    if (!parsed || parsed.app !== 'ratibi' || parsed.version !== 1 || !parsed.data) {
      return { ok: false, error: 'هاد الملف ماشي نسخة من تطبيق راتبي' };
    }
    var err = validateState(parsed.data);
    if (err) return { ok: false, error: err };
    return { ok: true, state: parsed.data };
  }

  function formatMoney(n) {
    var v = Math.round((Number(n) || 0) * 100) / 100;
    var neg = v < 0;
    var abs = Math.abs(v);
    var parts = abs.toFixed(2).split('.');
    var intPart = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    var out = parts[1] === '00' ? intPart : intPart + ',' + parts[1].replace(/0$/, '');
    return (neg ? '−' : '') + out;
  }

  var api = {
    PRIORITIES: PRIORITIES, THEMES: THEMES,
    uid: uid, monthKeyOf: monthKeyOf, starterCategories: starterCategories,
    createBlankState: createBlankState, totals: totals, catStats: catStats,
    sortUnbought: sortUnbought, addItem: addItem, buyItem: buyItem, unbuyItem: unbuyItem,
    deleteItem: deleteItem, editActual: editActual, setSalary: setSalary,
    upsertCategory: upsertCategory, deleteCategory: deleteCategory,
    archiveMonth: archiveMonth, exportData: exportData, importData: importData,
    validateState: validateState, formatMoney: formatMoney
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.RatibiCalc = api;
})(typeof window !== 'undefined' ? window : globalThis);
