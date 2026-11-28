import type { Request, Response } from 'express';
import { UserPreferences } from '../models/index.js';
import { currentUser } from '../middleware/auth.js';
import { getOrCreatePreferences } from '../services/userContext.js';
import { computeNextRun } from '../services/scheduler.js';
import { rescoreAllForUser } from '../services/searchService.js';
import { canonicalSkill } from '../services/skills.js';
import { uniq } from '../utils/text.js';
import { activeSourceKeys } from '../integrations/sources/index.js';

export async function getPreferences(req: Request, res: Response) {
  const prefs = (await getOrCreatePreferences(currentUser(req).oid)).toObject();
  // A saved selection may name sources that were removed; show only the ones that still exist.
  res.json({ preferences: { ...prefs, sources: activeSourceKeys(prefs.sources) } });
}

export async function savePreferences(req: Request, res: Response) {
  const u = currentUser(req);
  const body = req.body as Record<string, any>;
  const schedule = body.schedule as { enabled: boolean; frequency: 'daily' | 'weekly'; hour: number; dayOfWeek: number };
  const update = {
    ...body,
    roles: uniq((body.roles as string[]).map((r) => r.trim()).filter(Boolean)),
    requiredSkills: uniq((body.requiredSkills as string[]).map(canonicalSkill).filter(Boolean)),
    excludedKeywords: uniq((body.excludedKeywords as string[]).map((k) => k.trim()).filter(Boolean)),
    startDate: body.startDate ? new Date(body.startDate) : null,
    schedule: { ...schedule, nextRunAt: schedule.enabled ? computeNextRun(schedule) : null },
  };
  const prefs = await UserPreferences.findOneAndUpdate({ user: u.oid }, { $set: update }, { returnDocument: 'after', upsert: true, runValidators: true });
  const rescored = await rescoreAllForUser(u.oid);
  res.json({ preferences: prefs.toObject(), rescored });
}
