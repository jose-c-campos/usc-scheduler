import SkillBar from './SkillBar';
import type { ProfessorCard } from '../lib/professorRatings';

interface ProfessorFrameProps {
  professors: ProfessorCard[];
}

const ProfessorFrame = ({ professors }: ProfessorFrameProps) => {
  return (
    <div className="bg-white/10 rounded-lg p-2 flex flex-col" style={{ minHeight: '450px' }}>
      <h3 className="text-lg font-medium mb-2 text-white">Professors</h3>
      {/* Grid – remove forced flex growth when few professors to avoid stretch */}
      <div className={`grid grid-cols-1 md:grid-cols-2 gap-2 pr-1 pb-1 overflow-y-auto ${professors.length > 2 ? 'flex-1' : ''}`}>
        {professors.map((professor) => {
          // Every card lists all four bars; one with no rating says so over an
          // empty bar, never a made-up number (lib/professorRatings.ts)
          const missingText = professor.ratingsUnavailable ? 'Ratings unavailable' : 'No ratings yet';
          return (
            <div key={professor.name} className="bg-white/5 rounded p-2 h-auto">
              {/* Professor name in bigger font */}
              <div className="font-medium text-base mb-0.5 text-white">
                {professor.name}
              </div>

              {/* Classes taught in smaller font */}
              <div className="text-xs text-white/70 mb-2">
                {professor.classCodes.join(', ')}
              </div>

              {/* Compact skill bars */}
              <div className="space-y-1">
                <SkillBar
                  label="Overall"
                  value={professor.ratingsUnavailable ? null : professor.overallRating}
                  maxValue={5}
                  color="bg-white"
                  missingText={missingText}
                />
                <SkillBar
                  label="Course"
                  value={professor.ratingsUnavailable ? null : professor.courseRating}
                  maxValue={5}
                  color="bg-white"
                  missingText={missingText}
                />
                <SkillBar
                  label="Difficulty"
                  value={professor.ratingsUnavailable ? null : professor.difficulty}
                  maxValue={5}
                  color="bg-white"
                  missingText={missingText}
                />
                <SkillBar
                  label="Would Take"
                  value={professor.ratingsUnavailable ? null : professor.wouldTakeAgain}
                  maxValue={100}
                  color="bg-white"
                  showAsPercentage={true}
                  missingText={missingText}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default ProfessorFrame;
