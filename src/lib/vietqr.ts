const encoder = new TextEncoder();

export function utf8ByteLength(value: string): number {
  return encoder.encode(value).length;
}

export function tlv(tag: string, value: string): string {
  const byteLen = utf8ByteLength(value);
  if (byteLen > 99) {
    throw new Error(`Giá trị EMVCo tag ${tag} vượt quá 99 bytes (${byteLen}).`);
  }
  return `${tag}${String(byteLen).padStart(2, '0')}${value}`;
}

export function crc16CcittFalse(input: string): string {
  const bytes = encoder.encode(input);
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function stripVietnameseDiacritics(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

export function sanitizeVietQrNote(note: string): string {
  return stripVietnameseDiacritics(note)
    .replace(/[^A-Za-z0-9 .,/_-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 50);
}

export function sanitizeAmount(raw?: string | number): string {
  if (raw === undefined || raw === null) return '';
  const digits = String(raw).replace(/\D/g, '').replace(/^0+/, '');
  return digits.slice(0, 13);
}

export interface BuildVietQrParams {
  bin: string;
  accountNumber: string;
  amount?: string | number;
  note?: string;
  serviceCode?: 'QRIBFTTA' | 'QRIBFTTC';
}

export function buildVietQrPayload(params: BuildVietQrParams): string {
  const cleanBin = params.bin.replace(/\D/g, '');
  if (!/^\d{6}$/.test(cleanBin)) {
    throw new Error('Mã BIN ngân hàng phải gồm đúng 6 chữ số.');
  }

  const cleanAccount = params.accountNumber.replace(/\s+/g, '').trim();
  if (!cleanAccount) {
    throw new Error('Vui lòng nhập số tài khoản hoặc số thẻ.');
  }

  const cleanAmount = sanitizeAmount(params.amount);
  const cleanNote = params.note ? sanitizeVietQrNote(params.note) : '';
  const serviceCode = params.serviceCode === 'QRIBFTTC' ? 'QRIBFTTC' : 'QRIBFTTA';

  const beneficiary = tlv('00', cleanBin) + tlv('01', cleanAccount);
  const merchantAccountInfo =
    tlv('00', 'A000000727') + tlv('01', beneficiary) + tlv('02', serviceCode);

  const parts: string[] = [
    tlv('00', '01'),
    tlv('01', cleanAmount ? '12' : '11'),
    tlv('38', merchantAccountInfo),
    tlv('53', '704'),
  ];

  if (cleanAmount) {
    parts.push(tlv('54', cleanAmount));
  }

  parts.push(tlv('58', 'VN'));

  if (cleanNote) {
    parts.push(tlv('62', tlv('08', cleanNote)));
  }

  const withoutCrc = `${parts.join('')}6304`;
  return `${withoutCrc}${crc16CcittFalse(withoutCrc)}`;
}

export function parseEmvTlv(payload: string): Map<string, string> {
  const map = new Map<string, string>();
  let idx = 0;
  while (idx + 4 <= payload.length) {
    const tag = payload.slice(idx, idx + 2);
    const len = Number.parseInt(payload.slice(idx + 2, idx + 4), 10);
    if (Number.isNaN(len) || idx + 4 + len > payload.length) break;
    map.set(tag, payload.slice(idx + 4, idx + 4 + len));
    idx += 4 + len;
  }
  return map;
}
