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

// After a cutover the edge can briefly return the previous revision header
// for an unchanged file. Re-read only exact bytes, never re-publish on a GET.
export async function verifyLiveFile({path,original,marker,commit,read,checkMain,
  wait=ms=>new Promise(done=>setTimeout(done,ms))}) {
  for (let attempt=0;;attempt++) {
    const response=await read(attempt);
    const actual=Buffer.from(await response.arrayBuffer());
    const sameCommit=response.headers.get('x-wasd-commit')===commit;
    if (response.ok && sameCommit && matchesFile(path,original,actual)) return;
    if (!attempt && response.ok && !sameCommit && actual.equals(original)) {
      console.log('Rechecking revision of unchanged file '+path+' after 5s.');
      await wait(5000);
      await checkMain();
      continue;
    }
    const offset=actual.findIndex((byte,i)=>original[i]!==byte);
    const detail={status:response.status,size:actual.length,expected:original.length,offset,
      sameCommit,hasMarker:actual.includes(marker),edgeScript:actual.includes('/cdn-cgi/challenge-platform/')};
    throw Error('Live file verification failed for '+path+' '+JSON.stringify(detail));
  }
}
