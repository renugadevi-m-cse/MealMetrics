import React from 'react';

interface MetricCardProps {
  label: string;
  value: string | number;
  detail?: string;
  tone?: 'default' | 'teal' | 'forest' | 'orange' | 'crimson' | 'cyan' | 'amber' | 'emerald';
}

export const MetricCard: React.FC<MetricCardProps> = ({
  label,
  value,
  detail,
  tone = 'default',
}) => {
  const valueToneClass = {
    default: 'text-[#1C2A22]',
    teal: 'text-[#0F766E]',
    cyan: 'text-[#0F766E]',
    forest: 'text-[#15803D]',
    emerald: 'text-[#15803D]',
    orange: 'text-[#C2410C]',
    amber: 'text-[#C2410C]',
    crimson: 'text-[#DC2626]',
  }[tone];

  return (
    <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 transition-colors hover:border-[#D5CEC0]">
      <div className="text-xs font-medium text-[#5A6B61]">{label}</div>
      <div className={`mt-2 font-mono text-2xl font-semibold tabular-nums tracking-tight ${valueToneClass}`}>
        {value}
      </div>
      {detail && <div className="mt-1.5 text-xs text-[#6B7B72]">{detail}</div>}
    </div>
  );
};
