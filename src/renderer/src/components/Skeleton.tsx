/** Placeholder rows while a page loads (phone layout): the shape of what's coming, gently shimmering. */
export function ShelfSkeleton({ hero = false }: { hero?: boolean }) {
  return (
    <div aria-label="Loading" className="flex flex-col gap-3">
      {hero && (<div className="mb-4 flex flex-col items-center gap-4 pt-2">
        <div className="skel size-[min(58vw,240px)] rounded-2xl" />
        <div className="skel h-6 w-1/2 rounded-full" />
        <div className="skel h-3.5 w-1/3 rounded-full" />
      </div>)}
      <div className="skel mb-2 h-6 w-40 rounded-full" />
      {Array.from({ length: 7 }, (_, i) => (
        <div key={i} className="flex items-center gap-3" style={{ opacity: 1 - i * 0.11 }}>
          <div className="skel size-11 shrink-0 rounded-lg" />
          <div className="flex-1 space-y-2"><div className="skel h-3.5 w-3/4 rounded-full" /><div className="skel h-3 w-1/2 rounded-full" /></div>
        </div>
      ))}
    </div>
  )
}
