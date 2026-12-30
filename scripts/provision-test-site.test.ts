import { test } from 'node:test';
import assert from 'node:assert/strict';

import { signInSummary } from './provision-test-site.ts';

test('what is said about sign-in never holds a key, whatever Google answers with', () => {
  const said = JSON.stringify(signInSummary(
    { signIn: { email: { enabled: true }, hashConfig: { signerKey: 'HASH-KEY', saltSeparator: 'SALT' } }, authorizedDomains: ['a.example'], client: { apiKey: 'WEB-KEY' } } as never,
    { defaultSupportedIdpConfigs: [{ name: 'projects/1/defaultSupportedIdpConfigs/google.com', enabled: true, clientId: 'ID', clientSecret: 'SECRET' } as never] },
  ));
  assert.equal(said, '{"google":true,"password":true,"domains":["a.example"]}');
});
