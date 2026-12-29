import { z } from 'zod';

export const LAYERS = ['hospitals', 'schools', 'stations', 'lakes', 'landmarks'] as const;
export type Layer = (typeof LAYERS)[number];

export const MAX_DISTANCE_M = 50_000;

const layer = z.enum(LAYERS);
const distance = z.number().positive().max(MAX_DISTANCE_M);

/** What a question is about: a named place, a whole layer, or the point chosen on the map. */
export const target = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('place'), name: z.string().trim().min(2).max(100) }),
  z.strictObject({ type: z.literal('layer'), layer }),
  z.strictObject({ type: z.literal('here') }),
]);

/** The only things the app can do. The rules and the language model both have to produce one of these. */
export const operation = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('show'), layer, inView: z.boolean().default(false) }),
  z.strictObject({ op: z.literal('within'), layer, target, distance }),
  z.strictObject({ op: z.literal('buffer'), target, distance }),
  z.strictObject({ op: z.literal('nearest'), layer, target, count: z.number().int().min(1).max(20).default(1) }),
]);

export type Target = z.infer<typeof target>;
export type Operation = z.infer<typeof operation>;

const longitude = z.number().min(-180).max(180);
const latitude = z.number().min(-90).max(90);

export const request = z.strictObject({
  message: z.string().trim().min(1).max(300),
  /** Point chosen on the map, or its centre. */
  here: z.tuple([longitude, latitude]),
  /** Visible part of the map: west, south, east, north. */
  view: z.tuple([longitude, latitude, longitude, latitude]),
});
export type QueryRequest = z.infer<typeof request>;
