import { loadBuildEnv, runRelease } from '../src/release-core.mjs';
import { buildCatalogArchive, publishCatalogArchive, validateCatalogHost } from './release-catalog.mjs';
import { refreshConfiguredUnpackedExtensions } from './refresh-unpacked-extension.mjs';

const root = process.cwd();
const argv = process.argv.slice(2);
const host = loadBuildEnv(root).ATLAS_EXTENSION_CATALOG_SSH;
validateCatalogHost(host);

if (argv[0] === '--publish-existing') {
  await publishCatalogArchive({ host, root, version: argv[1] });
} else {
  const result = await runRelease({ argv, preparePackage: buildCatalogArchive, root });

  console.log(`Release target: v${result.target.version} (${result.target.source})`);
  console.log(`Built package: ${result.distPath}`);
  for (const output of result.localOutputs) {
    console.log(`Local package: ${output}`);
  }

  const { version } = result.target;
  try {
    await publishCatalogArchive({ host, root, version });
  } catch (error) {
    throw new Error(`Catalog publication failed. Retry with npm run release -- --publish-existing ${version}.`, {
      cause: error,
    });
  }
}

await refreshConfiguredUnpackedExtensions(root);
