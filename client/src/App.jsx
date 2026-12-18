import { useEffect, useState } from 'react';
import { getHealth } from './api/client.js';

export default function App() {
  const [serverUp, setServerUp] = useState(null);

  useEffect(() => {
    getHealth()
      .then(setServerUp)
      .catch(() => setServerUp(false));
  }, []);

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 720, margin: '3rem auto' }}>
      <h1>Cloud Resource Tracker</h1>
      <p>
        Server status:{' '}
        {serverUp === null ? 'checking…' : serverUp ? 'connected' : 'not reachable'}
      </p>
    </main>
  );
}
