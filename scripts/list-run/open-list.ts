// Goes after background.js in the packed extension. Opens the list run's page once the extension is
// added, and again when Chrome starts with a run unfinished.
{
  const { runtime, storage, tabs } = (globalThis as any).chrome;
  const open = () => tabs.create({ url: runtime.getURL('list.html') });
  runtime.onInstalled.addListener(({ reason }: { reason: string }) => { if (reason === 'install') open(); });
  runtime.onStartup.addListener(async () => { if ((await storage.local.get('running')).running) open(); });
}
