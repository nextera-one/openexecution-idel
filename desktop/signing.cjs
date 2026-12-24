/**
 * Installer signing, driven only by the environment so that no credential ever
 * lives in the repository. docs/releasing.md lists the CI secrets.
 *
 * Without credentials the build still works and produces unsigned candidates.
 * `IDEL_REQUIRE_SIGNING=true` turns a missing credential into a failed build.
 */
const NOTARIZATION = ['APPLE_API_KEY', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER'];
const AZURE = {
  settings: {
    AZURE_SIGNING_ENDPOINT: 'endpoint',
    AZURE_SIGNING_ACCOUNT: 'codeSigningAccountName',
    AZURE_SIGNING_PROFILE: 'certificateProfileName',
    AZURE_SIGNING_PUBLISHER: 'publisherName',
  },
  credentials: ['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET'],
};
const CERTIFICATES = ['CSC_LINK', 'CSC_KEY_PASSWORD', 'WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD'];

/** CI passes absent secrets as empty strings, which electron-builder reads as file paths. */
function dropEmpty(env) {
  for (const name of [...NOTARIZATION, ...Object.keys(AZURE.settings), ...AZURE.credentials, ...CERTIFICATES]) {
    if (env[name] !== undefined && env[name].trim() === '') delete env[name];
  }
}

/** All, or none. A half-configured release must not quietly fall back to unsigned. */
function complete(env, names, purpose) {
  const missing = names.filter(name => !env[name]);
  if (missing.length === names.length) return false;
  if (missing.length > 0) throw new Error(`${purpose} is missing ${missing.join(', ')}`);
  return true;
}

function signingConfig(platform, env = process.env) {
  dropEmpty(env);
  const required = env.IDEL_REQUIRE_SIGNING === 'true';

  if (platform === 'darwin') {
    const notarize = complete(env, NOTARIZATION, 'macOS notarization');
    if (notarize && !env.CSC_LINK) throw new Error('macOS notarization needs a signing certificate in CSC_LINK');
    if (required && !notarize) throw new Error(`A signed macOS release needs CSC_LINK, ${NOTARIZATION.join(', ')}`);
    // An ad-hoc signature carries no identity, but without any signature macOS
    // calls a downloaded Apple Silicon app "damaged" and offers no way to open it.
    const adHoc = !env.CSC_LINK && env.CSC_IDENTITY_AUTO_DISCOVERY === 'false';
    return { forceCodeSigning: required, mac: { notarize, ...(adHoc ? { identity: '-' } : {}) } };
  }

  if (platform === 'win32') {
    const names = [...Object.keys(AZURE.settings), ...AZURE.credentials];
    const azure = complete(env, names, 'Azure signing');
    if (required && !azure && !env.WIN_CSC_LINK) {
      throw new Error(`A signed Windows release needs WIN_CSC_LINK, or ${names.join(', ')}`);
    }
    const azureSignOptions = Object.fromEntries(
      Object.entries(AZURE.settings).map(([name, option]) => [option, env[name]]),
    );
    return { forceCodeSigning: required, win: azure ? { azureSignOptions } : {} };
  }

  return { forceCodeSigning: false };
}

module.exports = { signingConfig };
