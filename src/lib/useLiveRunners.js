import { useEffect, useRef, useState } from 'react';
import { API_BASE_URL } from '@/lib/api-base';
import { createLiveRunnersClient } from '@/lib/liveRunnersClient.mjs';

const TOKEN_KEY = 'mirat_access_token';

// Corredores en vivo por SSE con respaldo de consulta cada 3 s.
// Ver liveRunnersClient.mjs. Un error nunca vacía la lista.
export function useLiveRunners({ enabled = true, routeId = null, poll } = {}) {
  const [runners, setRunners] = useState([]);
  const [status, setStatus] = useState('connecting'); // connecting | live | polling
  const pollRef = useRef(poll);
  useEffect(() => { pollRef.current = poll; }, [poll]);

  useEffect(() => {
    if (!enabled) return undefined;
    const client = createLiveRunnersClient({
      baseUrl: API_BASE_URL,
      getToken: () => localStorage.getItem(TOKEN_KEY),
      routeId,
      poll: () => pollRef.current?.(),
      onChange: setRunners,
      onStatus: setStatus,
    });
    return () => client.close();
  }, [enabled, routeId]);

  return { runners, status };
}
