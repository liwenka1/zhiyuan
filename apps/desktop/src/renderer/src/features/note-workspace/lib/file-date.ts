// 每个列表复用格式器。按本地日历划分今天和昨天，避免跨年和夏令时导致偏差。
export function createFileDateFormatter(today: number, locale: string, yesterdayLabel: string) {
  const current = new Date(today);
  const year = current.getFullYear();
  const month = current.getMonth();
  const day = current.getDate();
  const yesterday = new Date(year, month, day - 1).getTime();
  const tomorrow = new Date(year, month, day + 1).getTime();
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const monthDay = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" });
  const fullDate = new Intl.DateTimeFormat(locale, { year: "numeric", month: "short", day: "numeric" });

  return (value: string) => {
    const date = new Date(value);
    const timestamp = date.getTime();
    if (!Number.isFinite(timestamp)) return null;
    if (timestamp >= yesterday && timestamp < tomorrow) {
      return timestamp >= today ? time.format(date) : `${yesterdayLabel} ${time.format(date)}`;
    }
    return date.getFullYear() === year ? monthDay.format(date) : fullDate.format(date);
  };
}
