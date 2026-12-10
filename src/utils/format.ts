export const DEFAULT_TIMEZONE = 'Asia/Jakarta';

export function formatRupiah(amount: number): string {
  const isNegative = amount < 0;
  const abs = Math.abs(Math.round(amount));
  const formatted = new Intl.NumberFormat('id-ID').format(abs);
  return `${isNegative ? '-' : ''}Rp ${formatted}`;
}

export function formatPhoneDisplay(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('62') && digits.length >= 10) {
    const local = digits.slice(2);
    return `+62 ${local.slice(0, 3)}-${local.slice(3, 7)}-${local.slice(7)}`;
  }
  return phone;
}

/**
 * Returns YYYY-MM-DD in the specified timezone (default Asia/Jakarta / WIB).
 */
export function getDateKeyInTimezone(
  date: Date = new Date(),
  timezone: string = DEFAULT_TIMEZONE
): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

/**
 * Returns YYYY-MM in the specified timezone (default Asia/Jakarta / WIB).
 */
export function getMonthKeyInTimezone(
  date: Date = new Date(),
  timezone: string = DEFAULT_TIMEZONE
): string {
  return getDateKeyInTimezone(date, timezone).slice(0, 7);
}

/**
 * Returns the ISO range [startIso, endIso] for a given YYYY-MM-DD day in WIB (+07:00).
 */
export function getDayBoundsIso(dateKey: string): { start: string; end: string } {
  return {
    start: `${dateKey}T00:00:00.000+07:00`,
    end: `${dateKey}T23:59:59.999+07:00`,
  };
}

/**
 * Returns the ISO range [startIso, endIso] for a given YYYY-MM month in WIB (+07:00).
 */
export function getMonthBoundsIso(monthKey: string): { start: string; end: string } {
  const [yearStr, monthStr] = monthKey.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const lastDay = new Date(year, month, 0).getDate();
  const paddedLastDay = String(lastDay).padStart(2, '0');
  return {
    start: `${monthKey}-01T00:00:00.000+07:00`,
    end: `${monthKey}-${paddedLastDay}T23:59:59.999+07:00`,
  };
}

/**
 * Returns a full ISO timestamp string in WIB (+07:00) for the given Date.
 */
export function toWibIsoString(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: DEFAULT_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return `${get('year')}-${get('month')}-${get('day')}T${hour}:${get('minute')}:${get('second')}+07:00`;
}

export function formatIndonesianDate(
  isoString: string,
  timezone: string = DEFAULT_TIMEZONE
): string {
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: timezone,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function formatIndonesianDateTime(
  isoString: string,
  timezone: string = DEFAULT_TIMEZONE
): string {
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: timezone,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  const d = new Date(y, m - 1, 1);
  return new Intl.DateTimeFormat('id-ID', {
    month: 'long',
    year: 'numeric',
  }).format(d);
}
