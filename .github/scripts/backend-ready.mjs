import { setTimeout as sleep } from 'node:timers/promises';

// Check the running API, not just the Docker registry. Watchtower deploys asynchronously.
export async function waitForBackend(expected, { request = fetch, pause = sleep, attempts = 60 } = {}) {
  if (!/^[a-f0-9]{64}$/.test(expected ?? '')) throw new Error('Missing or invalid backend revision');
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await request('https://server.coupletaskmanager.com/version/revision?check=' + Date.now(), {
        signal: AbortSignal.timeout(8000),
        redirect: 'error',
        cache: 'no-store',
      });
      if (response.ok && (await response.text()).trim() === expected) {
        console.log('Production API matches this release.');
        return;
      }
    } catch {
      // The reverse proxy may briefly lose the API while the container restarts.
    }
    if (attempt < attempts) {
      console.log('Waiting for the matching production API (' + attempt + '/' + attempts + ')');
      await pause(20000);
    }
  }
  throw new Error('Client release blocked. Verify the server deployment and rerun with the backend enabled.');
}

if (import.meta.main) await waitForBackend(process.env.BACKEND_REVISION);
