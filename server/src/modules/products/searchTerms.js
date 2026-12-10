// Full-text search matches whole words, so "phone" misses "smartphone" and "iPhone".
// Each word listed here also searches for its alternatives. PostgreSQL's own synonym
// dictionaries need files installed on the database server, hence a list in code.
const ALSO_SEARCH = {
  phone: ['smartphone', 'iphone'],
  phones: ['smartphone', 'iphone'],
  mobile: ['smartphone', 'iphone'],
};

/** The query as typed, plus one variant per alternative word. */
export function searchVariants(q) {
  // Quotes, exclusions and OR are left alone: widening them would change their meaning.
  if (/["]|(^|\s)-|\sor\s/i.test(q)) return [q];

  const words = q.split(/\s+/);
  const variants = words.flatMap((word, index) => {
    const key = word.toLowerCase();
    const alternatives = Object.hasOwn(ALSO_SEARCH, key) ? ALSO_SEARCH[key] : [];
    return alternatives.map((alternative) => words.with(index, alternative).join(' '));
  });
  return [q, ...variants];
}
