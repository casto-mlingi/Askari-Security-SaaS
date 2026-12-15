import React, { useEffect, useState } from 'react';
import { api } from '../services/api';

const DBStatus: React.FC = () => {
  const [status, setStatus] = useState<'online' | 'weak' | 'offline'>('online');
  const [latency, setLatency] = useState<number | null>(null);

  useEffect(() => {
    const checkStatus = async () => {
      const start = Date.now();
      try {
        const res = await api.get<{ status: string; latency?: number }>('/health');
        if (!res.error && res.data?.status === 'ok') {
          setStatus('online');
          setLatency(res.data.latency || (Date.now() - start));
        } else {
          setStatus('weak');
        }
      } catch {
        setStatus('offline');
      }
    };

    checkStatus();
    const interval = setInterval(checkStatus, 10000); // Pulse every 10s
    return () => clearInterval(interval);
  }, []);

  const colorMap = {
    online: 'bg-emerald-600',
    weak: 'bg-amber-500',
    offline: 'bg-red-600'
  };

  const labelMap = {
    online: 'Connected',
    weak: 'Slow connection',
    offline: 'Offline'
  };

  return (
    <div role="status" className="flex items-center gap-2 px-2 text-sm text-slate-600 whitespace-nowrap" title={latency !== null ? `Server replied in ${latency} ms` : undefined}>
      <span className={`w-2 h-2 rounded-full ${colorMap[status]}`} />
      {labelMap[status]}
    </div>
  );
};

export default DBStatus;
