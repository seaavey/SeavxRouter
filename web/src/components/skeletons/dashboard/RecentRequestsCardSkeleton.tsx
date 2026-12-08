import TableSkeleton from "@/components/skeletons/shared/TableSkeleton";

/** Loading body for the "Permintaan terakhir" dashboard card. */
export default function RecentRequestsCardSkeleton() {
  return <TableSkeleton rows={6} cols={7} />;
}
