import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { test } from '@e2e-dev/mobile';
import { expect } from 'e2e';

test('a tap ticks one shopping line and a swipe moves another', async ({ app, device, screen }) => {
  let taken = 0;
  const look = async (name: string) => {
    const file = `${process.env.OUT}/${++taken}-${name}`;
    writeFileSync(`${file}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p']));
    writeFileSync(`${file}.tree.txt`, String(await screen.tree()));
  };
  try {
    await app.open();
    await device.openLink('http://localhost:3000/shopping', { app: 'com.android.chrome' });
    await expect(screen.getByText('Nothing on the list yet.')).toBeVisible({ timeout: 90_000 });
    await look('empty-list');
    for (const item of ['Milk', 'Bananas']) {
      await screen.getByPlaceholder('Add an item').fill(item);
      await screen.getByRole('button', 'Add').tap();
      await expect(screen.getByRole('checkbox', item)).toBeVisible();
    }
    await device.dismissKeyboard();
    await expect(screen.getByText(/^produce$/i)).toBeVisible();
    await look('two-lines');

    // The line's words, not its box: the checkbox carries the same name.
    await screen.getByText('Milk').last().tap();
    await expect(screen.getByRole('button', /Undo ticking Milk/)).toBeVisible();
    await look('after-tap');
    await expect(screen.getByText(/^Done \(1\)/)).toBeVisible();
    await look('after-tap-settled');

    const line = (await screen.getByText('Bananas').last().boundingBox())!;
    const y = line.y + line.height / 2;
    await screen.swipe({ from: { x: line.x + 10, y }, to: { x: line.x + 450, y }, duration: 300 });
    await expect(screen.getByText('Move Bananas to')).toBeVisible();
    await look('after-swipe');
    await screen.getByRole('button', 'Bakery').tap();
    await expect(screen.getByText(/^bakery$/i)).toBeVisible();
    await expect(screen.getByText(/^produce$/i)).toBeHidden();
    const heading = (await screen.getByText(/^bakery$/i).boundingBox())!;
    const moved = (await screen.getByText('Bananas').last().boundingBox())!;
    expect(moved.y).toBeGreaterThan(heading.y);
    await look('after-move');
  } catch (error) {
    await look('failure').catch(() => {});
    throw error;
  }
});
