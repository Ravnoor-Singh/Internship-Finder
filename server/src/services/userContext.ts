import type { Types } from 'mongoose';
import { Resume, UserPreferences } from '../models/index.js';
import type { MatchPreferences, MatchProfile } from './matchingService.js';

export async function getOrCreatePreferences(userId: Types.ObjectId | string) {
  let prefs = await UserPreferences.findOne({ user: userId });
  if (!prefs) prefs = await UserPreferences.create({ user: userId });
  return prefs;
}

export async function loadMatchContext(userId: Types.ObjectId | string): Promise<{ profile: MatchProfile; prefs: MatchPreferences; raw: Awaited<ReturnType<typeof getOrCreatePreferences>> }> {
  const [resume, prefsDoc] = await Promise.all([Resume.findOne({ user: userId }).lean(), getOrCreatePreferences(userId)]);
  const p = prefsDoc.toObject();
  const profile: MatchProfile = {
    skills: resume?.analysis?.skills ?? [],
    keywords: resume?.analysis?.keywords ?? [],
    yearsOfExperience: resume?.analysis?.yearsOfExperience ?? 0,
  };
  const prefs: MatchPreferences = {
    roles: p.roles ?? [],
    stipend: {
      min: p.stipend?.min ?? 0,
      max: p.stipend?.max ?? 0,
      currency: p.stipend?.currency ?? 'INR',
      paidOnly: Boolean(p.stipend?.paidOnly),
      includeUnpaid: p.stipend?.includeUnpaid ?? true,
      includeUndisclosed: p.stipend?.includeUndisclosed ?? true,
    },
    workModes: (p.workModes ?? []) as string[],
    remoteWorldwide: Boolean(p.remoteWorldwide),
    remoteEligibility: (p.remoteEligibility ?? 'india') as 'india' | 'anywhere',
    homeCountry: p.homeCountry || 'India',
    locations: (p.locations ?? []).map((l) => ({ country: l.country, city: l.city ?? '' })),
    experienceLevels: (p.experienceLevels ?? []) as string[],
    requiredSkills: p.requiredSkills ?? [],
    excludedKeywords: p.excludedKeywords ?? [],
    datePostedWithinDays: p.datePostedWithinDays ?? 30,
    needsVisaSponsorship: Boolean(p.needsVisaSponsorship),
    internshipTypes: (p.internshipTypes ?? []) as string[],
  };
  return { profile, prefs, raw: prefsDoc };
}
