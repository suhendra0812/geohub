import { useEffect, useState } from 'react';

export interface BackendHealth {
  healthy: boolean;
  backendVersion: string | null;
  dbSchemaVersion: string | null;
}

export function useBackendHealth(backendUrl: (path: string) => string): BackendHealth {
  const [health, setHealth] = useState<BackendHealth>({
    healthy: false,
    backendVersion: null,
    dbSchemaVersion: null,
  });

  useEffect(() => {
    let cancelled = false;

    const parseHealth = (data: any): { backendVersion: string | null; dbSchemaVersion: string | null } => ({
      backendVersion: data?.version ?? null,
      dbSchemaVersion: data?.database?.schema_version ?? null,
    });

    const checkHealth = async () => {
      try {
        const res = await fetch('/health');
        if (res.ok) {
          const data = await res.json();
          if (!cancelled) setHealth({ healthy: true, ...parseHealth(data) });
          return;
        }
      } catch {}
      try {
        const fallback = await fetch(backendUrl('/health'));
        if (fallback.ok) {
          const data = await fallback.json();
          if (!cancelled) setHealth({ healthy: true, ...parseHealth(data) });
        } else if (!cancelled) {
          setHealth({ healthy: false, backendVersion: null, dbSchemaVersion: null });
        }
      } catch {
        if (!cancelled) setHealth({ healthy: false, backendVersion: null, dbSchemaVersion: null });
      }
    };

    checkHealth();
    const interval = setInterval(checkHealth, 15000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [backendUrl]);

  return health;
}
