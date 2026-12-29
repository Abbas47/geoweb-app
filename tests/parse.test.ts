import { describe, expect, it } from 'vitest';
import { askModel, llmSettings } from '@/lib/llm';
import { operation } from '@/lib/operations';
import { metres, parse } from '@/lib/parse';

const place = (name: string) => ({ type: 'place', name });
const layer = (name: string) => ({ type: 'layer', layer: name });
const here = { type: 'here' };

describe('commands', () => {
  it.each([
    ['Show all hospitals', { op: 'show', layer: 'hospitals', inView: false }],
    ['schools', { op: 'show', layer: 'schools', inView: false }],
    ['How many schools are in this view?', { op: 'show', layer: 'schools', inView: true }],
    ['hospitals in Indore', { op: 'show', layer: 'hospitals', inView: false }],
    ['Show the lakes on the map', { op: 'show', layer: 'lakes', inView: false }],
    ['hospitals within 5 km of Rajwada', { op: 'within', layer: 'hospitals', target: place('Rajwada'), distance: 5000 }],
    ['Which schools are less than 300 m from a lake?', { op: 'within', layer: 'schools', target: layer('lakes'), distance: 300 }],
    ['Show all hospitals within 1.5km of this location.', { op: 'within', layer: 'hospitals', target: here, distance: 1500 }],
    ['schools within 2 km', { op: 'within', layer: 'schools', target: here, distance: 2000 }],
    ['hospitals near the railway station', { op: 'within', layer: 'hospitals', target: layer('stations'), distance: 1000 }],
    ['buffer the lakes by 500 m', { op: 'buffer', target: layer('lakes'), distance: 500 }],
    ['Add a buffer of 10 km around Rajwada', { op: 'buffer', target: place('Rajwada'), distance: 10000 }],
    ['500 metre buffer around the lakes', { op: 'buffer', target: layer('lakes'), distance: 500 }],
    ['nearest hospital to each school', { op: 'nearest', layer: 'hospitals', target: layer('schools'), count: 1 }],
    ['3 nearest hospitals to Rajwada', { op: 'nearest', layer: 'hospitals', target: place('Rajwada'), count: 3 }],
    ['Find the 5 closest schools', { op: 'nearest', layer: 'schools', target: here, count: 5 }],
  ])('%s', (text, expected) => expect(parse(text)).toEqual(expected));

  it.each(['hello', 'delete everything', 'hospitals within 900 km of Rajwada', 'buffer the lakes by 0 m',
    'nearest airport to Rajwada', '40 nearest schools', 'what is the weather'])('does not understand: %s',
    (text) => expect(parse(text)).toBeNull());

  it('reads distances', () => {
    expect([metres('2 km'), metres('2.5 kilometres'), metres('300m'), metres('ten km')]).toEqual([2000, 2500, 300, null]);
  });
});

describe('language model', () => {
  const settings = { baseUrl: 'http://model/v1', model: 'm' };
  const reply = (content: string) =>
    (async () => Response.json({ choices: [{ message: { content } }] })) as unknown as typeof fetch;

  it('is off without settings', () => {
    expect(llmSettings({})).toBeNull();
    expect(llmSettings({ LLM_BASE_URL: 'http://localhost:11434/v1/', LLM_MODEL: 'x' })).toEqual({
      baseUrl: 'http://localhost:11434/v1', model: 'x', key: undefined });
  });

  it('accepts only operations of the app', async () => {
    const good = { op: 'buffer', target: layer('lakes'), distance: 500 };
    expect(await askModel('q', settings, reply(`Sure! ${JSON.stringify(good)}`))).toEqual(good);
    for (const bad of ['{"op":"none"}', 'no idea', '{broken', '{"op":"sql","query":"DROP TABLE features"}',
      '{"op":"buffer","target":{"type":"layer","layer":"lakes"},"distance":"1); DROP TABLE features"}',
      '{"op":"show","layer":"lakes","inView":true,"sql":"x"}', '{"op":"show","layer":"users"}']) {
      expect(await askModel('q', settings, reply(bad))).toBeNull();
    }
  });

  it('sends the key only when there is one, and reports a failing server', async () => {
    let headers: Record<string, string> = {};
    const spy = (async (_: string, init: RequestInit) => {
      headers = init.headers as Record<string, string>;
      return new Response('', { status: 401 });
    }) as unknown as typeof fetch;
    await expect(askModel('q', settings, spy)).rejects.toThrow('401');
    expect(headers.Authorization).toBeUndefined();
    await expect(askModel('q', { ...settings, key: 'k' }, spy)).rejects.toThrow();
    expect(headers.Authorization).toBe('Bearer k');
  });

  it('limits distances for every source', () => {
    expect(operation.safeParse({ op: 'buffer', target: here, distance: 50_001 }).success).toBe(false);
  });
});
