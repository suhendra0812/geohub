import { useEffect, useState } from 'react';
import { MOBILE_QUERY } from './breakpoints';

/** True on the mobile shell (see MOBILE_QUERY); follows the window as it is resized or rotated. */
export function useMobile(): boolean {
  const [mobile, setMobile] = useState(() => typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(MOBILE_QUERY);
    const on = () => setMobile(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return mobile;
}
