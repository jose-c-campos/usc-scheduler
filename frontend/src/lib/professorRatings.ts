// The professor cards' ratings, shared by the three views that draw them: the
// schedule preview, saved schedules and the generated results. All three read
// /api/professor-ratings. Never a made-up number (claude/RMP_FIX_HANDOFF.md,
// Phase 4, as revised by the user on 2026-12-05): every card lists all four
// bars, and a rating we don't have stays null, so its bar says "No ratings yet"
// ("Ratings unavailable" if the request failed) over an empty bar (ProfessorFrame).
import api from '../services/api';

/** One professor's card. null = we have no such rating. */
export interface ProfessorCard {
  name: string;
  classCodes: string[];
  overallRating: number | null;
  courseRating: number | null;
  difficulty: number | null;
  wouldTakeAgain: number | null;
  ratingsUnavailable?: boolean;
}

/** One professor on one section: a card is drawn for each name, with its course. */
export interface ShownSection {
  name: string;
  classCode: string;
}

/** /api/professor-ratings' value for one name; null = no rating. */
interface ApiRating {
  quality: number | null;
  difficulty: number | null;
  would_take_again: number | null;
  course_quality: number | null;
  course_difficulty: number | null;
}
type RatingsResponse = Record<string, ApiRating | null>;

/** The API's answer for each (professor, course) shown. */
export type RatingsLookup = Map<string, ApiRating | null | 'unavailable'>;
const pairKey = (name: string, classCode: string) => `${name}\u0000${classCode}`;

/** A section's instructor field, one name per professor. A co-taught section
 *  arrives as one string: "A, B" from the API's section list, and `A","B` from
 *  the engine (until the engine ranking job). No single instructor name has a
 *  comma (4,974 USC names checked, 2026-12-05). TBA or blank: no one. */
export const instructorNames = (raw: unknown): string[] =>
  String(raw ?? '')
    .split(',')
    .map(part => part.replace(/^[\s"{}]+|[\s"{}]+$/g, ''))
    .filter(name => name !== '' && name.toLowerCase() !== 'tba');

type ClassLike = { code?: string; classCode?: string; sections?: Array<{ instructor?: unknown }> };

/** Every professor on a schedule's sections, each with the section's course. */
export const shownSections = (classes: unknown): ShownSection[] =>
  (Array.isArray(classes) ? (classes as ClassLike[]) : []).flatMap(cls => {
    const classCode = cls.classCode || cls.code || '';
    return (Array.isArray(cls.sections) ? cls.sections : []).flatMap(sec =>
      instructorNames(sec.instructor).map(name => ({ name, classCode }))
    );
  });

/** Looks up every (professor, course) shown. The API answers once per name and
 *  pairs names with courses by position, so a professor shown with two courses
 *  goes in a second request; usually there's one. A failed request marks its
 *  pairs 'unavailable'. */
export const fetchRatings = async (shown: ShownSection[]): Promise<RatingsLookup> => {
  const requests: Array<Map<string, string>> = [];  // name -> course, each name once
  const asked = new Set<string>();
  for (const { name, classCode } of shown) {
    if (asked.has(pairKey(name, classCode))) continue;
    asked.add(pairKey(name, classCode));
    let request = requests.find(r => !r.has(name));
    if (!request) {
      request = new Map();
      requests.push(request);
    }
    request.set(name, classCode);
  }

  const lookup: RatingsLookup = new Map();
  await Promise.all(requests.map(async request => {
    let response: RatingsResponse | null = null;
    try {
      const { data } = await api.get<unknown>('/api/professor-ratings', {
        params: { professors: [...request.keys()].join(','), courses: [...request.values()].join(',') },
      });
      if (data && typeof data === 'object' && !Array.isArray(data)) response = data as RatingsResponse;
    } catch (error) {
      console.error('Error fetching professor ratings:', error);
    }
    for (const [name, classCode] of request) {
      lookup.set(pairKey(name, classCode), response ? (response[name] ?? null) : 'unavailable');
    }
  }));
  return lookup;
};

const finite = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

// RMP's ratings and difficulty run 1 to 5, so 0 means none.
const rating = (v: unknown): number | null => {
  const n = finite(v);
  return n !== null && n > 0 ? n : null;
};

type Part = 'overallRating' | 'courseRating' | 'difficulty' | 'wouldTakeAgain';
const PARTS: Part[] = ['overallRating', 'courseRating', 'difficulty', 'wouldTakeAgain'];

/** One card per professor, in order of first appearance. A professor on several
 *  sections (a lecture and its lab, or two courses) gets, per bar, the average
 *  of the sections that have that rating. `courseDifficulty`: the Difficulty bar
 *  shows the course's own difficulty when there is one (the generated results
 *  always have; the preview and saved schedules show the overall one). */
export const professorCards = (
  shown: ShownSection[],
  lookup: RatingsLookup,
  { courseDifficulty = false } = {},
): ProfessorCard[] => {
  const cards = new Map<string, {
    classCodes: string[];
    unavailable: boolean;
    sum: Record<Part, number>;
    count: Record<Part, number>;
  }>();

  for (const { name, classCode } of shown) {
    let card = cards.get(name);
    if (!card) {
      const zeros = { overallRating: 0, courseRating: 0, difficulty: 0, wouldTakeAgain: 0 };
      card = { classCodes: [], unavailable: false, sum: { ...zeros }, count: { ...zeros } };
      cards.set(name, card);
    }
    if (classCode && !card.classCodes.includes(classCode)) card.classCodes.push(classCode);

    const r = lookup.get(pairKey(name, classCode));
    if (r === undefined || r === 'unavailable') {
      card.unavailable = true;
      continue;
    }
    if (r === null) continue;  // no rating: every bar says "No ratings yet"
    const values: Record<Part, number | null> = {
      overallRating: rating(r.quality),
      courseRating: rating(r.course_quality),
      difficulty: courseDifficulty ? (rating(r.course_difficulty) ?? rating(r.difficulty)) : rating(r.difficulty),
      wouldTakeAgain: finite(r.would_take_again),  // 0% is a real answer
    };
    for (const part of PARTS) {
      const value = values[part];
      if (value !== null) {
        card.sum[part] += value;
        card.count[part] += 1;
      }
    }
  }

  return [...cards].map(([name, card]) => {
    const average = (part: Part) => (card.count[part] ? card.sum[part] / card.count[part] : null);
    return {
      name,
      classCodes: card.classCodes,
      overallRating: average('overallRating'),
      courseRating: average('courseRating'),
      difficulty: average('difficulty'),
      wouldTakeAgain: average('wouldTakeAgain'),
      ratingsUnavailable: card.unavailable,
    };
  });
};

/** Cards for one schedule: the schedule preview and saved schedules. */
export const fetchProfessorCards = async (shown: ShownSection[]): Promise<ProfessorCard[]> =>
  professorCards(shown, await fetchRatings(shown));
