// useDelayedFlag - `true` after `ms` since mount. Used by page skeletons so
// they do not flash one frame when data is already in the cache.
//
// It is useDelayedBusy held busy forever: the flag only ever turns on, so the
// timer logic lives in one place instead of two near-identical hooks.
import useDelayedBusy from './useDelayedBusy'

export default function useDelayedFlag(ms: number): boolean {
  return useDelayedBusy(true, ms)
}
