// The professor cards' ratings, shared by the three views that draw them: the
// schedule preview and saved schedules (from /api/professor-ratings) and the
// generated results (from the engine). Never a made-up number
// (claude/RMP_FIX_HANDOFF.md, Phase 4): a rating we don't have stays null, and
// the card says so (ProfessorFrame):
//   - no overall rating: "No ratings yet" instead of the bars;
//   - no rating for this course: the Course bar says "No ratings for this course yet";
//   - no would-take-again: that bar is hidden;
//   - the ratings request failed: "Ratings unavailable".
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

/** One section's ratings as a card shows them. null = we have none. */
export interface SectionRatings {
  overall: number | null;
  course: number | null;
  difficulty: number | null;
  wouldTakeAgain: number | null;
}

/** A section a card is drawn for: its instructor and its course. */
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

/** The `ratings` the engine puts on each section of a generated schedule. */
export interface EngineRatings {
  quality?: number;
  difficulty?: number;
  would_take_again?: number;
  course_quality?: number;
  course_difficulty?: number;
}

const NO_RATINGS: SectionRatings = { overall: null, course: null, difficulty: null, wouldTakeAgain: null };

const finite = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

// RMP's ratings and difficulty run 1 to 5, so 0 means none.
const rating = (v: unknown): number | null => {
  const n = finite(v);
  return n !== null && n > 0 ? n : null;
};

/** No instructor yet: no card. */
export const isTba = (name: string) => !name || name.toLowerCase() === 'tba';

/** Co-taught sections arrive as one name, "A, B" (no single instructor name has
 *  a comma). Their cards say "No ratings yet" until the engine ranking job
 *  sends the names apart, and they're never sent to the API: it splits its
 *  list on commas, so a pair would read as two names and shift every later
 *  name's course. */
const isCoTaught = (name: string) => name.includes(',');

// Names go to the API without braces or quotes, as the engine strips them.
const cleanName = (name: string) => name.replace(/[{}"]/g, '').trim();

/** The /api/professor-ratings query: each name once, with the first course it's
 *  shown for (the two lists pair by position). null when there's no one to ask about. */
const ratingsQuery = (shown: ShownSection[]) => {
  const firstCourse = new Map<string, string>();
  for (const { name, classCode } of shown) {
    if (!isCoTaught(name) && !firstCourse.has(name)) firstCourse.set(name, classCode);
  }
  if (firstCourse.size === 0) return null;
  return {
    professors: [...firstCourse.keys()].map(cleanName).join(','),
    courses: [...firstCourse.values()].join(','),
  };
};

const ratingsFromApi = (response: RatingsResponse, name: string): SectionRatings => {
  const r = response[name] ?? response[cleanName(name)];
  if (!r) return NO_RATINGS;
  return {
    overall: rating(r.quality),
    course: rating(r.course_quality),
    difficulty: rating(r.difficulty),
    wouldTakeAgain: finite(r.would_take_again),  // 0% is a real answer here
  };
};

/** A generated schedule's section ratings, from the engine. It sends 0 for a
 *  rating it doesn't have (null comes with the engine ranking job), and RMP's
 *  lowest rating is 1, so 0 means none. Would-take-again is the exception: 0
 *  is a real answer (every review said no), but the engine also sends 0 when no
 *  review answered, so the card hides the bar rather than show a 0% that may
 *  be made up. The Difficulty bar here has always preferred the course's own. */
export const ratingsFromEngine = (r: EngineRatings | undefined): SectionRatings => ({
  overall: rating(r?.quality),
  course: rating(r?.course_quality),
  difficulty: rating(r?.course_difficulty) ?? rating(r?.difficulty),
  wouldTakeAgain: rating(r?.would_take_again),
});

type Part = keyof SectionRatings;
const PARTS: Part[] = ['overall', 'course', 'difficulty', 'wouldTakeAgain'];

/** One card per professor, in order of first appearance. A professor on several
 *  sections (a lecture and its lab, or two courses) gets, for each part, the
 *  average of the sections that have it; a part none of them has stays null. */
export const professorCards = (
  sections: Array<ShownSection & { ratings: SectionRatings | 'unavailable' }>,
): ProfessorCard[] => {
  const cards = new Map<string, {
    classCodes: string[];
    unavailable: boolean;
    sum: Record<Part, number>;
    count: Record<Part, number>;
  }>();

  for (const { name, classCode, ratings } of sections) {
    let card = cards.get(name);
    if (!card) {
      card = {
        classCodes: [],
        unavailable: false,
        sum: { overall: 0, course: 0, difficulty: 0, wouldTakeAgain: 0 },
        count: { overall: 0, course: 0, difficulty: 0, wouldTakeAgain: 0 },
      };
      cards.set(name, card);
    }
    if (classCode && !card.classCodes.includes(classCode)) card.classCodes.push(classCode);

    if (isCoTaught(name)) continue;  // "No ratings yet", even when the request failed
    if (ratings === 'unavailable') {
      card.unavailable = true;
      continue;
    }
    for (const part of PARTS) {
      const value = ratings[part];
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
      overallRating: average('overall'),
      courseRating: average('course'),
      difficulty: average('difficulty'),
      wouldTakeAgain: average('wouldTakeAgain'),
      ratingsUnavailable: card.unavailable,
    };
  });
};

/** Cards for the schedule preview and saved schedules: one /api/professor-ratings
 *  request. If it fails, the cards say "Ratings unavailable". */
export const fetchProfessorCards = async (shown: ShownSection[]): Promise<ProfessorCard[]> => {
  const query = ratingsQuery(shown);
  let response: RatingsResponse | 'unavailable' = {};
  if (query) {
    try {
      const { data } = await api.get<unknown>('/api/professor-ratings', { params: query });
      response = data && typeof data === 'object' && !Array.isArray(data)
        ? (data as RatingsResponse)
        : 'unavailable';
    } catch (error) {
      console.error('Error fetching professor ratings:', error);
      response = 'unavailable';
    }
  }
  return professorCards(shown.map(s => ({
    ...s,
    ratings: response === 'unavailable' ? 'unavailable' : ratingsFromApi(response, s.name),
  })));
};
