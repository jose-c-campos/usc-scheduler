/* src/rmp.ts --------------------------------------------------------------- */
/* Transport only: RateMyProfessors' GraphQL API. Deciding whether a page is the  */
/* right professor is ingestion/database/rmp_match.py's job (the RMP gate).       */
import fetch from 'cross-fetch';
import { SEARCH_TEACHERS, TEACHER_RATINGS_PAGE } from './graphql.js';

const ENDPOINT = 'https://www.ratemyprofessors.com/graphql';
export const FIRST = 10; // RMP's top 10 results only (the user, 2026-12-05); never paged

let requests = 0;
/** HTTP requests made to RMP by this process so far. */
export function requestsMade(): number {
  return requests;
}

/* --- tiny helper around POSTing GraphQL ---------------------------------- */
async function g<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  requests += 1;
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Referer: 'https://www.ratemyprofessors.com/'   // behaves like browser
    },
    body: JSON.stringify({ query, variables })
  });
  if (!res.ok) throw new Error(`RMP HTTP ${res.status}`);
  const json = await res.json();
  if (json.errors) throw new Error(JSON.stringify(json.errors));
  return json.data as T;
}

export type TeacherHit = {
  id: string;
  firstName: string;
  lastName: string;
  department: string | null;
  school: { id: string; name: string } | null;
  avgRating: number | null;
  numRatings: number;
};

/**
 * Every hit (at most FIRST) RMP returns for `name` searched at one school, in RMP's order.
 * The name is sent exactly as given: no guessed spellings (the user, 2026-12-05).
 */
export async function searchSchool(name: string, schoolId: string): Promise<TeacherHit[]> {
  type TSearch = { newSearch: { teachers: { edges: { node: TeacherHit }[] } } };
  const data = await g<TSearch>(SEARCH_TEACHERS, {
    query: { text: name, schoolID: schoolId },
    first: FIRST
  });
  const edges = data?.newSearch?.teachers?.edges ?? [];
  return edges.slice(0, FIRST).map((e) => e.node);
}

/* ------------------------------------------------------------------------ */
/* pull *all* reviews of one profile, 20 per request ********************** */
/* ------------------------------------------------------------------------ */
export async function getProfessorReviews(teacherId: string) {
  type TPage = {
    node: {
      ratings: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
        edges: { node: any }[];
      };
    };
  };

  const REVIEWS: any[] = [];
  let after: string | null = null;

  while (true) {
    const data: TPage = await g<TPage>(TEACHER_RATINGS_PAGE, {
      id: teacherId,
      first: 20,
      after
    });

    const { pageInfo, edges } = data.node.ratings;
    REVIEWS.push(...edges.map((e: { node: any }) => e.node));

    if (!pageInfo.hasNextPage) break;
    after = pageInfo.endCursor;
  }
  return REVIEWS;
}
