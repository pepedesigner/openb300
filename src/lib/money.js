const MICRO = 1_000_000;

export function parseYuanToMicro(input, { signed = false } = {}) {
  let raw = String(input ?? '').trim();
  if (!raw) throw new Error('金额不能为空');
  let negative = false;
  if (signed && raw.startsWith('-')) {
    negative = true;
    raw = raw.slice(1);
  }
  if (!/^\d+(\.\d{1,6})?$/.test(raw)) {
    throw new Error('金额格式不正确，最多保留 6 位小数');
  }
  const [intPart, fracPart = ''] = raw.split('.');
  const micro = Number(intPart) * MICRO + Number((fracPart + '000000').slice(0, 6));
  if (!Number.isSafeInteger(micro) || micro > 1e15) {
    throw new Error('金额超出限制');
  }
  return negative ? -micro : micro;
}

export function microToYuan(micro) {
  return micro / MICRO;
}

export function formatYuan(micro) {
  return (micro / MICRO).toFixed(2);
}
