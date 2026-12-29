import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import {
  MOMO_BIN,
  buildMomoPayload,
  normalizeMomoPhone,
  supportsMomoRuntimeAmount,
} from '../src/lib/momo.ts';
import {
  buildVCardPayload,
  buildWifiPayload,
  normalizeSocialUrl,
} from '../src/lib/payloads.ts';
import {
  buildVietQrPayload,
  crc16CcittFalse,
  isPatchableEmvQr,
  parseEmvTlv,
  parseEmvTlvList,
  patchEmvQrPayload,
  tlv,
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

describe('MoMo QR payload builder', () => {
  it('normalizes Vietnamese phone numbers for MoMo', () => {
    assert.equal(normalizeMomoPhone('0901 234 567'), '0901234567');
    assert.equal(normalizeMomoPhone('+84 901-234-567'), '0901234567');
    assert.equal(normalizeMomoPhone('84901234567'), '0901234567');
  });

  it('builds standard MoMo P2P QR payload (static & dynamic)', () => {
    const staticQr = buildMomoPayload({
      mode: 'momo_p2p',
      phone: '0901 234 567',
      accountName: 'NGUYEN VAN|AN',
    });
    assert.equal(staticQr, '2|99|0901234567|NGUYEN VAN AN||0|0|0||transfer_myqr');

    const dynamicQr = buildMomoPayload(
      { mode: 'momo_p2p', phone: '0901234567', accountName: 'NGUYEN VAN AN' },
      { amount: '100.000', note: 'Ca phe|sang' }
    );
    assert.equal(dynamicQr, '2|99|0901234567|NGUYEN VAN AN||0|0|100000|Ca phe sang|transfer_myqr');
  });

  it('builds MoMo VietQR interoperable payload using NAPAS BIN 971025', () => {
    const payload = buildMomoPayload(
      { mode: 'momo_vietqr', phone: '0901234567', accountName: 'NGUYEN VAN AN' },
      { amount: '50000', note: 'Trả tiền trà sữa' }
    );
    const tags = parseEmvTlv(payload);
    assert.equal(tags.get('01'), '12');
    assert.equal(tags.get('54'), '50000');
    const merchant = parseEmvTlv(tags.get('38') ?? '');
    const beneficiary = parseEmvTlv(merchant.get('01') ?? '');
    assert.equal(beneficiary.get('00'), MOMO_BIN);
    assert.equal(beneficiary.get('01'), '0901234567');
    assert.equal(tags.get('63'), crc16CcittFalse(payload.slice(0, -4)));
  });

  it('handles MoMo link handle, full URL, and raw QR payload verbatim', () => {
    assert.equal(
      buildMomoPayload({ mode: 'momo_link', phone: '', accountName: '', rawPayload: 'nguyenvanan' }),
      'https://me.momo.vn/nguyenvanan'
    );
    assert.equal(
      buildMomoPayload({
        mode: 'momo_link',
        phone: '',
        accountName: '',
        rawPayload: 'https://me.momo.vn/abc123',
      }),
      'https://me.momo.vn/abc123'
    );
    const rawP2p = '2|99|0901234567|AN||0|0|0||transfer_p2p';
    assert.equal(
      buildMomoPayload({ mode: 'momo_link', phone: '', accountName: '', rawPayload: rawP2p }),
      rawP2p
    );
  });

  it('throws on invalid MoMo phone number', () => {
    assert.throws(() =>
      buildMomoPayload({ mode: 'momo_p2p', phone: '12345', accountName: '' })
    );
  });

  it('decodes generated MoMo QR matrices offline using jsQR', () => {
    const payloads = [
      buildMomoPayload({ mode: 'momo_p2p', phone: '0901234567', accountName: 'NGUYEN VAN AN' }),
      buildMomoPayload(
        { mode: 'momo_vietqr', phone: '0901234567', accountName: 'NGUYEN VAN AN' },
        { amount: '100000', note: 'Chuyen khoan' }
      ),
      'https://me.momo.vn/nguyenvanan',
    ];

    for (const expected of payloads) {
      const qr = QRCode.create(expected, { errorCorrectionLevel: 'M' });
      const size = qr.modules.size;
      const margin = 4;
      const scale = 4;
      const dim = (size + margin * 2) * scale;
      const rgba = new Uint8ClampedArray(dim * dim * 4);
      rgba.fill(255);
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (qr.modules.get(r, c)) {
            for (let dy = 0; dy < scale; dy++) {
              for (let dx = 0; dx < scale; dx++) {
                const px = (c + margin) * scale + dx;
                const py = (r + margin) * scale + dy;
                const idx = (py * dim + px) * 4;
                rgba[idx] = 0;
                rgba[idx + 1] = 0;
                rgba[idx + 2] = 0;
              }
            }
          }
        }
      }
      const decoded = jsQR(rgba, dim, dim, { inversionAttempts: 'attemptBoth' });
      assert.equal(decoded?.data, expected);
    }
  });
});

function buildSampleMomoUniversalEmvQr(extraSubTags = ''): string {
  const beneficiary = tlv('00', '970454') + tlv('01', '99MM0901234567');
  const merchantInfo = tlv('00', 'A000000727') + tlv('01', beneficiary) + tlv('02', 'QRIBFTTA');
  const additional = tlv('05', 'MOMOW2W1234567890') + extraSubTags;
  const withoutCrc =
    tlv('00', '01') +
    tlv('01', '11') +
    tlv('38', merchantInfo) +
    tlv('53', '704') +
    tlv('58', 'VN') +
    tlv('62', additional) +
    '6304';
  return `${withoutCrc}${crc16CcittFalse(withoutCrc)}`;
}

