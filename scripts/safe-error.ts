// What a script that handles keys may print about a failure. An error from a command or a service
// can repeat what it was sent, a key, token or password included, so only the words these scripts
// wrote themselves are printed. Anything else is named by its kind, its safe numbers and the line.
import { basename } from 'node:path';

/** A failure this code worded itself, from nothing but what is safe to print. */
export class Refusal extends Error {}

export function safeMessage(thrown: unknown): string {
  if (thrown instanceof Refusal) return thrown.message;
  const { name, message, stack, status } = (thrown ?? {}) as Error & { status?: unknown };
  // Only the frames after the message, which may itself hold lines that look like frames.
  const frames = typeof stack === 'string' ? stack.slice(stack.indexOf(message) + message.length) : '';
  const at = frames.match(/^ {4}at .*\/scripts\/[\w.-]+:\d+/m)?.[0];
  const kind = /^[A-Za-z]{0,30}Error$/.test(name) ? name : 'error';
  const exit = typeof status === 'number' ? `, exit ${status}` : '';
  return `an unexpected ${kind}${exit}${at ? ` at ${basename(at.split(/[ (]/).at(-1)!)}` : ''}; what it said is not printed`;
}

/** A request Google turned down. Its own words are not repeated: they can quote what was sent. */
export function googleRefusal(url: string, status: number, answer: { error?: { status?: unknown } }): Refusal {
  const code = /^[A-Z_]{1,40}$/.exec(String(answer.error?.status ?? ''))?.[0] ?? '';
  return new Refusal(`${new URL(url).pathname} answered ${status} ${code}`.trim());
}

/** A long-running Google operation that ended in an error: the number of its code and no words. */
export const operationRefusal = (what: string, error: { code?: unknown }) =>
  new Refusal(`${what} (Google's code ${Number(error.code)})`);

/** A command that failed: its first two arguments and the numbers, never its input or what it printed. */
export function commandRefusal(command: string, args: string[], thrown: unknown): Refusal {
  const { status, signal, stderr } = (thrown ?? {}) as { status?: unknown; signal?: unknown; stderr?: unknown };
  const http = /\((4\d\d|5\d\d)\)/.exec(String(stderr))?.[1];
  const exit = typeof status === 'number' ? status : typeof signal === 'string' ? signal : 'none';
  return new Refusal(`${command} ${args.slice(0, 2).join(' ')} failed (exit ${exit}${http ? `, HTTP ${http}` : ''})`);
}

/** What a password sign-in answered. A refusal says the status alone: the answer can repeat the password. */
export function signedIn<Session>(status: number, answer: Session, fix = 'pnpm smoke --setup'): Session {
  if (status !== 200) throw new Refusal(`the test account could not sign in (status ${status}); run: ${fix}`);
  return answer;
}
