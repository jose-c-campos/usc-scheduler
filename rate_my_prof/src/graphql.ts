/* GraphQL query strings *exactly* as the website fires them */

// `school` is the gate's school check (RMP_FIX_HANDOFF.md §3.1): a hit counts only if its own school is USC's.
// `department` is stored for spot checks only, never as evidence.
export const SEARCH_TEACHERS = /* GraphQL */ `
    query SearchTeachers($query: TeacherSearchQuery!, $first: Int!) {
        newSearch {
            teachers(query: $query, first: $first) {
                edges {
                    node {
                        id
                        firstName
                        lastName
                        department
                        school {
                            id
                            name
                        }
                        avgRating
                        numRatings
                    }
                }
            }
        }
    }
`;

export const TEACHER_RATINGS_PAGE = /* GraphQL */ `
  query TeacherRatings($id: ID!, $first: Int!, $after: String) {
    node(id: $id) {
      ... on Teacher {
        avgRating
        numRatings
        avgDifficulty
        wouldTakeAgainPercent
        ratings(first: $first, after: $after) {
            pageInfo { hasNextPage endCursor }
            edges {
                node {
                    id
                    class
                    date
                    comment
                    qualityRating
                    difficultyRating
                    wouldTakeAgain
                }
            }
        }
      }
    }
  }
`;
