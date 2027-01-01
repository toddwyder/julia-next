// Pressing the toolbar button reads the page in the open tab, as the browser shows it, and opens
// Julia to take it. Chrome lets the extension see that one tab, and only once it is pressed.
// `read-page.js` is written by scripts/pack-extension.ts, which also fills in Julia's address.
const JULIA = 'JULIA_ADDRESS';

chrome.action.onClicked.addListener(async tab => {
  if (!/^https?:/.test(tab.url ?? '')) return say(tab.id, 'This is not a web page Julia can read.');
  let page = { url: tab.url };
  try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['read-page.js'] });
    if (result) page = result;
  } catch (error) {
    // Chrome keeps extensions off a few pages. Julia opens all the same, and says that no page came.
    console.error(error);
  }
  const key = crypto.randomUUID();
  // A page too big to hold here still has its recipe data. Without either, Julia says that no page came.
  await chrome.storage.session.set({ [key]: page })
    .catch(() => chrome.storage.session.set({ [key]: { ...page, html: undefined } }))
    .catch(console.error);
  await chrome.tabs.create({ url: `${JULIA}/recipes/import#clip=${encodeURIComponent(page.url)}&sent=${key}`, index: tab.index + 1 });
});

async function say(tabId, words) {
  await chrome.action.setBadgeText({ tabId, text: '!' });
  await chrome.action.setTitle({ tabId, title: words });
}

// Only julia.js can ask, since no other page has a script of this extension's in it to ask with.
chrome.runtime.onMessage.addListener(({ take }, _sender, answer) => {
  chrome.storage.session.get(take).then(held => {
    answer(held[take] ?? null);
    return chrome.storage.session.remove(take);
  });
  return true;
});
