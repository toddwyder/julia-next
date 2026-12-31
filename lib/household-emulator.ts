import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, type RulesTestContext } from '@firebase/rules-unit-testing';
import { doc, setDoc, type Firestore } from 'firebase/firestore';

import { startEmulators } from './firebase-emulators.ts';

export type Person = { uid: string; email: string };
export const TODD: Person = { uid: 'todd', email: 'todd@household.test' };
export const KATINA: Person = { uid: 'katina', email: 'katina@household.test' };
export const STRANGER: Person = { uid: 'stranger', email: 'stranger@elsewhere.test' };

// The testing library hands out the compat type for a database the modular calls accept.
const database = (context: RulesTestContext) => context.firestore() as unknown as Firestore;

// Real emulators running the real firestore.rules, with the household list
// holding Todd and Katina. Call clear() between tests and stop() at the end.
export async function householdEmulator() {
  const emulators = await startEmulators();
  const { projectId, ports } = emulators.stack;
  const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
  const env = await initializeTestEnvironment({
    projectId,
    firestore: { host: '127.0.0.1', port: ports.firestore, rules },
  });
  const seed = () => env.withSecurityRulesDisabled(context => setDoc(doc(database(context), 'household', 'members'), { emails: [TODD.email, KATINA.email] }));
  await seed();
  return {
    projectId,
    env: emulators.env,
    as: (person: Person, { verified = true } = {}) => database(env.authenticatedContext(person.uid, { email: person.email, email_verified: verified })),
    signedOut: () => database(env.unauthenticatedContext()),
    async admin<T>(callback: (db: Firestore) => Promise<T>): Promise<T> {
      let result!: T;
      await env.withSecurityRulesDisabled(async context => { result = await callback(database(context)); });
      return result;
    },
    /** Publishes the rules as `change` makes them; an open listener they refuse is ended. */
    async publish(change: (rules: string) => string) {
      const response = await fetch(`http://127.0.0.1:${ports.firestore}/emulator/v1/projects/${projectId}:securityRules`, {
        method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: change(rules) }] } }),
      });
      if (!response.ok) throw new Error(`Firestore answered ${response.status}: ${await response.text()}`);
    },
    async clear() {
      await env.clearFirestore();
      await seed();
    },
    async stop() {
      await env.cleanup();
      await emulators.stop();
    },
  };
}
