/** Country / region detection from free-text job locations. */

export const EUROPE = [
  'United Kingdom', 'Germany', 'Netherlands', 'France', 'Switzerland', 'Norway', 'Sweden', 'Denmark', 'Finland',
  'Ireland', 'Spain', 'Portugal', 'Italy', 'Poland', 'Austria', 'Belgium', 'Czech Republic', 'Estonia', 'Luxembourg',
  'Greece', 'Romania', 'Hungary', 'Lithuania', 'Latvia', 'Croatia', 'Iceland', 'Bulgaria', 'Slovakia', 'Slovenia',
  'Cyprus', 'Malta', 'Serbia', 'Ukraine',
];

const COUNTRIES: Record<string, string[]> = {
  India: ['india', 'bangalore', 'bengaluru', 'mumbai', 'delhi', 'new delhi', 'ncr', 'gurgaon', 'gurugram', 'noida', 'hyderabad', 'pune', 'chennai', 'kolkata', 'ahmedabad', 'jaipur', 'chandigarh', 'mohali', 'kochi', 'indore', 'coimbatore', 'lucknow', 'bhubaneswar', 'thiruvananthapuram', 'nagpur', 'surat', 'vadodara', 'visakhapatnam', 'ludhiana', 'amritsar',
    // states
    'andhra pradesh', 'assam', 'bihar', 'chhattisgarh', 'goa', 'gujarat', 'haryana', 'himachal pradesh', 'jharkhand', 'karnataka', 'kerala', 'madhya pradesh', 'maharashtra', 'odisha', 'punjab', 'rajasthan', 'tamil nadu', 'telangana', 'uttar pradesh', 'uttarakhand', 'west bengal'],
  'United States': ['united states', 'usa', 'u.s.', 'us only', 'us-only', 'new york', 'san francisco', 'seattle', 'boston', 'austin', 'chicago', 'los angeles', 'atlanta', 'denver', 'miami', 'washington dc', 'silicon valley', 'bay area', 'palo alto', 'mountain view', 'sunnyvale', 'menlo park', 'cambridge, ma',
    // states (not Georgia, which is also a country)
    'alabama', 'alaska', 'arizona', 'arkansas', 'california', 'colorado', 'connecticut', 'delaware', 'florida', 'hawaii', 'idaho', 'illinois', 'indiana', 'iowa', 'kansas', 'kentucky', 'louisiana', 'maine', 'maryland', 'massachusetts', 'michigan', 'minnesota', 'mississippi', 'missouri', 'montana', 'nebraska', 'nevada', 'new hampshire', 'new jersey', 'new mexico', 'north carolina', 'north dakota', 'ohio', 'oklahoma', 'oregon', 'pennsylvania', 'rhode island', 'south carolina', 'south dakota', 'tennessee', 'texas', 'utah', 'vermont', 'virginia', 'washington', 'west virginia', 'wisconsin', 'wyoming'],
  'United Kingdom': ['united kingdom', 'uk', 'england', 'scotland', 'wales', 'london', 'manchester', 'edinburgh', 'bristol', 'birmingham', 'leeds', 'glasgow', 'oxford', 'cambridge, uk'],
  Germany: ['germany', 'deutschland', 'berlin', 'munich', 'münchen', 'hamburg', 'frankfurt', 'cologne', 'köln', 'stuttgart', 'düsseldorf', 'dusseldorf', 'leipzig', 'dresden', 'nuremberg', 'nürnberg', 'karlsruhe', 'heidelberg', 'hannover', 'bonn', 'mannheim'],
  Netherlands: ['netherlands', 'holland', 'amsterdam', 'rotterdam', 'utrecht', 'eindhoven', 'the hague', 'den haag', 'delft', 'groningen'],
  France: ['france', 'paris', 'lyon', 'marseille', 'toulouse', 'nantes', 'lille', 'bordeaux', 'nice', 'grenoble'],
  Switzerland: ['switzerland', 'schweiz', 'suisse', 'zurich', 'zürich', 'geneva', 'genève', 'basel', 'lausanne', 'bern', 'zug', 'lucerne'],
  Norway: ['norway', 'norge', 'oslo', 'bergen', 'trondheim', 'stavanger'],
  Sweden: ['sweden', 'sverige', 'stockholm', 'gothenburg', 'göteborg', 'malmö', 'malmo', 'uppsala'],
  Denmark: ['denmark', 'danmark', 'copenhagen', 'københavn', 'aarhus'],
  Finland: ['finland', 'suomi', 'helsinki', 'espoo', 'tampere'],
  Ireland: ['ireland', 'dublin', 'cork'],
  Spain: ['spain', 'españa', 'madrid', 'barcelona', 'valencia', 'seville', 'malaga'],
  Portugal: ['portugal', 'lisbon', 'lisboa', 'porto'],
  Italy: ['italy', 'italia', 'milan', 'milano', 'rome', 'roma', 'turin', 'torino'],
  Poland: ['poland', 'polska', 'warsaw', 'warszawa', 'krakow', 'kraków', 'wroclaw', 'wrocław', 'gdansk'],
  Austria: ['austria', 'österreich', 'vienna', 'wien', 'graz', 'linz'],
  Belgium: ['belgium', 'brussels', 'bruxelles', 'antwerp', 'ghent'],
  'Czech Republic': ['czech republic', 'czechia', 'prague', 'praha', 'brno'],
  Estonia: ['estonia', 'tallinn'],
  Luxembourg: ['luxembourg'],
  Greece: ['greece', 'athens'],
  Romania: ['romania', 'bucharest', 'cluj'],
  Hungary: ['hungary', 'budapest'],
  Lithuania: ['lithuania', 'vilnius'],
  Latvia: ['latvia', 'riga'],
  Iceland: ['iceland', 'reykjavik'],
  Ukraine: ['ukraine', 'kyiv', 'kiev'],
  Singapore: ['singapore'],
  Canada: ['canada', 'toronto', 'vancouver', 'montreal', 'montréal', 'ottawa', 'calgary', 'waterloo', 'edmonton'],
  Australia: ['australia', 'sydney', 'melbourne', 'brisbane', 'perth'],
  'New Zealand': ['new zealand', 'auckland', 'wellington'],
  'United Arab Emirates': ['united arab emirates', 'uae', 'dubai', 'abu dhabi'],
  Japan: ['japan', 'tokyo', 'osaka'],
  Israel: ['israel', 'tel aviv'],
  Brazil: ['brazil', 'brasil', 'são paulo', 'sao paulo'],
  Mexico: ['mexico', 'méxico', 'mexico city'],
  Philippines: ['philippines', 'manila'],
  Indonesia: ['indonesia', 'jakarta'],
  Malaysia: ['malaysia', 'kuala lumpur'],
  Vietnam: ['vietnam', 'ho chi minh', 'hanoi'],
  'South Africa': ['south africa', 'cape town', 'johannesburg'],
  Nigeria: ['nigeria', 'lagos'],
  Kenya: ['kenya', 'nairobi'],
  Pakistan: ['pakistan', 'karachi', 'lahore'],
  Bangladesh: ['bangladesh', 'dhaka'],
  'Hong Kong': ['hong kong'],
  'South Korea': ['south korea', 'korea', 'seoul'],
  China: ['china', 'beijing', 'shanghai', 'shenzhen'],
  Argentina: ['argentina', 'buenos aires'],
  Colombia: ['colombia', 'bogota', 'bogotá', 'medellin'],
};

