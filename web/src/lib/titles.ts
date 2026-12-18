/** Patent titles are often all capitals. Show them in sentence case, and leave mixed case titles alone. */
export function displayTitle(title: string | undefined | null): string {
  const t = (title ?? "").trim();
  if (!t) return "";
  const letters = t.replace(/[^A-Za-z]/g, "");
  if (!letters || letters !== letters.toUpperCase()) return t;
  const lower = t.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}