describe('EMVCo QR patcher & imported MoMo QR runtime overrides', () => {
  it('returns official MoMo multi-purpose QR byte-for-byte identical without override', () => {
    const sample = buildSampleMomoUniversalEmvQr();
    assert.equal(isPatchableEmvQr(sample), true);
    assert.equal(patchEmvQrPayload(sample), sample);
    assert.equal(patchEmvQrPayload(sample, { amount: '', note: '   ' }), sample);
  });

  it('patches amount and note while preserving MOMOW2W tag and valid CRC-16', () => {
    const sample = buildSampleMomoUniversalEmvQr();
    const patched = patchEmvQrPayload(sample, { amount: '100.000', note: 'Tiền cà phê' });
    const entries = parseEmvTlvList(patched);
    assert.ok(entries);

    const map = parseEmvTlv(patched);
    assert.equal(map.get('01'), '12');
    assert.equal(map.get('54'), '100000');

    const idx53 = entries.findIndex((e) => e.tag === '53');
    const idx54 = entries.findIndex((e) => e.tag === '54');
    assert.equal(idx54, idx53 + 1);

    const sub62 = parseEmvTlv(map.get('62') ?? '');
    assert.equal(sub62.get('05'), 'MOMOW2W1234567890');
    assert.equal(sub62.get('08'), 'Tien ca phe');

    assert.equal(map.get('63'), crc16CcittFalse(patched.slice(0, -4)));
  });

  it('safely truncates note when Tag 62 approaches 99-byte EMV limit', () => {
    const longSub = tlv('07', 'A'.repeat(60));
    const sample = buildSampleMomoUniversalEmvQr(longSub);
    const patched = patchEmvQrPayload(sample, {
      amount: '50000',
      note: 'Noi dung chuyen khoan rat dai vuot qua 99 bytes',
    });
    const entries = parseEmvTlvList(patched);
    assert.ok(entries);

    const map = parseEmvTlv(patched);
    const tag62 = map.get('62') ?? '';
    assert.ok(tag62.length <= 99);
    const sub62 = parseEmvTlv(tag62);
    assert.equal(sub62.get('05'), 'MOMOW2W1234567890');
    assert.equal(sub62.get('07'), 'A'.repeat(60));
    assert.ok((sub62.get('08') ?? '').length > 0);
    assert.equal(map.get('63'), crc16CcittFalse(patched.slice(0, -4)));
  });

  it('leaves malformed payloads untouched', () => {
    const bad = '00020199INVALID';
    assert.equal(isPatchableEmvQr(bad), false);
    assert.equal(patchEmvQrPayload(bad, { amount: '50000', note: 'Test' }), bad);
  });

  it('supports runtime amount/note overrides on imported EMVCo and P2P MoMo QRs only', () => {
    const sampleEmv = buildSampleMomoUniversalEmvQr();
    const sampleP2p = '2|99|0901234567|NGUYEN VAN AN||0|0|0||transfer_myqr';
    const sampleLink = 'https://me.momo.vn/nguyenvanan';

    assert.equal(
      supportsMomoRuntimeAmount({ mode: 'momo_p2p', phone: '0901234567', accountName: '' }),
      true
    );
    assert.equal(
      supportsMomoRuntimeAmount({ mode: 'momo_vietqr', phone: '0901234567', accountName: '' }),
      true
    );
    assert.equal(
      supportsMomoRuntimeAmount({ mode: 'momo_link', phone: '', accountName: '', rawPayload: sampleEmv }),
      true
    );
    assert.equal(
      supportsMomoRuntimeAmount({ mode: 'momo_link', phone: '', accountName: '', rawPayload: sampleP2p }),
      true
    );
    assert.equal(
      supportsMomoRuntimeAmount({ mode: 'momo_link', phone: '', accountName: '', rawPayload: sampleLink }),
      false
    );

    // Without override -> verbatim
    assert.equal(
      buildMomoPayload({ mode: 'momo_link', phone: '', accountName: '', rawPayload: sampleEmv }),
      sampleEmv
    );
    assert.equal(
      buildMomoPayload({ mode: 'momo_link', phone: '', accountName: '', rawPayload: sampleP2p }),
      sampleP2p
    );

    // With override -> patched EMVCo and P2P; link unchanged
    const patchedEmv = buildMomoPayload(
      { mode: 'momo_link', phone: '', accountName: '', rawPayload: sampleEmv },
      { amount: '200000', note: 'Tra sua' }
    );
    const emvMap = parseEmvTlv(patchedEmv);
    assert.equal(emvMap.get('54'), '200000');
    assert.equal(parseEmvTlv(emvMap.get('62') ?? '').get('05'), 'MOMOW2W1234567890');
    assert.equal(parseEmvTlv(emvMap.get('62') ?? '').get('08'), 'Tra sua');
    assert.equal(emvMap.get('63'), crc16CcittFalse(patchedEmv.slice(0, -4)));

    const patchedP2p = buildMomoPayload(
      { mode: 'momo_link', phone: '', accountName: '', rawPayload: sampleP2p },
      { amount: '75000', note: 'Com trua' }
    );
    assert.equal(patchedP2p, '2|99|0901234567|NGUYEN VAN AN||0|0|75000|Com trua|transfer_myqr');

    assert.equal(
      buildMomoPayload(
        { mode: 'momo_link', phone: '', accountName: '', rawPayload: sampleLink },
        { amount: '50000', note: 'Ignored' }
      ),
      sampleLink
    );
  });
});
