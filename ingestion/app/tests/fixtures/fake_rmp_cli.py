"""A stand-in for rate_my_prof/dist/prof_lookup_cli.js in tests: no network, canned answers.

load_profs.py runs it through the RMP_CLI override, e.g. RMP_CLI="python3 fake_rmp_cli.py". It speaks the same
contract as the real CLI (one JSON object on stdout; {"error": ...} and exit 1 on failure) and reads:
  FAKE_RMP_WORLD  a JSON file: {"search": {name: {school_id: [hit, ...]}}, "reviews": {teacher_id: [review, ...]},
                  "errors": {"search:<name>" or "reviews:<id>": message}}
  FAKE_RMP_LOG    a file it appends each call's argv to, one JSON list per line (so tests see every request)
"""
import json
import os
import sys


def main(argv):
    with open(os.environ["FAKE_RMP_LOG"], "a") as log:
        log.write(json.dumps(argv) + "\n")
    with open(os.environ["FAKE_RMP_WORLD"]) as f:
        world = json.load(f)
    errors = world.get("errors", {})
    command, rest = (argv[0], argv[1:]) if argv else ("", [])
    if command == "search":
        schools, words, i = [], [], 0
        while i < len(rest):
            if rest[i] == "--school":
                schools.append(rest[i + 1])
                i += 2
            else:
                words.append(rest[i])
                i += 1
        name = " ".join(words)
        if f"search:{name}" in errors:
            return {"error": errors[f"search:{name}"], "requests": 1}, 1
        by_school = world.get("search", {}).get(name, {})
        return {"query": name, "requests": len(schools),
                "schools": [{"schoolId": s, "hits": by_school.get(s, [])} for s in schools]}, 0
    if command == "reviews" and len(rest) == 1:
        teacher = rest[0]
        if f"reviews:{teacher}" in errors:
            return {"error": errors[f"reviews:{teacher}"], "requests": 1}, 1
        reviews = world.get("reviews", {}).get(teacher, [])
        return {"id": teacher, "reviews": reviews, "requests": max(1, -(-len(reviews) // 20))}, 0
    return {"error": "usage", "requests": 0}, 1


if __name__ == "__main__":
    out, code = main(sys.argv[1:])
    print(json.dumps(out))
    sys.exit(code)
