/** Join conditional class names for the local shadcn-style primitives. */
export function cn(...values) {
  return values
    .flat(Infinity)
    .filter((value) => typeof value === 'string' && value.trim().length > 0)
    .join(' ');
}
