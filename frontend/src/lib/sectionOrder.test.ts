// The order of the section dropdowns (components/ClassSpot.tsx; claude/SPRINT_HANDOFF.md
// §8.5 item 3.2): the professor's last name (TBA last), then the earliest meeting day in
// week order, then the start time, then the section number; a section without days or a
// time after the timed ones. Sections as /api/class-sections sends them: Spring 2027's real
// section numbers, days and times, with placeholder instructor names (the engine test
// fixture's where it has the course) that keep the real last names' order.
import { describe, expect, it } from 'vitest';
import { compareSections, firstDayIndex, startMinutes, type DropdownSection } from './sectionOrder';

const section = (id: string, professor: string, days: string, time: string): DropdownSection =>
  ({ id, professor, days, time });

// The dropdown's options, top to bottom.
const dropdownOrder = (sections: DropdownSection[]) =>
  [...sections].sort(compareSections).map((s) => s.id);

describe('the section dropdown order', () => {
  it("lists a professor's sections by start time: CSCI 170's Friday discussions, 8:00 am first", () => {
    // In section-number order, as the API sends them. No instructor assigned yet: TBA.
    const discussions = [
      section('30116', 'TBA', 'Fri', '2:00 pm - 3:50 pm'),
      section('30349', 'TBA', 'Fri', '8:00 am - 9:50 am'),
      section('30373', 'TBA', 'Fri', '10:00 am - 11:50 am'),
      section('30377', 'TBA', 'Fri', '12:00 pm - 1:50 pm'),
    ];
    // Sorting the times as text listed 30373, 30377, 30116, then 30349.
    expect(dropdownOrder(discussions)).toEqual(['30349', '30373', '30377', '30116']);
  });

  it("lists days in week order: BUAD 307's discussions under the Thursday lecture, Thursday first", () => {
    const discussions = [
      section('14838', 'Instructor 11', 'Thu', '3:30 pm - 4:50 pm'),
      section('14840', 'Instructor 11', 'Thu', '5:00 pm - 6:20 pm'),
      section('14842', 'Instructor 11', 'Fri', '10:00 am - 11:20 am'),
      section('14844', 'Instructor 11', 'Fri', '11:30 am - 12:50 pm'),
      section('14846', 'Instructor 11', 'Fri', '1:00 pm - 2:20 pm'),
    ];
    // Sorting the days as text put Friday ("Fri") before Thursday ("Thu").
    expect(dropdownOrder(discussions)).toEqual(['14838', '14840', '14842', '14844', '14846']);
  });

  it("orders all 18 of BUAD 307's discussions: by professor, then day, then time", () => {
    const discussions = [
      section('14802', 'Instructor 08', 'Mon', '4:00 pm - 5:20 pm'),
      section('14804', 'Instructor 08', 'Mon', '5:30 pm - 6:50 pm'),
      section('14806', 'Instructor 08', 'Tue', '3:30 pm - 4:50 pm'),
      section('14808', 'Instructor 08', 'Tue', '5:00 pm - 6:20 pm'),
      section('14814', 'Instructor 09', 'Wed', '4:00 pm - 5:20 pm'),
      section('14816', 'Instructor 09', 'Wed', '5:30 pm - 6:50 pm'),
      section('14818', 'Instructor 09', 'Thu', '3:30 pm - 4:50 pm'),
      section('14820', 'Instructor 09', 'Thu', '5:00 pm - 6:20 pm'),
      section('14828', 'Instructor 10', 'Tue', '3:30 pm - 4:50 pm'),
      section('14829', 'Instructor 10', 'Tue', '5:00 pm - 6:20 pm'),
      section('14830', 'Instructor 10', 'Wed', '8:00 am - 9:20 am'),
      section('14832', 'Instructor 10', 'Wed', '4:00 pm - 5:20 pm'),
      section('14834', 'Instructor 10', 'Wed', '5:30 pm - 6:50 pm'),
      section('14838', 'Instructor 11', 'Thu', '3:30 pm - 4:50 pm'),
      section('14840', 'Instructor 11', 'Thu', '5:00 pm - 6:20 pm'),
      section('14842', 'Instructor 11', 'Fri', '10:00 am - 11:20 am'),
      section('14844', 'Instructor 11', 'Fri', '11:30 am - 12:50 pm'),
      section('14846', 'Instructor 11', 'Fri', '1:00 pm - 2:20 pm'),
    ];
    // Here week and time order is also section-number order. Fed in reverse, so the
    // sort does the work.
    expect(dropdownOrder([...discussions].reverse())).toEqual(discussions.map((s) => s.id));
  });

  it('starts a section on its earliest day of the week, whatever order its days are listed in', () => {
    // Made up: the term's one "FriWed" section (ARCH 480's 11268, listed Friday first)
    // meets on Wednesday first, so it goes between a Tuesday and a Thursday section.
    const sections = [
      section('1', 'Instructor 01', 'FriWed', '12:00 pm - 12:50 pm'),
      section('2', 'Instructor 01', 'Thu', '9:00 am - 9:50 am'),
      section('3', 'Instructor 01', 'TueThu', '9:00 am - 9:50 am'),
    ];
    expect(dropdownOrder(sections)).toEqual(['3', '1', '2']);
  });

  it("lists a professor's sections without days or a time after their timed ones: PSYC 591's lectures", () => {
    // Online or not yet scheduled: no days (""), time "TBA".
    const lectures = [
      section('52762', 'Instructor 61', 'Mon', '2:00 pm - 4:50 pm'),
      section('52768', 'Instructor 61', '', 'TBA'),
      section('52769', 'Instructor 60', '', 'TBA'),
    ];
    // Text order put the blank days first: 52769, 52768, then 52762.
    expect(dropdownOrder(lectures)).toEqual(['52769', '52762', '52768']);
  });

  it('breaks a tie by section number: ACAD 406, two lectures at the same day and time', () => {
    const lectures = [
      section('10259', 'Instructor 62', 'Wed', '4:00 pm - 5:50 pm'),
      section('10256', 'Instructor 62', 'Wed', '4:00 pm - 5:50 pm'),
    ];
    expect(dropdownOrder(lectures)).toEqual(['10256', '10259']);
  });

  it("lists TBA after every named professor (as before): CORE 103's lectures", () => {
    const lectures = [
      section('63513', 'TBA', 'TueThu', '2:00 pm - 3:20 pm'),
      section('63516', 'Instructor 22', 'MonWed', '3:30 pm - 4:50 pm'),
    ];
    expect(dropdownOrder(lectures)).toEqual(['63516', '63513']);
  });

  it('orders professors by last name (as before): a co-taught section by its last name listed', () => {
    const lectures = [
      section('3', 'Ann Zeller', 'Mon', '9:00 am - 9:50 am'),
      section('2', 'Bo Young, Cy Adams', 'Mon', '9:00 am - 9:50 am'),
      section('1', 'Di Moreno', 'Mon', '9:00 am - 9:50 am'),
    ];
    // Adams (the co-taught pair's last name), Moreno, Zeller.
    expect(dropdownOrder(lectures)).toEqual(['2', '1', '3']);
  });
});

describe('reading the days and the time', () => {
  it.each([
    ['Mon', 0], ['TueThu', 1], ['FriWed', 2], ['MonWedFri', 0], ['Sat', 5], ['SatSun', 5], ['Sun', 6],
    ['', 7], ['TBA', 7],
  ])('the earliest day of "%s" is %i (0 = Monday, 7 = none)', (days, index) => {
    expect(firstDayIndex(days)).toBe(index);
  });

  it.each([
    ['8:00 am - 9:50 am', 8 * 60],
    ['10:00 am - 11:50 am', 10 * 60],
    ['12:00 pm - 1:50 pm', 12 * 60],        // noon
    ['12:30 am - 1:00 am', 30],             // just after midnight
    ['1:00 pm - 2:20 pm', 13 * 60],
    ['11:59 pm - 12:30 am', 23 * 60 + 59],
  ])('"%s" starts %i minutes after midnight', (time, minutes) => {
    expect(startMinutes(time)).toBe(minutes);
  });

  it('puts a time it can\'t read ("TBA", empty) after every real time', () => {
    expect(startMinutes('TBA')).toBeGreaterThan(startMinutes('11:59 pm - 12:30 am'));
    expect(startMinutes('')).toBe(startMinutes('TBA'));
  });
});
