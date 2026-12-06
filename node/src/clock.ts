/**
 * Site-time clock so date strings match WordPress's current_time('mysql') exactly.
 * The offset is read from wp_options at the start of each sync and set here.
 */

let offsetHours = 0;

export function setSiteOffset(hours: number): void {
  offsetHours = Number.isFinite(hours) ? hours : 0;
}

export function siteOffset(): number {
  return offsetHours;
}

/** Current date in site time: 'Y-m-d H:i:s'. */
export function nowMysql(): string {
  return toMysql(Date.now() + offsetHours * 3600 * 1000);
}

/** Start of the current 12-hour window (00:00 or 12:00) in site time. */
export function currentWindowStart(): string {
  const site = new Date(Date.now() + offsetHours * 3600 * 1000);
  const startHour = site.getUTCHours() < 12 ? 0 : 12;
  const startMs = Date.UTC(
    site.getUTCFullYear(),
    site.getUTCMonth(),
    site.getUTCDate(),
    startHour,
    0,
    0,
  );
  return toMysql(startMs);
}

export function currentWindowEnd(): string {
  const startMs = Date.parse(currentWindowStart().replace(' ', 'T') + 'Z');
  return toMysql(startMs + 12 * 3600 * 1000);
}

function toMysql(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * Convert a WooCommerce sale date stored in postmeta into a format wc/v3 accepts.
 *
 * WooCommerce stores `_sale_price_dates_from/to` as Unix timestamps,
 * but REST expects `date_on_sale_from/to` as a 'YYYY-MM-DDTHH:mm:ss' string
 * in site time. Invalid values become an empty string (and are not sent).
 */
export function saleDateToRest(raw: string | undefined): string {
  const value = String(raw ?? '').trim();
  if (!value) {
    return '';
  }

  if (/^\d+$/.test(value)) {
    const seconds = value.length > 10 ? Number(value) / 1000 : Number(value);
    // A sane range is 2000-2100; bogus timestamps are ignored.
    if (!Number.isFinite(seconds) || seconds < 946684800 || seconds > 4102444800) {
      return '';
    }
    return new Date(seconds * 1000 + siteOffset() * 3600 * 1000).toISOString().slice(0, 19);
  }

  if (/^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}:\d{2})?$/.test(value)) {
    return value.replace(' ', 'T').slice(0, 19);
  }

  return '';
}
