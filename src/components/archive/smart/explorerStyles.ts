// Shared utility strings of the Smart Archive explorer. Tokens only (src/ui tokens): the old scoped dms.css theme no longer exists, so day/night follows the system theme.
export const itemClass = (selected: boolean, drop = false) =>
  `rounded-ui-sm border select-none ${selected ? 'border-ui-brand bg-ui-brand-soft' : 'border-transparent hover:bg-ui-surface-2'} ${drop ? 'outline-2 outline-dashed outline-ui-accent' : ''}`;
/** Column grid of the details view (collapses to name + size on phones). */
export const detailsCols = 'grid-cols-[minmax(160px,3fr)_80px_90px_110px_100px_120px] max-[700px]:grid-cols-[minmax(0,1fr)_84px]';
export const progressTrack = 'h-2 overflow-hidden rounded-full bg-ui-border';
export const progressFill = 'block h-full bg-ui-accent transition-[width] duration-200';
export const watermarkClass = 'pointer-events-none absolute inset-0 flex flex-wrap content-around justify-around overflow-hidden text-xl font-bold opacity-[.14] -rotate-[18deg] scale-125';
