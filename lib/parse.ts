import { type Layer, operation, type Operation, type Target } from './operations';

const WORDS: [RegExp, Layer][] = [
  [/^(hospitals?|clinics?)$/, 'hospitals'],
  [/^schools?$/, 'schools'],
  [/^((railway|train) )?stations?$/, 'stations'],
  [/^(lakes?|water( bod(y|ies))?|ponds?|reservoirs?)$/, 'lakes'],
  [/^(landmarks?|monuments?|attractions?|places?)$/, 'landmarks'],
];

const DISTANCE = /(\d+(?:\.\d+)?)\s*(km|kms|kilomet(?:er|re)s?|m|met(?:er|re)s?)\b/;
const DEFAULT_NEAR_M = 1000;

function clean(text: string): string {
  return text
    .trim()
    .replace(/^(all|the|every|each|any)\s+(of\s+)?(the\s+)?/i, '')
    .trim();
}

export function layerOf(text: string): Layer | null {
  const word = clean(text).toLowerCase();
  return WORDS.find(([pattern]) => pattern.test(word))?.[1] ?? null;
}

export function metres(text: string): number | null {
  const found = text.toLowerCase().match(DISTANCE);
  return found ? Number(found[1]) * (found[2].startsWith('k') ? 1000 : 1) : null;
}

function targetOf(text: string): Target | null {
  const value = clean(text);
  if (/^(here|me|this (location|point|place)|my location|(this|the) map cent(er|re))$/i.test(value)) return { type: 'here' };
  const layer = layerOf(value);
  if (layer) return { type: 'layer', layer };
  return value.length >= 2 ? { type: 'place', name: value } : null;
}

/** Common commands without a language model. Returns null when the sentence is not understood. */
export function parse(message: string): Operation | null {
  const text = message
    .trim()
    .replace(/[?!.]+$/, '')
    .replace(/\s+/g, ' ')
    .replace(/^(please|can you|could you)\s+/i, '')
    .replace(/^(show( me)?|list|find|display|get|give me|which|what are|where are|how many)\s+/i, '');
  const build = (value: unknown): Operation | null => {
    const result = operation.safeParse(value);
    return result.success ? result.data : null;
  };
  const unit = DISTANCE.source;
  let m: RegExpMatchArray | null;

  // "buffer the lakes by 500 m", "add a buffer of 1 km around Rajwada", "500 m buffer around the lakes"
  if (
    (m = text.match(new RegExp(`^(?:add |create |draw )?(?:an? )?buffer (?!of)(?<t>.+?) (?:by|with|of) ${unit}$`, 'i'))) ||
    (m = text.match(new RegExp(`^(?:add |create |draw )?(?:an? )?buffer of ${unit} (?:around|to|for) (?<t>.+)$`, 'i'))) ||
    (m = text.match(new RegExp(`^(?:add |create |draw )?(?:an? )?${unit} buffer (?:around|of|for) (?<t>.+)$`, 'i')))
  ) {
    return build({ op: 'buffer', target: targetOf(m.groups!.t), distance: metres(text) });
  }

  // "nearest hospital to each school", "3 nearest hospitals to Rajwada", "closest station"
  m = text.match(/^(?:the )?(?:(\d+) )?(?:nearest|closest) (?:(\d+) )?(.+?)(?: (?:to|from|of|for) (.+))?$/i);
  if (m) {
    return build({
      op: 'nearest',
      layer: layerOf(m[3]),
      target: m[4] ? targetOf(m[4]) : { type: 'here' },
      count: Number(m[1] ?? m[2] ?? 1),
    });
  }

  // "hospitals within 5 km of Rajwada", "schools less than 300 m from a lake", "hospitals near the station"
  m = text.match(
    new RegExp(`^(.+?) (?:are )?(?:within|inside|in|less than|closer than) (?:a )?${unit}(?: radius)?(?: (?:of|from|to|around) (?:an? )?(?<t>.+))?$`, 'i'),
  );
  if (m) {
    return build({ op: 'within', layer: layerOf(m[1]), target: targetOf(m.groups!.t ?? 'here'), distance: metres(text) });
  }
  m = text.match(/^(.+?) (?:are )?(?:near|close to|around|next to) (?:an? )?(.+)$/i);
  if (m) return build({ op: 'within', layer: layerOf(m[1]), target: targetOf(m[2]), distance: DEFAULT_NEAR_M });

  // "hospitals", "schools in this view", "hospitals in Indore"
  m = text.match(/^(.+?)(?: (?:are )?(?:there )?(in|on|inside) (?:this |the |current )*(view|map|screen|area))?(?: in indore| are there| there)*$/i);
  if (m) return build({ op: 'show', layer: layerOf(m[1]), inView: Boolean(m[3]) && !/^on$/i.test(m[2]) });
  return null;
}
