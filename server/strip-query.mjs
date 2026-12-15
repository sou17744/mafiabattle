/** Lets Node import the browser modules that cache-bust with `?v=`. */
export async function resolve(specifier, context, nextResolve) {
  const q = specifier.indexOf('?');
  if (q !== -1) return nextResolve(specifier.slice(0, q), context);
  return nextResolve(specifier, context);
}
