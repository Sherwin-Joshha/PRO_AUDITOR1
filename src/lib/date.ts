const IST_TIME_FORMATTER = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
});

const IST_SHORT_DATETIME_FORMATTER = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

const IST_DATE_FORMATTER = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: 'short',
  day: 'numeric',
});

/** Normalizes SQLite CURRENT_TIMESTAMP ("YYYY-MM-DD HH:MM:SS") as UTC Date. */
export function parseAuditTimestamp(input?: string | Date | null): Date {
  if (!input) return new Date();
  if (input instanceof Date) return input;
  const trimmed = input.trim();
  // SQLite CURRENT_TIMESTAMP omits timezone; treat it as UTC so IST conversion is accurate.
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(trimmed)) {
    return new Date(`${trimmed.replace(' ', 'T')}Z`);
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

export function formatISTTime(input?: string | Date | null): string {
  return IST_TIME_FORMATTER.format(parseAuditTimestamp(input));
}

export function formatISTDateTime(input?: string | Date | null): string {
  return IST_SHORT_DATETIME_FORMATTER.format(parseAuditTimestamp(input));
}

export function formatISTDate(input?: string | Date | null): string {
  return IST_DATE_FORMATTER.format(parseAuditTimestamp(input));
}
