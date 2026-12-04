import { fileURLToPath } from 'node:url';
import product from '../../vite.config.ts';

export default { ...product, root: fileURLToPath(new URL('./', import.meta.url)), build: { ...product.build, outDir: 'dist', rolldownOptions: {} } };
