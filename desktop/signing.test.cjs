const { test } = require('node:test');
const assert = require('node:assert/strict');
const { signingConfig } = require('./signing.cjs');

const notary = { APPLE_API_KEY: '/tmp/key.p8', APPLE_API_KEY_ID: 'ID', APPLE_API_ISSUER: 'issuer' };
const azure = {
  AZURE_SIGNING_ENDPOINT: 'https://weu.codesigning.azure.net', AZURE_SIGNING_ACCOUNT: 'account',
  AZURE_SIGNING_PROFILE: 'profile', AZURE_SIGNING_PUBLISHER: 'Publisher',
  AZURE_TENANT_ID: 't', AZURE_CLIENT_ID: 'c', AZURE_CLIENT_SECRET: 's',
};

test('builds unsigned candidates when CI has no credentials', () => {
  const env = { CSC_LINK: '', WIN_CSC_LINK: '', APPLE_API_KEY: '', AZURE_TENANT_ID: '', CSC_IDENTITY_AUTO_DISCOVERY: 'false' };
  assert.deepEqual(signingConfig('darwin', env), { forceCodeSigning: false, mac: { notarize: false, identity: '-' } });
  assert.deepEqual(signingConfig('win32', env), { forceCodeSigning: false, win: {} });
  assert.deepEqual(signingConfig('linux', env), { forceCodeSigning: false });
  assert.equal('CSC_LINK' in env, false);
});

test('signs and notarizes when credentials are complete', () => {
  assert.deepEqual(signingConfig('darwin', { CSC_LINK: 'cert', ...notary, IDEL_REQUIRE_SIGNING: 'true' }),
    { forceCodeSigning: true, mac: { notarize: true } });
  assert.deepEqual(signingConfig('win32', { ...azure }).win.azureSignOptions, {
    endpoint: 'https://weu.codesigning.azure.net', codeSigningAccountName: 'account',
    certificateProfileName: 'profile', publisherName: 'Publisher',
  });
  assert.deepEqual(signingConfig('win32', { WIN_CSC_LINK: 'cert', IDEL_REQUIRE_SIGNING: 'true' }), { forceCodeSigning: true, win: {} });
});

test('refuses partial credentials and unsigned builds that must be signed', () => {
  assert.throws(() => signingConfig('darwin', { CSC_LINK: 'cert', APPLE_API_KEY: 'k' }), /missing APPLE_API_KEY_ID, APPLE_API_ISSUER/);
  assert.throws(() => signingConfig('darwin', { ...notary }), /needs a signing certificate/);
  assert.throws(() => signingConfig('win32', { ...azure, AZURE_CLIENT_SECRET: '' }), /missing AZURE_CLIENT_SECRET/);
  for (const platform of ['darwin', 'win32']) {
    assert.throws(() => signingConfig(platform, { IDEL_REQUIRE_SIGNING: 'true' }), /signed .* release needs/);
  }
});
