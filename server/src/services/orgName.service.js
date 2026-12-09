import { systemPrisma as db } from '../config/db.js';

// The normalised form of an organisation name, used to stop the same
// organisation being registered twice ("USIU", "Usiu", "U.S.I.U.").
// The 20261209120000_org_dedupe migration backfills nameKey with the
// same rule in SQL (accented letters aside).
export function orgNameKey(name) {
  return String(name || '')
    .normalize('NFKD')
    .replace(/&/g, 'and')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

// Initials of the significant words: "United States International
// University" → "usiu". Lets a search for an acronym find the full name.
const SMALL_WORDS = new Set(['of', 'the', 'and', 'for', 'in', 'at', 'de']);
export function orgAcronym(name) {
  return String(name || '')
    .normalize('NFKD')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !SMALL_WORDS.has(w))
    .map((w) => w[0])
    .join('');
}

// The organisation (not merged away, any status) whose name normalises
// to the same key as `name`, or null. Compared here rather than through
// the nameKey column alone, so rows without a key (seed data, duplicates
// awaiting a merge) count too.
export async function findOrgWithSameName(name) {
  const key = orgNameKey(name);
  if (!key) return null;
  const orgs = await db.organization.findMany({
    where: { mergedIntoId: null },
    select: { id: true, name: true, nameKey: true },
    orderBy: { createdAt: 'asc' },
  });
  const match = orgs.find((o) => o.nameKey === key || orgNameKey(o.name) === key);
  return match ? db.organization.findUnique({ where: { id: match.id } }) : null;
}

// Organisations matching a search: by name, code (slug) or acronym. The
// list of organisations is small (one row per customer), so matching is
// done here rather than in SQL.
//
// It works as a lookup, not a directory: at least 3 characters and a few
// results, and organisations that turned "Show in search" off are left
// out, unless `exactUnlisted` is set and the query is their exact name
// (used while registering, so a hidden organisation is not registered a
// second time).
export const MIN_SEARCH_LENGTH = 3;

export async function searchOrganizations(query, { statuses = ['ACTIVE'], limit = 5, exactUnlisted = false } = {}) {
  const key = orgNameKey(query);
  if (key.length < MIN_SEARCH_LENGTH) return [];
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  const orgs = await db.organization.findMany({
    where: { status: { in: statuses }, mergedIntoId: null },
    select: { id: true, name: true, slug: true, profile: true, status: true, listedInSearch: true },
    orderBy: { name: 'asc' },
    take: 5000,
  });
  const scored = [];
  for (const org of orgs) {
    const nameKey = orgNameKey(org.name);
    if (!org.listedInSearch) {
      if (exactUnlisted && nameKey === key) scored.push({ org, score: 4 });
      continue;
    }
    const acronym = orgAcronym(org.name);
    const lower = org.name.toLowerCase();
    let score = 0;
    if (nameKey === key || org.slug === query.trim().toLowerCase() || acronym === key) score = 3;
    else if (nameKey.startsWith(key) || acronym.startsWith(key)) score = 2;
    else if (nameKey.includes(key) || org.slug.includes(key) || words.every((w) => lower.includes(w))) score = 1;
    if (score) scored.push({ org, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.org.name.localeCompare(b.org.name))
    .slice(0, limit)
    .map(({ org }) => org);
}
