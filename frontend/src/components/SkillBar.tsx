import React from 'react';

interface Props {
  label: string;
  value: number | null | undefined;
  maxValue: number;
  color: string;
  showAsPercentage?: boolean;
  /** What a bar with no value says, over an empty bar (the user, 2026-12-05:
   *  bars are never hidden). A rating of 0 counts as none: RMP's run 1 to 5. */
  missingText?: string;
}

const SkillBar = ({ label, value, maxValue, color, showAsPercentage, missingText = 'No ratings yet' }: Props) => {
  const known = typeof value === 'number' && Number.isFinite(value) && (showAsPercentage || value > 0);
  const percent = known ? Math.min(100, (value / maxValue) * 100) : 0;

  return (
    <div className="text-white">
      {/* In a narrow card the missing text moves under the label, whole */}
      <div className="flex flex-wrap justify-between gap-x-2 text-[11px] mb-[2px] text-white">
        <span className="whitespace-nowrap">{label}</span>
        {known ? (
          <span className="whitespace-nowrap">{showAsPercentage ? `${value.toFixed(0)}%` : value.toFixed(1)}</span>
        ) : (
          <span className="ml-auto whitespace-nowrap text-white/70">{missingText}</span>
        )}
      </div>

      <div className="h-[6px] w-full bg-white/20 rounded">
        <div
          style={{ width: `${percent}%` }}
          className={`h-full ${color} rounded`}
        />
      </div>
    </div>
  );
};

export default SkillBar;
