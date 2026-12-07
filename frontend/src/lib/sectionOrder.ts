// The order of a section dropdown (components/ClassSpot.tsx): the professor's last name
// (TBA last), then the earliest meeting day in week order, then the start time, then the
// section number. A section without days or a time (online, or not yet scheduled) comes
// after the timed ones.
//
// Days and times arrive from /api/class-sections as text ("TueThu", "8:00 am - 9:50 am").
// Sorting that text listed Friday before Thursday and 10:00 am before 8:00 am
// (claude/SPRINT_HANDOFF.md §8.5 item 3.2).

// A section as /api/class-sections/:code sends it (the fields the order reads).
export interface DropdownSection {
  id: string;          // the section number
  professor: string;   // "TBA" when none
  days: string;        // the meeting days joined, e.g. "TueThu"; "" when none
  time: string;        // e.g. "8:00 am - 9:50 am"; "TBA" when none
}

const WEEK = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const NO_DAY = WEEK.length;    // after every day
const NO_TIME = 24 * 60;       // after every time

const isTba = (professor: string) => !professor || !professor.trim() || professor === 'TBA';

// The last word of the name, as before (a co-taught "A B, C D" sorts by "D").
const lastName = (professor: string) => professor.split(' ').pop() || '';

// The earliest day the section meets, 0 = Monday, whatever order the days are listed in
// ("FriWed" meets Wednesday first).
export function firstDayIndex(days: string): number {
  const text = (days || '').toLowerCase();
  const index = WEEK.findIndex((day) => text.includes(day));
  return index === -1 ? NO_DAY : index;
}

// Minutes after midnight that the section starts ("8:00 am - 9:50 am" → 480).
export function startMinutes(time: string): number {
  const match = /^\s*(\d{1,2}):(\d{2})\s*(am|pm)/i.exec(time || '');
  if (!match) return NO_TIME;
  const hour = (Number(match[1]) % 12) + (match[3].toLowerCase() === 'pm' ? 12 : 0);
  return hour * 60 + Number(match[2]);
}

export function compareSections(a: DropdownSection, b: DropdownSection): number {
  const aTba = isTba(a.professor);
  const bTba = isTba(b.professor);
  if (aTba !== bTba) return aTba ? 1 : -1;
  if (!aTba) {
    const byName = lastName(a.professor).localeCompare(lastName(b.professor));
    if (byName !== 0) return byName;
  }
  return (
    firstDayIndex(a.days) - firstDayIndex(b.days) ||
    startMinutes(a.time) - startMinutes(b.time) ||
    String(a.id).localeCompare(String(b.id), undefined, { numeric: true })
  );
}
