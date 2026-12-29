import type { MomoData, VietQrRuntimeOverride } from '../types.ts';
import { buildVietQrPayload, sanitizeAmount, stripVietnameseDiacritics } from './vietqr.ts';

export const MOMO_BIN = '971025';
export const MOMO_ACCENT_COLOR = '#ae2070';

export function normalizeMomoPhone(raw: string): string {
  const cleaned = raw.replace(/[\s().-]/g, '');
  if (cleaned.startsWith('+84') && cleaned.length >= 11) {
    return `0${cleaned.slice(3)}`;
  }
  if (cleaned.startsWith('84') && cleaned.length === 11) {
    return `0${cleaned.slice(2)}`;
  }
  return cleaned;
}

export function formatMomoPhone(raw: string): string {
  const phone = normalizeMomoPhone(raw);
  if (/^0\d{9}$/.test(phone)) {
    return `${phone.slice(0, 4)} ${phone.slice(4, 7)} ${phone.slice(7)}`;
  }
  return phone;
}

function cleanPipeField(value: string, maxLen: number): string {
  return value.replace(/[|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export function normalizeMomoLinkOrPayload(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Vui lòng nhập link me.momo.vn hoặc dán chuỗi QR từ app MoMo.');
  }
  if (
    /^https?:\/\//i.test(trimmed) ||
    trimmed.startsWith('2|99|') ||
    trimmed.startsWith('000201')
  ) {
    return trimmed;
  }
  return `https://me.momo.vn/${trimmed.replace(/^@+/, '').replace(/^\/+/, '')}`;
}

export function buildMomoPayload(data: MomoData, override?: VietQrRuntimeOverride): string {
  const mode = data.mode || 'momo_p2p';

  if (mode === 'momo_link') {
    return normalizeMomoLinkOrPayload(data.rawPayload || '');
  }

  const phone = normalizeMomoPhone(data.phone || '');
  if (!/^0\d{8,10}$/.test(phone)) {
    throw new Error('Vui lòng nhập số điện thoại MoMo hợp lệ (bắt đầu bằng 0).');
  }

  const rawAmount = override?.amount !== undefined ? override.amount : data.amount;
  const rawNote = override?.note !== undefined ? override.note : data.note;
  const cleanAmt = sanitizeAmount(rawAmount);
  const cleanNote = rawNote ? cleanPipeField(rawNote, 50) : '';

  if (mode === 'momo_vietqr') {
    return buildVietQrPayload({
      bin: MOMO_BIN,
      accountNumber: phone,
      amount: cleanAmt,
      note: cleanNote ? stripVietnameseDiacritics(cleanNote) : '',
      serviceCode: 'QRIBFTTA',
    });
  }

  const cleanName = cleanPipeField(data.accountName || '', 60);
  return `2|99|${phone}|${cleanName}||0|0|${cleanAmt || '0'}|${cleanNote}|transfer_myqr`;
}
