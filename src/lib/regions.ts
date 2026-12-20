// 国 → 地域の対応。データの region が国と食い違っていないかの検査に使う。
// 中南米にはメキシコとカリブ海を含め、キプロスとトルコはヨーロッパ、中東とアフリカは「その他」とする
import type { Region } from './constants.ts';

const GROUPS: Record<Region, string> = {
  asia: 'KR TW MO HK CN PH VN KH TH MY SG ID IN NP LK MN LA MM BN KZ UZ',
  europe:
    'GB IE FR ES PT DE AT CH IT MC NL BE LU CZ SK PL HU SI HR BA RS ME MK AL GR BG RO MT CY TR EE LV LT DK NO SE FI IS UA MD GE AM AD LI SM GI',
  north_america: 'US CA',
  oceania: 'AU NZ FJ PG',
  latin_america:
    'MX BS DO PR AW CW JM KN SX PA CR CO BR AR CL PE UY VE EC BO PY GT HN NI SV BZ TT BB LC VG TC KY',
  other: 'AE IL EG ZA MA KE NG QA BH OM JO LB SA TN',
};

const COUNTRY_REGION = new Map<string, Region>(
  (Object.entries(GROUPS) as [Region, string][]).flatMap(([region, codes]) =>
    codes.split(' ').map((code) => [code, region] as [string, Region]),
  ),
);

/** 対応表にある国なら地域を返す。無ければ null（検査しない） */
export function regionOfCountry(country: string): Region | null {
  return COUNTRY_REGION.get(country) ?? null;
}
