import StatSkeleton from "@/components/skeletons/shared/StatSkeleton";

/** The six stat cards of the dashboard summary grid while usage loads. */
export default function StatsGridSkeleton() {
  return (
    <>
      {Array.from({ length: 6 }).map((_, i) => (
        <StatSkeleton key={i} />
      ))}
    </>
  );
}
