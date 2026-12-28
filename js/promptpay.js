/*
 * PromptPay (Thai QR Payment) payload generator — EMVCo Merchant-Presented QR.
 * Produces the string that gets encoded into the QR image. Any Thai banking app
 * can scan it and transfer money straight to the merchant's PromptPay account.
 *
 * Reference: Thai QR Payment Standard (Bank of Thailand) / EMVCo QRCPS.
 */
(function (global) {
  'use strict';

  // CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF), as required by EMVCo tag 63.
  function crc16(str) {
    let crc = 0xffff;
    for (let i = 0; i < str.length; i++) {
      crc ^= str.charCodeAt(i) << 8;
      for (let j = 0; j < 8; j++) {
        crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
      }
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
  }

  // Tag-Length-Value field.
  function tlv(id, value) {
    const v = String(value);
    if (v.length > 99) throw new Error('ค่าในฟิลด์ ' + id + ' ยาวเกินไป');
    return id + String(v.length).padStart(2, '0') + v;
  }

  /**
   * Normalise the merchant's PromptPay target.
   * type: 'phone' | 'nid' (เลขบัตรประชาชน / เลขผู้เสียภาษี) | 'ewallet'
   * Returns { id, value } where id is the sub-tag inside tag 29.
   */
  function normalizeTarget(type, raw) {
    const digits = String(raw || '').replace(/\D/g, '');
    if (type === 'phone') {
      let p = digits;
      if (p.startsWith('0066') && p.length === 13) p = p.slice(4);
      else if (p.startsWith('66') && p.length === 11) p = p.slice(2);
      else if (p.startsWith('0') && p.length === 10) p = p.slice(1);
      if (p.length !== 9) throw new Error('เบอร์พร้อมเพย์ต้องเป็นเบอร์มือถือ 10 หลัก เช่น 0812345678');
      return { id: '01', value: '0066' + p };
    }
    if (type === 'nid') {
      if (digits.length !== 13) throw new Error('เลขบัตรประชาชน/เลขผู้เสียภาษีต้องมี 13 หลัก');
      return { id: '02', value: digits };
    }
    if (type === 'ewallet') {
      if (digits.length !== 15) throw new Error('e-Wallet ID ต้องมี 15 หลัก');
      return { id: '03', value: digits };
    }
    throw new Error('ประเภทพร้อมเพย์ไม่ถูกต้อง');
  }

  /**
   * Build the full EMVCo payload.
   * amount: number | null. With an amount the QR is "dynamic" (one-time, amount locked).
   */
  function generatePayload(type, target, amount) {
    const t = normalizeTarget(type, target);
    const hasAmount = amount !== null && amount !== undefined && amount !== '' && Number(amount) > 0;
    if (hasAmount && Number(amount) > 9999999999.99) throw new Error('ยอดเงินสูงเกินกว่าที่พร้อมเพย์รองรับ');

    const merchantInfo = tlv('00', 'A000000677010111') + tlv(t.id, t.value);

    let payload =
      tlv('00', '01') +                      // Payload format indicator
      tlv('01', hasAmount ? '12' : '11') +   // 11 = static (reusable), 12 = dynamic (one-time)
      tlv('29', merchantInfo) +              // PromptPay merchant account information
      tlv('53', '764');                      // Currency: THB
    if (hasAmount) payload += tlv('54', Number(amount).toFixed(2));
    payload += tlv('58', 'TH');              // Country
    payload += '6304';                       // CRC tag + length, CRC covers everything up to here
    return payload + crc16(payload);
  }

  // Pretty-print a PromptPay ID for display (masks the middle of phone numbers).
  function displayTarget(type, raw) {
    const d = String(raw || '').replace(/\D/g, '');
    if (type === 'phone' && d.length === 10) return d.slice(0, 3) + '-xxx-' + d.slice(6);
    if (type === 'nid' && d.length === 13) return d.slice(0, 1) + '-xxxx-xxxxx-' + d.slice(10, 12) + '-' + d.slice(12);
    return d;
  }

  global.PromptPay = { generatePayload, normalizeTarget, displayTarget, crc16 };
})(window);
