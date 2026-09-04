import { useEffect, useState } from 'react';

export function useBackendHealth(backendUrl: (path: string) => string) {
  const [backendHealthy, setBackendHealthy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const checkHealth = async () => {
      try {
        const res = await fetch('/health');
        if (res.ok) {
          if (!cancelled) setBackendHealthy(true);
          return;
        }
      } catch {}
      try {
        const fallback = await fetch(backendUrl('/health'));
        if (fallback.ok && !cancelled) setBackendHealthy(true);
        else if (!cancelled) setBackendHealthy(false);
      } catch {
        if (!cancelled) setBackendHealthy(false);
      }
    };
    checkHealth();
    const interval = setInterval(checkHealth, 15000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [backendUrl]);

  return backendHealthy;
}
