/** Shared test helpers. */
export function assertAllFinite(x: unknown, path = 'root', out: string[] = []): string[] {
  if (typeof x === 'number') { if (!Number.isFinite(x)) out.push(`${path} = ${x}`); }
  else if (Array.isArray(x)) x.forEach((v, i) => assertAllFinite(v, `${path}[${i}]`, out));
  else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) assertAllFinite(v, `${path}.${k}`, out);
  return out;
}
export const median = (xs: number[]) => { const v = [...xs].sort((a, b) => a - b); return v.length % 2 ? v[v.length >> 1] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2; };
