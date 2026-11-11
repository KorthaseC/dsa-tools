// Local test of the shared dataset-editor log (`npm run start:dev:api`): forwards /api/atlas-editor
// to a dsa-tools-api backend on localhost:3000 and adds the secret, as Caddy does on dev.dsa-tools.de.
// Start the backend with the same secret, e.g. `ATLAS_EDITOR_SECRET=local-dev-secret npm start`.
const secret = process.env.ATLAS_EDITOR_SECRET || 'local-dev-secret';

export default {
  '/api/atlas-editor': {
    target: 'http://localhost:3000',
    changeOrigin: true,
    pathRewrite: { '^/api': '' },
    headers: { 'X-Atlas-Editor': secret },
  },
};
