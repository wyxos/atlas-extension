import { loadBuildEnv, runRelease } from '../src/release-core.mjs';
import { buildCatalogArchive, publishCatalogArchive, validateCatalogHost } from './release-catalog.mjs';
import { refreshConfiguredUnpackedExtensions } from './refresh-unpacked-extension.mjs';
import { pushReleasedCommit } from './smart-rebuild/source-publication.mjs';

const root = process.cwd();
const argv = process.argv.slice(2);
const host = loadBuildEnv(root).ATLAS_EXTENSION_CATALOG_SSH;
validateCatalogHost(host);

let version;
if (argv[0] === '--publish-existing') {
  version = argv[1];
  await publishCatalogArchive({ host, root, version });
} else {
  const result = await runRelease({ argv, preparePackage: buildCatalogArchive, root });

  console.log(`Release target: v${result.target.version} (${result.target.source})`);
  console.log(`Built package: ${result.distPath}`);
  for (const output of result.localOutputs) {
    console.log(`Local package: ${output}`);
  }

  ({ version } = result.target);
  try {
    await publishCatalogArchive({ host, root, version });
  } catch (error) {
    throw new Error(`Catalog publication failed. Retry with npm run release -- --publish-existing ${version}.`, {
      cause: error,
    });
  }
}

// The release is already out, so a failed push must not stop the refresh.
if (!await pushReleasedCommit({ name: 'Extension', root, revision: `refs/tags/v${version}`, log: line => console.log(line),
  retry: 'Retry with git push origin main.' })) process.exitCode = 1;
await refreshConfiguredUnpackedExtensions(root);
