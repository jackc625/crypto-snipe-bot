interface StatCardProps {
  label: string;
  value: string;
  trend?: 'up' | 'down' | 'neutral';
}

export function StatCard({ label, value }: StatCardProps) {
  let valueColor = 'text-text';
  if (value.startsWith('+')) valueColor = 'text-profit';
  else if (value.startsWith('-') && value !== '-.---' && value !== '-.----') valueColor = 'text-loss';

  return (
    <div className="min-w-[200px] rounded-lg border border-border bg-surface-light p-4">
      <p className="text-xs leading-[1.4] text-text-muted">{label}</p>
      <p className={`mt-1 text-[28px] leading-[1.1] font-bold ${valueColor}`}>{value}</p>
    </div>
  );
}
