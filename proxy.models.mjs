// `ng serve` has no /models and no /atlas-tiles of its own: they live on the server, outside the app
// deploy. The background removal of the token generator loads its AI models from /models (see
// "Self-hosted AI models" in the README), the atlas its Kartenpaket map tiles from /atlas-tiles (see
// "Atlas map tiles"). Forwards both to the live site, or to MODELS_ORIGIN, e.g. a local static server
// holding a `models/` folder made by `scripts/fetch-cutout-models.mjs` and/or an `atlas-tiles/` folder:
// `MODELS_ORIGIN=http://localhost:8090 npm start`.
const server = {
  target: process.env.MODELS_ORIGIN || 'https://dsa-tools.de',
  changeOrigin: true,
};

// One copy per entry: the dev server may adjust the options it is handed.
export default {
  '/models': { ...server },
  '/atlas-tiles': { ...server },
};