const US_STATES = new Set('AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC'.split(' '));
/** Abbreviations that stand alone as a whole location ("SF; NYC"). */
const US_CITY_CODES = /(?:^|[;,/|]\s*)(?:SF|NYC|LA|DC)\s*(?=$|[;,/|])/;
const CA_PROVINCES = new Set('ON BC QC AB MB SK NS NB NL PE'.split(' '));

const COMPILED = Object.entries(COUNTRIES).map(([country, aliases]) => ({
  country,
  re: new RegExp(`(?<![a-zà-ÿ])(?:${aliases.map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![a-zà-ÿ])`, 'i'),
}));

export interface GeoInfo {
  countries: string[];
  regions: string[]; // Europe, EMEA, Americas, APAC, ...
  worldwide: boolean;
  mentionsRemote: boolean;
}

export function parseLocation(text: string | undefined | null): GeoInfo {
  const t = (text ?? '').trim();
  const countries = new Set<string>();
  const regions = new Set<string>();
  if (!t) return { countries: [], regions: [], worldwide: false, mentionsRemote: false };

  for (const { country, re } of COMPILED) if (re.test(t)) countries.add(country);
  // "City, ST" (US) and "City, ON" (Canada)
  for (const m of t.matchAll(/,\s*([A-Z]{2})\b/g)) {
    if (US_STATES.has(m[1])) countries.add('United States');
    else if (CA_PROVINCES.has(m[1])) countries.add('Canada');
  }
  if (/\bUS\b|\bU\.S\.A?\b/.test(t) || US_CITY_CODES.test(t)) countries.add('United States');
  if (/\bnew mexico\b/i.test(t) && !/\bmexico\b/i.test(t.replace(/new mexico/gi, ''))) countries.delete('Mexico');

  const lower = t.toLowerCase();
  if (/\b(europe|european|eu only|\beu\b|eea)\b/.test(lower)) regions.add('Europe');
  if (/\bemea\b/.test(lower)) regions.add('EMEA');
  if (/\b(apac|asia|asia[- ]pacific)\b/.test(lower)) regions.add('APAC');
  if (/\b(americas|north america|latam|latin america|south america)\b/.test(lower)) regions.add('Americas');
  if (/\b(cet|cest|european timezones?|gmt\s*[+-]?\s*[0-2])\b/.test(lower)) regions.add('Europe');
  const worldwide = /\b(worldwide|anywhere|global|globally|world ?wide|all countries|any location)\b/.test(lower);
  const mentionsRemote = /\b(remote|work from home|wfh|telecommute|distributed)\b/.test(lower);
  return { countries: [...countries], regions: [...regions], worldwide, mentionsRemote };
}

