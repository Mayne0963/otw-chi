export function parseUtcMinute(value: FormDataEntryValue | null) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(value + ':00.000Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 16) === value ? date : null;
}
