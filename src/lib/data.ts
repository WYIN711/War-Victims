import conflictsData from '../data/conflicts.json';
import russiaUkraineData1 from '../data/victims/russia-ukraine-1.json';
import russiaUkraineData2 from '../data/victims/russia-ukraine-2.json';
import russiaUkraineData3 from '../data/victims/russia-ukraine-3.json';
import gazaData from '../data/victims/gaza.json';
import iranData from '../data/victims/iran.json';

export interface Conflict {
  slug: string;
  name: string;
  description: string;
  dateRange: string;
  region: string;
}

export interface Victim {
  id: string;
  name: string;
  nameOriginal: string | null;
  nationality: string;
  identity: 'civilian' | 'military';
  age: number | null;
  gender: 'male' | 'female' | 'other';
  dateOfDeath: string | null;
  location: string;
  photo: string | null;
  source: string;
  conflict: string;
}

const victimsByConflict: Record<string, Victim[]> = {
  'russia-ukraine': [...russiaUkraineData1, ...russiaUkraineData2, ...russiaUkraineData3] as Victim[],
  'gaza': gazaData as Victim[],
  'iran': iranData as Victim[],
};

export function getConflicts(): Conflict[] {
  return conflictsData as Conflict[];
}

export function getVictimsByConflict(slug: string): Victim[] {
  const victims = victimsByConflict[slug] ?? [];
  return [...victims].sort((a, b) => {
    if (!a.dateOfDeath) return 1;
    if (!b.dateOfDeath) return -1;
    return b.dateOfDeath.localeCompare(a.dateOfDeath);
  });
}

export function getAllVictims(): Victim[] {
  return Object.values(victimsByConflict).flat();
}

export function getVictim(id: string): Victim | undefined {
  return getAllVictims().find((v) => v.id === id);
}

export function getVictimCount(slug?: string): number {
  if (slug) return getVictimsByConflict(slug).length;
  return getAllVictims().length;
}
