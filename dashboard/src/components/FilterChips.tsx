interface FilterChipsProps {
  options: { id: string; label: string }[];
  selected: Set<string>;
  onToggle: (id: string) => void;
}

export function FilterChips({ options, selected, onToggle }: FilterChipsProps) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((opt) => {
        const isActive = selected.has(opt.id);
        return (
          <button
            key={opt.id}
            onClick={() => {
              onToggle(opt.id);
            }}
            className={`rounded-full px-3 py-1 text-xs transition-colors ${
              isActive ? 'bg-accent text-white' : 'bg-surface-lighter text-text-muted hover:text-text'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
