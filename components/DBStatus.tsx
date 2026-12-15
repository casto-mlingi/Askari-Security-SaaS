import React, { useEffect, useState } from 'react';
import { api } from '../services/api';

/** Says when the server cannot be reached. Checked once a minute, and at once when the connection changes. */
const DBStatus: React.FC = () => {
  const [state, setState] = useState<'online' | 'slow' | 'offline'>('online');
  useEffect(() => {
    const check = async () => {
      if (document.visibilityState !== 'visible') return;
      if (!navigator.onLine) return setState('offline');
      const at = performance.now(), r = await api.get('/health');
      setState(r.error ? 'offline' : performance.now() - at > 2500 ? 'slow' : 'online');
    };
    check();
    const t = setInterval(check, 60000);
    window.addEventListener('online', check); window.addEventListener('offline', check);
    return () => { clearInterval(t); window.removeEventListener('online', check); window.removeEventListener('offline', check); };
  }, []);
  return <div role="status" className="flex items-center gap-2 px-2 text-sm text-slate-600 whitespace-nowrap"><span className={`w-2 h-2 rounded-full ${{ online: 'bg-emerald-600', slow: 'bg-amber-500', offline: 'bg-red-600' }[state]}`} />{{ online: 'Connected', slow: 'Slow connection', offline: 'Offline' }[state]}</div>;
};
export default DBStatus;
