import { Version } from '@openfsn/ofstd';
import { configureOfslRuntime, OFSLError } from '@openfsn/ofsl-runtime';

configureOfslRuntime({
  moduleUrls: { foundation: import.meta.resolve('@openfsn/ofstd/wasm') },
});

try {
  const result = await Version.get();
  console.log(result.outVersion.toString());
} catch (error) {
  if (error instanceof OFSLError) {
    console.error(error.module, error.code, error.name, error.message);
  }
  throw error;
}
