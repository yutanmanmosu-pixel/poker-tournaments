// SPEC.md 4章の型を zod で定義する。巡回側（フェーズ3）とサイト側で共有する
import { z } from 'zod';
import { CONFIDENCES, EVENT_KINDS, GAMES, REGIONS, SERIES_STATUSES } from './constants.ts';
import { isCalendarDate } from './dates.ts';

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const dateSchema = z.string().refine(isCalendarDate, { message: '実在する日付を YYYY-MM-DD で書いてください' });
export const timeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, '時刻は HH:MM（24時間）で書いてください');
export const dateTimeSchema = z.iso.datetime({ offset: true });
export const httpUrlSchema = z.url({ protocol: /^https?$/ });
export const currencyCodeSchema = z.string().regex(/^[A-Z]{3}$/, '通貨は ISO 4217 の3文字コードで書いてください');

export const flightSchema = z.strictObject({
  label: z.string().min(1),
  date: dateSchema,
  time: timeSchema.nullable(),
});

export const tournamentEventSchema = z.strictObject({
  id: z.string().min(1),
  eventNo: z.string().min(1).nullable(),
  name: z.string().min(1),
  eventKey: z.string().regex(SLUG, 'eventKey は小文字英数字とハイフンで書いてください'),
  kind: z.enum(EVENT_KINDS),
  game: z.enum(GAMES).nullable(),
  formats: z.array(z.string().min(1)),
  startDate: dateSchema,
  startTime: timeSchema.nullable(),
  flights: z.array(flightSchema),
  buyIn: z.number().nullable(),
  fee: z.number().nullable(),
  currency: currencyCodeSchema,
  guarantee: z.number().nullable(),
  startingStack: z.number().int().positive().nullable(),
  levelMinutes: z.number().int().positive().nullable(),
  sourceUrl: httpUrlSchema,
});

export const venueSchema = z.strictObject({
  name: z.string().min(1),
  city: z.string().min(1),
  cityJa: z.string().min(1).nullable(),
  country: z.string().regex(/^[A-Z]{2}$/, '国は ISO 3166-1 alpha-2（大文字2文字）で書いてください'),
  timezone: z.string().min(1),
});

export const seriesSchema = z.strictObject({
  id: z.string().regex(SLUG, 'id は小文字英数字とハイフンで書いてください'),
  lineage: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*@[a-z0-9]+(?:-[a-z0-9]+)*$/, 'lineage は「名前@都市」の形で書いてください'),
  name: z.string().min(1),
  tour: z.string().min(1).nullable(),
  venue: venueSchema,
  region: z.enum(REGIONS),
  startDate: dateSchema,
  endDate: dateSchema,
  currency: currencyCodeSchema.nullable(),
  status: z.enum(SERIES_STATUSES),
  officialUrl: httpUrlSchema,
  scheduleUrl: httpUrlSchema.nullable(),
  sources: z.array(httpUrlSchema).min(1),
  lastCheckedAt: dateTimeSchema,
  lastChangedAt: dateTimeSchema,
  firstSeenAt: dateTimeSchema,
  confidence: z.enum(CONFIDENCES),
  events: z.array(tournamentEventSchema),
});

export const pastResultSchema = z.strictObject({
  lineage: z.string().min(1),
  year: z.number().int(),
  seriesName: z.string().min(1),
  eventKey: z.string().regex(SLUG),
  eventName: z.string().min(1),
  game: z.string().min(1),
  buyIn: z.number(),
  currency: currencyCodeSchema,
  entries: z.number().int().nullable(),
  prizePool: z.number().nullable(),
  firstPrize: z.number().nullable(),
  sourceUrl: httpUrlSchema,
  retrievedAt: dateTimeSchema,
});

export const fxRatesSchema = z.strictObject({
  date: dateSchema,
  provider: z.string().min(1),
  jpyPerUnit: z.record(currencyCodeSchema, z.number().positive()),
});

export type Flight = z.infer<typeof flightSchema>;
export type TournamentEvent = z.infer<typeof tournamentEventSchema>;
export type Venue = z.infer<typeof venueSchema>;
export type Series = z.infer<typeof seriesSchema>;
export type PastResult = z.infer<typeof pastResultSchema>;
export type FxRates = z.infer<typeof fxRatesSchema>;
