import { afterEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/query/route';
import { answer } from '@/lib/answer';
import { database } from '@/lib/db';
import { readable } from '@/lib/run';

const base = { here: [75.86, 22.72] as [number, number], view: [75.85, 22.71, 75.88, 22.77] as [number, number, number, number] };
const ask = (message: string) => answer({ message, ...base });
const names = (result: Awaited<ReturnType<typeof ask>>, role = 'result') =>
  result.features.filter((f) => f.properties.role === role).map((f) => f.properties.name);

/** Distance on the WGS84 ellipsoid (Vincenty), written separately from the app to check its results. */
function vincenty([lon1, lat1]: number[], [lon2, lat2]: number[]): number {
  const a = 6378137, f = 1 / 298.257223563, b = a * (1 - f), r = Math.PI / 180;
  const U1 = Math.atan((1 - f) * Math.tan(lat1 * r)), U2 = Math.atan((1 - f) * Math.tan(lat2 * r));
  const L = (lon2 - lon1) * r;
  let l = L, sinS = 0, cosS = 0, s = 0, cos2A = 0, cosM = 0;
  for (let i = 0; i < 100; i++) {
    sinS = Math.hypot(Math.cos(U2) * Math.sin(l), Math.cos(U1) * Math.sin(U2) - Math.sin(U1) * Math.cos(U2) * Math.cos(l));
    cosS = Math.sin(U1) * Math.sin(U2) + Math.cos(U1) * Math.cos(U2) * Math.cos(l);
    s = Math.atan2(sinS, cosS);
    const sinA = (Math.cos(U1) * Math.cos(U2) * Math.sin(l)) / sinS;
    cos2A = 1 - sinA ** 2;
    cosM = cosS - (2 * Math.sin(U1) * Math.sin(U2)) / cos2A;
    const C = (f / 16) * cos2A * (4 + f * (4 - 3 * cos2A));
    const next = L + (1 - C) * f * sinA * (s + C * sinS * (cosM + C * cosS * (-1 + 2 * cosM ** 2)));
    if (Math.abs(next - l) < 1e-12) break;
    l = next;
  }
  const u2 = (cos2A * (a * a - b * b)) / (b * b);
  const A = 1 + (u2 / 16384) * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
  const B = (u2 / 1024) * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
  const d = B * sinS * (cosM + (B / 4) * (cosS * (-1 + 2 * cosM ** 2) - (B / 6) * cosM * (-3 + 4 * sinS ** 2) * (-3 + 4 * cosM ** 2)));
  return b * A * (s - d);
}

afterEach(() => vi.unstubAllEnvs());

describe('questions', () => {
  it('shows a layer, and only the part in view', async () => {
    expect((await ask('hospitals')).text).toBe('3 hospitals.');
    const seen = await ask('hospitals in this view');
    expect(seen.text).toBe('2 hospitals in this view.');
    expect(names(seen).sort()).toEqual(['City Hospital', 'North Hospital']);
  });

  it('measures distances in metres like a separate ellipsoid formula', async () => {
    const result = await ask('3 nearest hospitals to Rajwada');
    expect(names(result)).toEqual(['City Hospital', 'North Hospital', undefined]);
    for (const f of result.features.filter((x) => x.properties.role === 'result')) {
      const truth = vincenty([75.855, 22.718], f.geometry.coordinates as number[]);
      expect(Math.abs(f.properties.distance! - truth) / truth).toBeLessThan(0.0015);
    }
  });

  it('finds features within a distance, on both sides of the limit', async () => {
    const truth = vincenty([75.86, 22.72], [75.86, 22.73]); // City Hospital to First School, about 1107 m
    expect(truth).toBeGreaterThan(1100);
    expect((await ask('schools within 1115 m of City Hospital')).text).toBe('1 school within 1.1 km of City Hospital.');
    expect((await ask('schools within 1100 m of City Hospital')).text).toBe('0 schools within 1.1 km of City Hospital.');
    expect(names(await ask('hospitals within 600 m of the stations'))).toEqual([]);
    expect(names(await ask('hospitals within 1 km of City Hospital'))).toEqual([]); // not itself
  });

  it('buffers in metres, not degrees', async () => {
    const result = await ask('buffer Rajwada by 1 km');
    const ring = (result.features[0].geometry.coordinates as number[][][])[0];
    for (const point of ring) expect(vincenty([75.855, 22.718], point)).toBeCloseTo(1000, -1);
    expect(result.text).toBe('Buffer of 1 km around Rajwada: 3.1 km².');
    // Lake of about 1027 x 1107 m plus 100 m on every side.
    expect((await ask('buffer Square Lake by 100 m')).text).toMatch(/: 1\.6 km²\.$/);
  });

  it('pairs each school with its nearest hospital', async () => {
    const result = await ask('nearest hospital to each school');
    expect(result.features.filter((f) => f.properties.role === 'link')).toHaveLength(2);
    expect(names(result)).toEqual(['City Hospital']);
    expect(result.text).toMatch(/^Nearest hospital to each of 2 schools: /);
  });

  it('measures to the shore of a lake, and uses the chosen point', async () => {
    const result = await answer({ ...base, message: 'nearest lake', here: [75.82, 22.705] });
    expect(result.features.find((f) => f.properties.role === 'result')!.properties.distance).toBeCloseTo(
      vincenty([75.82, 22.705], [75.81, 22.705]), -1);
  });

  it('uses every piece of a place, and counts it once', async () => {
    const result = await ask('nearest hospital to Twin Lake');
    expect(result.text).toContain('Twin Lake (2 places with this name)');
    expect(result.features.filter((f) => f.properties.role === 'link')).toHaveLength(1);
    // The nearest shore belongs to the western piece.
    expect(result.features.find((f) => f.properties.role === 'result')!.properties.distance).toBeCloseTo(
      vincenty([75.9, 22.66], [75.86, 22.72]), -2);
    expect((await ask('lakes within 5 km of Twin Lake')).text).toMatch(/^0 lakes/);
  });

  it('forgives small spelling mistakes in names', async () => {
    expect((await ask('buffer rajwda by 1 km')).text).toContain('Rajwada');
    await expect(ask('buffer Atlantis by 1 km')).rejects.toThrow('I don\'t know a place called "Atlantis"');
  });
});

describe('safety', () => {
  it('treats text as data, never as SQL', async () => {
    expect((await ask(`buffer O'Brien "Gate"; DROP TABLE features by 1 km`)).text).toContain("O'Brien");
    await expect(ask(`buffer x'); DROP TABLE features; -- by 1 km`)).rejects.toThrow("I don't know");
    const count = await (await database()).runAndReadAll('SELECT count(*) FROM features');
    expect(Number(count.getRows()[0][0])).toBe(11);
  });

  const post = (body: string) => POST(new Request('http://x/api/query', { method: 'POST', body }));

  it('answers bad requests with a clear status', async () => {
    expect((await post('{')).status).toBe(400);
    expect((await post(JSON.stringify({ message: 'x'.repeat(301), ...base }))).status).toBe(422);
    expect((await post(JSON.stringify({ message: 'hospitals', here: [999, 0], view: base.view }))).status).toBe(422);
    const unknown = await post(JSON.stringify({ message: 'sing a song', ...base }));
    expect(unknown.status).toBe(422);
    expect((await unknown.json()).error).toContain('Try "hospitals within');
    const good = await post(JSON.stringify({ message: 'lakes', ...base }));
    expect([good.status, (await good.json()).by]).toEqual([200, 'rules']);
  });

  it('asks the model only when the rules fail, and hides its errors', async () => {
    vi.stubEnv('LLM_BASE_URL', 'http://model/v1');
    vi.stubEnv('LLM_MODEL', 'm');
    const call = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json({ choices: [{ message: { content: '{"op":"nearest","layer":"hospitals","target":{"type":"here"}}' } }] }));
    await ask('hospitals');
    expect(call).not.toHaveBeenCalled();
    const result = await ask('I am hurt, where should I go?');
    expect([result.by, names(result)[0]]).toEqual(['model', 'City Hospital']);
    call.mockRejectedValue(new Error('secret address'));
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failed = await post(JSON.stringify({ message: 'tell me something', ...base }));
    expect([failed.status, await failed.text()]).toEqual([500, '{"error":"Something went wrong on the server."}']);
    quiet.mockRestore();
    call.mockRestore();
  });
});

it('writes distances for people', () => {
  expect([readable(480.4), readable(1000), readable(1549), readable(12_400)]).toEqual(['480 m', '1 km', '1.5 km', '12 km']);
});
