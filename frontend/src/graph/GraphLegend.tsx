
export function GraphLegend() {
  return (
    <div className="g-legend" aria-label="Legend">
      <span><svg width="24" height="8" aria-hidden="true"><path d="M1 4H18" stroke="currentColor" strokeWidth="1.6" /><path d="M17 1L23 4L17 7Z" fill="currentColor" /></svg>recorded direction; a dependency points to its prerequisite</span>
      <span><svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4" fill="var(--white)" stroke="currentColor" strokeWidth="2" /></svg>impact travels against the arrow, from the change</span>
    </div>
  );
}
