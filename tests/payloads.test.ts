import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildVCardPayload,
  buildWifiPayload,
  normalizeSocialUrl,
} from '../src/lib/payloads.ts';
import {
  buildVietQrPayload,
  crc16CcittFalse,
  parseEmvTlv,
} from '../src/lib/vietqr.ts';

describe('VietQR / EMVCo payload builder', () => {
  it('computes standard CRC-16/CCITT-FALSE check value', () => {
    assert.equal(crc16CcittFalse('123456789'), '29B1');
  });

  it('builds a valid static VietQR payload without amount', () => {
    const payload = buildVietQrPayload({
      bin: '970436',
      accountNumber: '0123 456 789',
    });

    const tags = parseEmvTlv(payload);
    assert.equal(tags.get('00'), '01');
    assert.equal(tags.get('01'), '11');
    assert.equal(tags.has('54'), false);
    assert.equal(tags.get('53'), '704');
    assert.equal(tags.get('58'), 'VN');

    const merchant = parseEmvTlv(tags.get('38') ?? '');
    assert.equal(merchant.get('00'), 'A000000727');
    assert.equal(merchant.get('02'), 'QRIBFTTA');

    const beneficiary = parseEmvTlv(merchant.get('01') ?? '');
    assert.equal(beneficiary.get('00'), '970436');
    assert.equal(beneficiary.get('01'), '0123456789');

    const crc = tags.get('63');
    assert.match(crc ?? '', /^[0-9A-F]{4}$/);
    const expectedCrc = crc16CcittFalse(payload.slice(0, -4));
    assert.equal(crc, expectedCrc);
  });

  it('builds a dynamic VietQR payload with amount and stripped Vietnamese diacritics note', () => {
    const payload = buildVietQrPayload({
      bin: '970407',
      accountNumber: '190366668888',
      amount: '50.000',
      note: 'Tiền cà phê sáng — Đà Nẵng',
    });

    const tags = parseEmvTlv(payload);
    assert.equal(tags.get('01'), '12');
    assert.equal(tags.get('54'), '50000');

    const additional = parseEmvTlv(tags.get('62') ?? '');
    assert.equal(additional.get('08'), 'Tien ca phe sang Da Nang');

    assert.equal(tags.get('63'), crc16CcittFalse(payload.slice(0, -4)));
  });

  it('throws on invalid BIN', () => {
    assert.throws(() =>
      buildVietQrPayload({ bin: '1234', accountNumber: '0123456' })
    );
  });
});

describe('Wi-Fi payload builder', () => {
  it('escapes special characters and includes hidden flag', () => {
    const payload = buildWifiPayload({
      ssid: 'My;Home:WiFi\\5G',
      password: 'p@ss;word,"1"',
      encryption: 'WPA',
      hidden: true,
    });
    assert.equal(
      payload,
      'WIFI:T:WPA;S:My\\;Home\\:WiFi\\\\5G;P:p@ss\\;word\\,\\"1\\";H:true;;'
    );
  });

  it('omits password field when encryption is nopass', () => {
    const payload = buildWifiPayload({
      ssid: 'Cafe Free',
      password: 'ignored',
      encryption: 'nopass',
      hidden: false,
    });
    assert.equal(payload, 'WIFI:T:nopass;S:Cafe Free;;');
  });
});

describe('vCard payload builder', () => {
  it('generates vCard 3.0 with CRLF endings and proper escaping', () => {
    const payload = buildVCardPayload({
      fullName: 'Nguyễn Văn An',
      phone: '0901234567',
      email: 'an@example.com',
      org: 'Công ty A;B,C',
      title: 'Designer',
      url: 'example.com',
      note: 'Dòng 1\nDòng 2',
    });

    assert.ok(payload.includes('\r\n'));
    assert.ok(payload.startsWith('BEGIN:VCARD\r\nVERSION:3.0\r\n'));
    assert.ok(payload.endsWith('\r\nEND:VCARD'));
    assert.ok(payload.includes('FN:Nguyễn Văn An'));
    assert.ok(payload.includes('N:Nguyễn;Văn An;;;'));
    assert.ok(payload.includes('TEL;TYPE=CELL:0901234567'));
    assert.ok(payload.includes('ORG:Công ty A\\;B\\,C'));
    assert.ok(payload.includes('URL:https://example.com'));
    assert.ok(payload.includes('NOTE:Dòng 1\\nDòng 2'));
  });
});

describe('Social URL normalizer', () => {
  it('formats Zalo phone number cleanly', () => {
    assert.equal(normalizeSocialUrl('zalo', '0912 345 678'), 'https://zalo.me/0912345678');
  });

  it('formats Facebook, TikTok, and Telegram handles', () => {
    assert.equal(normalizeSocialUrl('facebook', 'nguyenvanan'), 'https://facebook.com/nguyenvanan');
    assert.equal(normalizeSocialUrl('tiktok', 'an.design'), 'https://tiktok.com/@an.design');
    assert.equal(normalizeSocialUrl('tiktok', '@an.design'), 'https://tiktok.com/@an.design');
    assert.equal(normalizeSocialUrl('telegram', '@annguyen'), 'https://t.me/annguyen');
  });

  it('preserves existing full http/https URLs', () => {
    assert.equal(
      normalizeSocialUrl('zalo', 'https://zaloapp.com/qr/p/abc123'),
      'https://zaloapp.com/qr/p/abc123'
    );
  });
});
