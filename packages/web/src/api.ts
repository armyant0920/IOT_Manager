export interface Health {
  status: 'ok';
  contractVersion: number;
  uptimeSec: number;
}

export async function fetchHealth(fetchImpl: typeof fetch = fetch): Promise<Health> {
  const res = await fetchImpl('/api/health');
  if (!res.ok) throw new Error(`伺服器回應 ${res.status}`);
  return (await res.json()) as Health;
}
