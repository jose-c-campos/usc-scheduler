/* The RMP CLI that ingestion/database/load_profs.py runs. Each call prints one JSON object on stdout:
 *
 *   search --school <id> [--school <id> ...] <name>
 *       {"query": name, "schools": [{"schoolId": id, "hits": [TeacherHit, ...]}, ...], "requests": n}
 *       One request per school, in the order given; at most 10 hits each; the name exactly as given.
 *   reviews <teacherId>
 *       {"id": teacherId, "reviews": [...], "requests": n}
 *
 * Any error prints {"error": message, "requests": n} and exits 1. `requests` counts HTTP requests to RMP.
 * No school list lives here: the gate (rmp_match.py) decides which schools to search.
 */
import { searchSchool, getProfessorReviews, requestsMade } from './rmp.js';

const USAGE =
  'usage: prof_lookup_cli.js search --school <id> [--school <id> ...] <name> | reviews <teacherId>';

async function main(argv: string[]): Promise<object> {
  const [command, ...rest] = argv;
  if (command === 'search') {
    const schools: string[] = [];
    const words: string[] = [];
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === '--school') {
        const id = rest[++i];
        if (!id) throw new Error(USAGE);
        schools.push(id);
      } else {
        words.push(rest[i]);
      }
    }
    const name = words.join(' ').trim();
    if (!name || schools.length === 0) throw new Error(USAGE);
    const results = [];
    for (const schoolId of schools) {
      results.push({ schoolId, hits: await searchSchool(name, schoolId) });
    }
    return { query: name, schools: results, requests: requestsMade() };
  }
  if (command === 'reviews') {
    const [id, ...extra] = rest;
    if (!id || extra.length) throw new Error(USAGE);
    return { id, reviews: await getProfessorReviews(id), requests: requestsMade() };
  }
  throw new Error(USAGE);
}

// exitCode, not process.exit(): on macOS a piped stdout is asynchronous, and exiting early can cut the JSON.
main(process.argv.slice(2)).then(
  (out) => console.log(JSON.stringify(out)),
  (e) => {
    console.log(JSON.stringify({ error: e instanceof Error ? e.message : String(e), requests: requestsMade() }));
    process.exitCode = 1;
  }
);