/** Does a job open to `regions`/`countries` accept someone based in `country`? */
export function acceptsCountry(country: string, job: { countries: string[]; remoteRegions: string[]; remoteScope: string }): boolean | 'unknown' {
  if (job.remoteScope === 'worldwide') return true;
  if (job.countries.includes(country)) return true;
  const inEurope = EUROPE.includes(country);
  if (inEurope && job.remoteRegions.some((r) => r === 'Europe' || r === 'EMEA')) return true;
  if (country === 'India' && job.remoteRegions.some((r) => r === 'APAC')) return true;
  if (['United States', 'Canada', 'Mexico', 'Brazil'].includes(country) && job.remoteRegions.includes('Americas')) return true;
  if (!job.countries.length && !job.remoteRegions.length) return 'unknown';
  return false;
}

export function countryInEurope(country: string): boolean {
  return EUROPE.includes(country);
}

export const KNOWN_COUNTRIES = Object.keys(COUNTRIES);

const ISO2: Record<string, string> = {
  IN: 'India', US: 'United States', GB: 'United Kingdom', UK: 'United Kingdom', DE: 'Germany', NL: 'Netherlands', FR: 'France',
  CH: 'Switzerland', NO: 'Norway', SE: 'Sweden', DK: 'Denmark', FI: 'Finland', IE: 'Ireland', ES: 'Spain', PT: 'Portugal',
  IT: 'Italy', PL: 'Poland', AT: 'Austria', BE: 'Belgium', SG: 'Singapore', CA: 'Canada', AU: 'Australia', NZ: 'New Zealand',
  AE: 'United Arab Emirates', JP: 'Japan', IL: 'Israel', BR: 'Brazil', MX: 'Mexico', CZ: 'Czech Republic', EE: 'Estonia',
};

/** Expands ISO country codes (schema.org addressCountry) to country names. */
export function countryFromCode(code: string): string {
  const c = code.trim();
  return ISO2[c.toUpperCase()] ?? c;
}
