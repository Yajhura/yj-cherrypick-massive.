/** Open repository tabs: the roots in tab order and the active one. */
export interface TabsState {
  roots: string[];
  active: string | null;
}

/** Windows paths: case-insensitive, either separator, no trailing separator. */
export function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

export function samePath(a: string | null | undefined, b: string | null | undefined): boolean {
  return a != null && b != null && normalizePath(a) === normalizePath(b);
}

export function findTab(roots: string[], path: string): number {
  return roots.findIndex((r) => samePath(r, path));
}

/** A repo already open only becomes active; a new one is added at the end and activated. */
export function addOrActivate(state: TabsState, root: string): TabsState {
  const i = findTab(state.roots, root);
  if (i >= 0) return { roots: state.roots, active: state.roots[i] };
  return { roots: [...state.roots, root], active: root };
}

/** Closing the active tab activates its right neighbour, else its left one. */
export function closeTab(state: TabsState, root: string): TabsState {
  const i = findTab(state.roots, root);
  if (i < 0) return state;
  const roots = state.roots.filter((_, j) => j !== i);
  if (!samePath(state.active, root)) return { roots, active: state.active };
  return { roots, active: roots[Math.min(i, roots.length - 1)] ?? null };
}

/** The tab after (1) or before (-1) the active one, wrapping around. */
export function cycleTab(state: TabsState, step: 1 | -1): string | null {
  if (state.roots.length === 0) return null;
  const i = Math.max(0, findTab(state.roots, state.active ?? ""));
  return state.roots[(i + step + state.roots.length) % state.roots.length];
}

/** The repos to reopen on startup: saved tabs once each, plus the repo of a running cherry-pick. */
export function restoreOrder(saved: string[], runRepo: string | null): string[] {
  const roots: string[] = [];
  for (const path of runRepo ? [...saved, runRepo] : saved) {
    if (findTab(roots, path) < 0) roots.push(path);
  }
  return roots;
}

/** The first preferred repo that opened, else the first tab. */
export function startActive(opened: string[], preferred: (string | null)[]): string | null {
  for (const path of preferred) {
    const i = path ? findTab(opened, path) : -1;
    if (i >= 0) return opened[i];
  }
  return opened[0] ?? null;
}
