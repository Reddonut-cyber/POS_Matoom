/* Persistence layer: everything lives in the browser's localStorage. */
(function (global) {
  'use strict';

  const KEYS = {
    products: 'posm.products',
    sales: 'posm.sales',
    settings: 'posm.settings',
    seeded: 'posm.seeded',
  };

  const DEFAULT_SETTINGS = {
    shopName: 'ร้านของฉัน',
    promptpayType: 'phone',
    promptpayId: '',
    receiptFooter: 'ขอบคุณที่อุดหนุนค่ะ',
    showEmoji: true,
  };

  const DEMO_PRODUCTS = [
    { name: 'กาแฟเย็น', price: 45, category: 'เครื่องดื่ม', emoji: '🧋' },
    { name: 'ชาไทยเย็น', price: 40, category: 'เครื่องดื่ม', emoji: '🥤' },
    { name: 'โกโก้เย็น', price: 45, category: 'เครื่องดื่ม', emoji: '🍫' },
    { name: 'น้ำเปล่า', price: 10, category: 'เครื่องดื่ม', emoji: '💧' },
    { name: 'ข้าวกะเพราหมูสับ', price: 60, category: 'อาหาร', emoji: '🍛' },
    { name: 'ข้าวผัดหมู', price: 55, category: 'อาหาร', emoji: '🍚' },
    { name: 'ผัดไทยกุ้งสด', price: 70, category: 'อาหาร', emoji: '🍜' },
    { name: 'ไข่ดาว', price: 10, category: 'เพิ่มเติม', emoji: '🍳' },
    { name: 'ขนมปังปิ้ง', price: 25, category: 'ของหวาน', emoji: '🍞' },
    { name: 'บัวลอย', price: 35, category: 'ของหวาน', emoji: '🍡' },
  ];

  function load(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (e) {
      console.warn('อ่านข้อมูลไม่ได้', key, e);
      return fallback;
    }
  }
  function save(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      if (e && (e.name === 'QuotaExceededError' || e.code === 22 || e.code === 1014)) {
        throw new Error('พื้นที่เก็บข้อมูลในเบราว์เซอร์เต็ม ลองลบรูปสินค้าบางรายการหรือสำรองแล้วล้างประวัติเก่า');
      }
      throw e;
    }
  }
  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function seedIfEmpty() {
    if (load(KEYS.seeded, false)) return;
    if (load(KEYS.products, []).length === 0) {
      save(KEYS.products, DEMO_PRODUCTS.map((p) => ({ id: uid(), active: true, ...p })));
    }
    save(KEYS.seeded, true);
  }

  const Store = {
    uid,
    getProducts: () => load(KEYS.products, []),
    saveProducts: (list) => save(KEYS.products, list),
    getSales: () => load(KEYS.sales, []),
    saveSales: (list) => save(KEYS.sales, list),
    getSettings: () => ({ ...DEFAULT_SETTINGS, ...load(KEYS.settings, {}) }),
    saveSettings: (s) => save(KEYS.settings, s),
    seedIfEmpty,
    resetDemoProducts() {
      save(KEYS.products, DEMO_PRODUCTS.map((p) => ({ id: uid(), active: true, ...p })));
    },
    exportAll() {
      return {
        app: 'POS Matoom',
        version: 1,
        exportedAt: new Date().toISOString(),
        settings: Store.getSettings(),
        products: Store.getProducts(),
        sales: Store.getSales(),
      };
    },
    importAll(data) {
      if (!data || typeof data !== 'object') throw new Error('ไฟล์ไม่ถูกต้อง');
      if (!Array.isArray(data.products) || !Array.isArray(data.sales)) throw new Error('ไฟล์ไม่ใช่ข้อมูลสำรองของ POS Matoom');
      save(KEYS.products, data.products);
      save(KEYS.sales, data.sales);
      save(KEYS.settings, { ...DEFAULT_SETTINGS, ...(data.settings || {}) });
      save(KEYS.seeded, true);
    },
    clearAll() {
      Object.values(KEYS).forEach((k) => localStorage.removeItem(k));
    },
  };

  global.Store = Store;
})(window);
