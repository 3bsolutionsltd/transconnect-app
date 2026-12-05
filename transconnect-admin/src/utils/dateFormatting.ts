const bookedAtFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Kampala',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

export function formatBookedAt(value: string | Date | null | undefined): string {
  if (!value) return '';

  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';

  return `${bookedAtFormatter.format(date)} EAT`;
}
