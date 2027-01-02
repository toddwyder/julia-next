// The test household's data (lib/test-household.ts), put in and taken out as `pnpm smoke` and the
// goals do it (JUL-547): with the test account's sign-in wherever firestore.rules let it.
import { FIRESTORE_ORIGIN } from '../lib/firebase-project.ts';
import { indexFor, libraryFor, TEST_EMAIL } from '../lib/test-household.ts';
import { entryWrite, writeOf, type Fields, type StoredDocument } from './backup-format.ts';
import { firestoreFields, SEED_RECIPES, SEED_STAPLES } from './smoke-seed.ts';
import { googleRefusal, Refusal } from './safe-error.ts';
import type { testSession } from './test-session.ts';

const RECIPES = libraryFor(TEST_EMAIL).recipes;

/** What `pnpm smoke --setup` writes and no run deletes. */
export const SEED: Record<string, { id: string }[]> = { testRecipes: SEED_RECIPES, testStaples: SEED_STAPLES };

export function testHousehold(call: ReturnType<typeof testSession>['call'], project: string) {
  const DOCUMENTS = `${FIRESTORE_ORIGIN}/v1/projects/${project}/databases/(default)/documents`;

  /** Writes a recipe as it would be stored, under its own id, in the test account's library. */
  async function keepRecipe(token: string, { path, fields }: StoredDocument) {
    const id = path.split('/').at(-1)!;
    // A recipe and its index entry in one commit, as the app writes them (lib/recipe-index.ts).
    const url = `${DOCUMENTS}:commit`;
    const { status, answer } = await call(url, { method: 'POST', token, body: { writes: [
      writeOf(project, { path: `${RECIPES}/${id}`, fields }),
      entryWrite(project, indexFor(RECIPES), [id]),
    ] } });
    if (status !== 200) throw googleRefusal(url, status, answer);
  }

  /** Writes `documents` into `collection`, whatever was there under their ids. */
  async function keep(token: string, collection: string, documents: { id: string }[]) {
    const send = async (url: string, method: string, body: unknown) => {
      const { status, answer } = await call(url, { method, token, body });
      if (status !== 200) throw googleRefusal(url, status, answer);
    };
    // With no field mask a PATCH replaces the whole document, or makes it.
    for (const document of documents) {
      if (collection !== RECIPES) {
        await send(`${DOCUMENTS}/${collection}/${document.id}`, 'PATCH', { fields: firestoreFields(document) });
        continue;
      }
      await keepRecipe(token, { path: `${collection}/${document.id}`, fields: firestoreFields(document) as Fields });
    }
  }

  /** Deletes the test household's data but the seed, signed in as it, so firestore.rules hold this to it too. */
  async function empty(token: string) {
    const { status, answer } = await call(`${DOCUMENTS}/testHousehold/members`, { token });
    const listed = answer.fields?.emails?.arrayValue?.values?.map((value: { stringValue?: string }) => value.stringValue);
    if (status !== 200 || listed?.join() !== TEST_EMAIL) throw new Refusal(`this is not the test household (its list answered ${status}); are the rules deployed?`);
    for (const collection of ['testShopping', 'testStaples', 'testAisles', 'testAisleOrder', 'testRecipes']) {
      let removed = 0;
      for (;;) {
        const page = await call(`${DOCUMENTS}/${collection}?pageSize=300`, { token });
        if (page.status !== 200) throw new Refusal(`reading ${collection} answered ${page.status}; are the rules deployed?`);
        const kept = new Set(SEED[collection]?.map(document => document.id));
        const documents = ((page.answer.documents ?? []) as { name: string }[]).filter(({ name }) => !kept.has(name.split('/').at(-1)!));
        if (!documents.length) break;
        for (const { name } of documents) {
          if (!new RegExp(`^projects/${project}/databases/\\(default\\)/documents/${collection}/[^/]+$`).test(name)) throw new Refusal(`refusing to delete a document that is not in ${collection} of ${project}`);
          const gone = collection === RECIPES
            ? await call(`${DOCUMENTS}:commit`, { method: 'POST', token, body: { writes: [{ delete: name }, entryWrite(project, indexFor(RECIPES), [name.split('/').at(-1)!], { gone: true })] } })
            : await call(`${FIRESTORE_ORIGIN}/v1/${name}`, { method: 'DELETE', token });
          if (gone.status !== 200) throw new Refusal(`deleting from ${collection} answered ${gone.status}`);
          removed += 1;
        }
      }
      console.log(`emptied ${collection}: ${removed} removed`);
    }
  }

  return { keep, keepRecipe, empty };
}
