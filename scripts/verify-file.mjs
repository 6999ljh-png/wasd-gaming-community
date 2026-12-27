// Cloudflare may insert a JavaScript detection tag before </body> for some
// clients. Still compare every byte of the original page, including its tail.
// Do not accept a challenge page, arbitrary extra tags, or modified app assets.
export function matchesFile(path, original, actual) {
  if (actual.equals(original)) return true;
  const extra = actual.length - original.length;
  if (!path.endsWith('.html') || extra <= 0 || extra > 4096) return false;
  const end = original.lastIndexOf('</body>');
  if (end < 0 || !actual.subarray(0, end).equals(original.subarray(0, end)) ||
      !actual.subarray(end + extra).equals(original.subarray(end))) return false;
  const tag = actual.subarray(end, end + extra).toString().trim();
  return /^<script>[^<>]+<\/script>$/.test(tag) &&
    tag.includes('window.__CF$cv$params') && tag.includes('/cdn-cgi/challenge-platform/');
}
