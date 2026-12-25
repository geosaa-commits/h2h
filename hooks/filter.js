// Shared by the plugin and the server: what may be shared, and what is stopped.

export const STACK = [
  'TypeScript', 'JavaScript', 'React', 'Vue', 'Svelte', 'Angular', 'Next.js', 'Node.js', 'Deno', 'Bun',
  'Python', 'Django', 'Flask', 'FastAPI', 'Ruby', 'Rails', 'PHP', 'Laravel', 'Go', 'Rust', 'Java', 'Kotlin',
  'Scala', 'Swift', 'Dart', 'Flutter', 'C', 'C++', 'C#', '.NET', 'Elixir', 'Haskell', 'Clojure', 'R', 'Julia',
  'SQL', 'Postgres', 'MySQL', 'SQLite', 'MongoDB', 'Redis', 'Docker', 'Kubernetes', 'Terraform', 'HTML', 'CSS',
  'Tailwind', 'Shell', 'Lua', 'Zig',
]

/** Keeps only names on the public list, at most three. Anything else is dropped. */
export function cleanStack(value) {
  const words = (Array.isArray(value) ? value : String(value ?? '').split(',')).map((w) => String(w).trim().toLowerCase())
  return STACK.filter((name) => words.includes(name.toLowerCase()))
    .sort((a, b) => words.indexOf(a.toLowerCase()) - words.indexOf(b.toLowerCase()))
    .slice(0, 3)
}

/** A country or city: letters, spaces and simple punctuation only. Empty means hidden. */
export function cleanPlace(value) {
  const place = String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)
  return /^[\p{L}\p{M} .,'’()-]*$/u.test(place) && !risky(place) ? place : ''
}

const RULES = [
  ['a link', /\bhttps?:|\bwww\.|\b[\w-]+\.(com|org|net|io|dev|app|ai|co|ch|de|fr|uk|eu|me|gg|ly|sh|xyz|local|internal)\b/i],
  ['an email address', /\S+@\S+\.\S+/],
  ['a key or password', /\b(sk|pk|ghp|gho|xox[abp]|akia)[-_a-z0-9]{8,}|-----BEGIN|\b(password|passwd|api[ _-]?key|secret|token)\s*(is|=|:)/i],
  ['a long code', /(?=[A-Za-z0-9+/_-]*\d)[A-Za-z0-9+/_-]{20,}/],
  ['a file path', /(^|\s)(~|\.{1,2})?\/[\w.-]+\/[\w./-]+|[a-z]:\\/i],
  ['an IP address', /\b\d{1,3}(\.\d{1,3}){3}\b/],
  ['a phone number', /\+?\d[\d ().-]{8,}\d/],
  ['code', /```|=>|;\s*$|\{\s*\w+\s*[:=]|\b(function|const|import|SELECT)\b.*[({;*]/],
]

/** Names what looks private in a message, or returns ''. A safety net, not a guarantee. */
export function risky(text) {
  const hit = RULES.find(([, rule]) => rule.test(text))
  return hit ? hit[0] : ''
}
