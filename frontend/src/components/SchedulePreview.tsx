import { useMemo, useState, useEffect } from 'react';
import ScheduleFrame from './ScheduleFrame';
import ProfessorFrame from './ProfessorFrame';
import type { ClassSectionSelection } from './ClassSpot';
import { fetchProfessorCards, shownSections, type ProfessorCard } from '../lib/professorRatings';

interface SchedulePreviewProps {
  classSections: Record<string, any>;
  classSelections: ClassSectionSelection[];
}

// Saving lives in Scheduler.tsx ("Save Schedule" button + SaveScheduleModal).
// This component used to carry a second, unreachable save modal with its own
// hardcoded semester; it was removed in Phase 1 of the automated-scraper work.

const SchedulePreview = ({ classSections, classSelections }: SchedulePreviewProps) => {
  // State to hold professor data after async fetch
  const [professorData, setProfessorData] = useState<ProfessorCard[]>([]);

  // Transform class selections into the format expected by ScheduleFrame
  const scheduleData = useMemo(() => {
    const classes = classSelections
      .filter(cls => cls.classCode && Object.keys(cls.selectedSections).length > 0)
      .map(cls => {
        const sections = [];
        const sectionData = classSections[cls.classCode];
        
        if (!sectionData) return null;
        
        // Add each selected section (lecture, lab, discussion, etc.)
        for (const [type, sectionId] of Object.entries(cls.selectedSections)) {
          if (!sectionId) continue;
          
          // Special handling for different section naming structures
          // Some APIs use 'sections' or 'lecture' for primary sections
          let section = null;
          
          // Try to find the section in the type-specific array
          if (sectionData[type] && Array.isArray(sectionData[type])) {
            section = sectionData[type].find((s: any) => s.id === sectionId);
          }
          
          // If not found and it's a lecture, try the 'sections' array
          if (!section && type === 'lecture' && sectionData.sections && Array.isArray(sectionData.sections)) {
            section = sectionData.sections.find((s: any) => s.id === sectionId);
          }
          
          // If still not found, search all arrays for a section with matching ID
          if (!section) {
            for (const sectionType in sectionData) {
              if (Array.isArray(sectionData[sectionType])) {
                const possibleSection = sectionData[sectionType].find((s: any) => s.id === sectionId);
                if (possibleSection) {
                  section = possibleSection;
                  break;
                }
              }
            }
          }
          
          if (section) {
            // Process the days format to handle combined days like "MonWed"
            let processedDays = section.days || 'TBA';
            
            // Handle common combined day formats
            if (processedDays === 'MonWed') processedDays = 'Mon, Wed';
            if (processedDays === 'TueThu') processedDays = 'Tue, Thu';
            if (processedDays === 'WedFri') processedDays = 'Wed, Fri';
            if (processedDays === 'MonFri') processedDays = 'Mon, Fri';
            
            // If still not separated, try to split by capital letters
            if (!processedDays.includes(',') && !processedDays.includes(' ') && processedDays !== 'TBA') {
              processedDays = processedDays.replace(/([A-Z])/g, ', $1').replace(/^, /, '');
            }
            
            // Process the seats data - it might be in the format "10/20" as a string
            let seatsRegistered = 0;
            let seatsTotal = 0;
            
            if (typeof section.seats_taken === 'number') {
              seatsRegistered = section.seats_taken;
            } else if (section.seats && typeof section.seats === 'string') {
              const parts = section.seats.split('/');
              if (parts.length === 2) {
                seatsRegistered = parseInt(parts[0], 10) || 0;
                seatsTotal = parseInt(parts[1], 10) || 0;
              }
            }
            
            if (typeof section.seats === 'number') {
              seatsTotal = section.seats;
            }
            
            sections.push({
              type: section.type || type,
              days: processedDays,
              time: section.time || 'TBA',
              instructor: section.professor || 'TBA',
              location: section.location || "",
              seats_registered: seatsRegistered,
              seats_total: seatsTotal
            });
          }
        }
        
        
        return sections.length > 0 ? {
          code: cls.classCode,
          sections
        } : null;
      })
      .filter(Boolean) as Array<{
        code: string;
        sections: Array<{
          type: string;
          days: string;
          time: string;
          instructor: string;
          location: string;
          seats_registered: number;
          seats_total: number;
        }>
      }>;
      
    return classes;
  }, [classSections, classSelections]);

  // Fetch professor ratings whenever schedule data changes: a card per
  // professor (co-taught sections give each their own). No rating, or a failed
  // request, shows as such on the card, never as made-up numbers.
  useEffect(() => {
    const shown = shownSections(scheduleData);

    if (shown.length === 0) {
      setProfessorData([]);
      return;
    }
    // Picking sections quickly sends several requests: keep only the latest answer
    let current = true;
    fetchProfessorCards(shown).then(cards => {
      if (current) setProfessorData(cards);
    });
    return () => { current = false; };
  }, [scheduleData]);

  // If no sections are selected, show a message
  if (scheduleData.length === 0) {
    return (
      <div className="mt-10 bg-white/10 rounded-lg p-6 text-center">
        <h3 className="text-xl font-semibold mb-2">Schedule Preview</h3>
        <p className="text-white/70">
          Your schedule will appear here as you select specific sections for your classes.
        </p>
      </div>
    );
  }
  
  return (
    <div className="mt-10">
      <div className="flex justify-between items-center mb-4">
        <h3 className="text-xl font-semibold">Schedule Preview</h3>
      </div>
      
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 rounded-lg p-4">
        {/* Calendar view */}
        <div className="lg:col-span-8">
          <ScheduleFrame classes={scheduleData} />
        </div>
        
        {/* Professor information */}
        <div className="lg:col-span-4">
          {professorData.length > 0 ? (
            <ProfessorFrame professors={professorData} />
          ) : (
            <div className="bg-white/10 rounded-lg p-4 text-center h-full flex items-center justify-center">
              <p className="text-white/70">
                Professor information will appear here when you select sections with assigned instructors.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default SchedulePreview;
