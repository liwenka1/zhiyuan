import { useEffect, useState } from "react";

function localDay() {
  return new Date().setHours(0, 0, 0, 0);
}

// 保持长时间打开的列表跨日更新，唤醒应用时也校准一次。
export function useLocalDay(active: boolean) {
  const [day, setDay] = useState(localDay);
  useEffect(() => {
    if (!active) return;
    let timer: number;
    const refresh = () => {
      window.clearTimeout(timer);
      setDay(localDay());
      const midnight = new Date().setHours(24, 0, 0, 0);
      timer = window.setTimeout(refresh, midnight - Date.now());
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.clearTimeout(timer);
    };
  }, [active]);
  return day;
}
