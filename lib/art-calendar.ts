const DAY = 86400000;
const iso = (value: Date) => value.toISOString().slice(0, 10);

export function artToday(now = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Jakarta" }).format(now);
}

export function artAddDays(date: string, days: number) {
  return iso(new Date(Date.parse(date) + days * DAY));
}

export function artDaysBetween(from: string, to: string) {
  return (Date.parse(to) - Date.parse(from)) / DAY;
}

export function artWeekStart(date: string) {
  return artAddDays(date, -((new Date(date).getUTCDay() + 6) % 7));
}

export function artShiftMonth(month: string, delta: number) {
  const first = new Date(month + "-01");
  first.setUTCMonth(first.getUTCMonth() + delta);
  return iso(first).slice(0, 7);
}

export function artPayday(month: string, day: number) {
  const end = artAddDays(artShiftMonth(month, 1) + "-01", -1);
  return artAddDays(month + "-01", Math.min(day, Number(end.slice(-2))) - 1);
}

export function artMonthDays(month: string) {
  const start = artWeekStart(month + "-01");
  const lastWeek = artWeekStart(artPayday(month, 31));
  return Array.from({ length: artDaysBetween(start, lastWeek) + 7 }, (_, i) => artAddDays(start, i));
}
