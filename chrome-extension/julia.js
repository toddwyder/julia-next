// Runs on Julia's Import screen. When this tab was opened by the toolbar button, it hands Julia the
// page that was read, once she says she is ready for it, which may be after a sign-in.
const key = new URLSearchParams(location.hash.slice(1)).get('sent');
let page;

if (key) {
  window.addEventListener('message', async event => {
    if (event.source !== window || event.data !== 'julia-ready') return;
    page ??= chrome.runtime.sendMessage({ take: key });
    window.postMessage({ key, page: await page }, location.origin);
  });
}
