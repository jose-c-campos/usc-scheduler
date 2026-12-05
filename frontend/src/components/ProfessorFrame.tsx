import SkillBar from './SkillBar';
import type { ProfessorCard } from '../lib/professorRatings';

interface ProfessorFrameProps {
  professors: ProfessorCard[];
}

// A line of text where a card's bars, or one bar, would be
const Note = ({ text }: { text: string }) => (
  <p className="text-[11px] text-white/70">{text}</p>
);

const ProfessorFrame = ({ professors }: ProfessorFrameProps) => {
  return (
    <div className="bg-white/10 rounded-lg p-2 flex flex-col" style={{ minHeight: '450px' }}>
      <h3 className="text-lg font-medium mb-2 text-white">Professors</h3>
      {/* Grid – remove forced flex growth when few professors to avoid stretch */}
      <div className={`grid grid-cols-1 md:grid-cols-2 gap-2 pr-1 pb-1 overflow-y-auto ${professors.length > 2 ? 'flex-1' : ''}`}>
        {professors.map((professor) => (
          <div key={professor.name} className="bg-white/5 rounded p-2 h-auto">
            {/* Professor name in bigger font */}
            <div className="font-medium text-base mb-0.5 text-white">
              {professor.name}
            </div>

            {/* Classes taught in smaller font */}
            <div className="text-xs text-white/70 mb-2">
              {professor.classCodes.join(', ')}
            </div>

            {/* Compact skill bars, or why there are none: never a made-up number
                (lib/professorRatings.ts) */}
            {professor.ratingsUnavailable ? (
              <Note text="Ratings unavailable" />
            ) : professor.overallRating === null ? (
              <Note text="No ratings yet" />
            ) : (
              <div className="space-y-1">
                <SkillBar
                  label="Overall"
                  value={professor.overallRating}
                  maxValue={5}
                  color="bg-white"
                />
                {professor.courseRating === null ? (
                  <Note text="No ratings for this course yet" />
                ) : (
                  <SkillBar
                    label="Course"
                    value={professor.courseRating}
                    maxValue={5}
                    color="bg-white"
                  />
                )}
                <SkillBar
                  label="Difficulty"
                  value={professor.difficulty}
                  maxValue={5}
                  color="bg-white"
                />
                {professor.wouldTakeAgain !== null && (
                  <SkillBar
                    label="Would Take"
                    value={professor.wouldTakeAgain}
                    maxValue={100}
                    color="bg-white"
                    showAsPercentage={true}
                  />
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

export default ProfessorFrame;
