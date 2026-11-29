// `ng serve` has no /models of its own: the background removal of the token generator loads its AI
// models from there (see "KI-Modelle selbst hosten" in the README). Forwards to the live site, or to
// MODELS_ORIGIN, e.g. a local static server holding a folder made by `scripts/fetch-cutout-models.mjs`:
// `MODELS_ORIGIN=http://localhost:8090 npm start`.
export default {
  '/models': {
    target: process.env.MODELS_ORIGIN || 'https://dsa-tools.de',
    changeOrigin: true,
  },
};
