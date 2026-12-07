// The order of a section dropdown (components/ClassSpot.tsx).

// A section as /api/class-sections/:code sends it (the fields the order reads).
export interface DropdownSection {
  id: string;          // the section number
  professor: string;   // "TBA" when none
  days: string;        // the meeting days joined, e.g. "TueThu"; "" when none
  time: string;        // e.g. "8:00 am - 9:50 am"; "TBA" when none
}

// Moved here unchanged from ClassSpot.tsx: the professor's last name, then the days
// and the time compared as text.
export function compareSections(a: DropdownSection, b: DropdownSection): number {
  // Get last names
  const getLastName = (professor: string) => {
    if (!professor || professor === 'TBA') return 'zzzz'; // Put TBA at the end
    return professor.split(' ').pop() || '';
  };

  const aLastName = getLastName(a.professor);
  const bLastName = getLastName(b.professor);

  // Primary sort: Professor's last name
  if (aLastName !== bLastName) return aLastName.localeCompare(bLastName);

  // If professor is the same or both TBA, sort by day then time
  if (a.days !== b.days) return a.days.localeCompare(b.days);
  return a.time.localeCompare(b.time);
}
