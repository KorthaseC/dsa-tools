# dsa-tools

This project was generated with [Angular CLI](https://github.com/angular/angular-cli) version 17.2.2.

## Development server

Run `ng serve` for a dev server. Navigate to `http://localhost:4200/`. The application will automatically reload if you change any of the source files.

## Code scaffolding

Run `ng generate component component-name` to generate a new component. You can also use `ng generate directive|pipe|service|class|guard|interface|enum|module`.

## Build

Run `ng build` to build the project. The build artifacts will be stored in the `dist/` directory.

## Running unit tests

Run `ng test` to execute the unit tests via [Karma](https://karma-runner.github.io).

## Running end-to-end tests

Run `ng e2e` to execute the end-to-end tests via a platform of your choice. To use this command, you need to first add a package that implements end-to-end testing capabilities.

## Further help

To get more help on the Angular CLI use `ng help` or go check out the [Angular CLI Overview and Command Reference](https://angular.io/cli) page.

## Build electron

Run `npm run electron` to start local elctron app
Run `npm run dist` to build a Setup exe for the electron app

## Atlas dataset editor (dev build only)

The Kartenpaket dataset (`src/assets/atlas/kartenpaket/dataset.json` + `meta.json`) is corrected in a
small editor at `/atlas/editor`. It exists only in the dev build; the production build contains no
editor code. The app loads both files at runtime, so a corrected dataset goes live by swapping the two
files — no app build needed.

### Running it

- `npm run start:dev` — editor locally; the change log stays in this browser.
- With the shared log: start the backend ([dsa-tools-api](../dsa-tools-api)) with
  `ATLAS_EDITOR_SECRET=local-dev-secret npm start`, then `npm run start:dev:api` (the proxy in
  `proxy.atlas-editor.mjs` forwards `/api/atlas-editor` to `localhost:3000` and adds the secret).
- `npm run build:dev` → `dist/dsa-tools-dev` (separate folder, so it cannot be uploaded to live by mistake).

### dev

- Backend env: `ATLAS_EDITOR_SECRET` (long random value) and `ATLAS_EDITOR_DATA` (a writable folder
  outside the deployed backend folder, e.g. `/var/lib/dsa-tools/atlas-editor`; the log files
  `rev-<N>.jsonl` live there). Without the secret the editor API is off.
- Caddy, dev site, before `import angular_static`:

  ```
  handle /api/atlas-editor/* {
      uri strip_prefix /api
      reverse_proxy localhost:3000 {
          header_up X-Atlas-Editor {env.ATLAS_EDITOR_SECRET}
      }
  }
  ```

  and in the `api.dsa-tools.de` site's `reverse_proxy`: `header_up -X-Atlas-Editor`.

- The editor's sidebar shows "Gemeinsam" (green dot) when the shared log answers.

### Releasing a corrected dataset

1. Ask everyone to stop editing. Changes made after the export are not in the file.
2. In the editor, export `dataset.json` and `meta.json`. With changes, the export raises `revision` by one.
3. Copy both files into `src/assets/atlas/kartenpaket/` and commit them. Otherwise the next regular
   production deploy brings back the old files.
4. Upload both files to `assets/atlas/kartenpaket/` on the live server and on dev. No build needed.
5. The dev editor now uses the new file as its base: the log starts empty for the new revision.
   The old `rev-<N>.jsonl` stays on the server as history.

### Caddy: no long caching for the dataset (safeguard)

`/assets/*` is served with `Cache-Control: public, max-age=86400`. The app already fetches both
dataset files with `cache: 'no-cache'`, so browsers revalidate them on every load and a swapped
file shows at once. As a safeguard for anything else that reads them (an older app version still
open, a proxy), the two files can also be served with `no-cache` (an unchanged file then costs a
cheap 304). Example for the live site and dev, before `import angular_static` (needs the site's `root`):

```
@kartenpaket path /assets/atlas/kartenpaket/dataset.json /assets/atlas/kartenpaket/meta.json
handle @kartenpaket {
    header Cache-Control "no-cache"
    file_server
}
```

Check: `curl -sI https://dsa-tools.de/assets/atlas/kartenpaket/dataset.json | grep -i cache-control`
must show `no-cache`.

## Atlas map tiles (Kartenpaket mode)

The Kramer map of the atlas's Kartenpaket mode is 418 WebP tiles (≈ 12 MB). They are **not** in the
repository or the app deploy: they never change with the app, so they live in a folder on the server
and are uploaded once. Only `dataset.json`, `meta.json` and the logo stay in
`src/assets/atlas/kartenpaket/`. The tiles were in the repository up to commit `18c4da9` and can be
restored from there (`git checkout 18c4da9 -- src/assets/atlas/kartenpaket/tiles`, then copy them out).

1. The upload folder is `../dsa-tools-tiles/` (outside the repo). It holds `kramer-v1/base/<z>/<x>/<y>.webp`
   and a `SOURCE.txt`.
2. Copy the *content* of that folder to `/var/www/atlas-tiles/` on the server, e.g.
   `rsync -av ../dsa-tools-tiles/ server:/var/www/atlas-tiles/`.
3. Caddy, live **and** dev, before `import angular_static` (next to the `/models` block):

   ```
   handle_path /atlas-tiles/* {
       root * /var/www/atlas-tiles
       header Cache-Control "public, max-age=31536000, immutable"
       file_server
   }
   ```

4. Check: `curl -sI https://dsa-tools.de/atlas-tiles/kramer-v1/base/0/0/0.webp` must answer `200` with
   `Content-Type: image/webp`.

- **Order:** upload the tiles and set up Caddy first, then deploy the app. Otherwise the Kartenpaket
  map stays blank (routes and places still work).
- **A changed map** gets a new folder (`kramer-v2`) and `KARTENPAKET_TILES` in
  `src/app/atlas/atlas-state.service.ts` changes with it: browsers cache the tiles for good, and
  `dataset.json`'s coordinates belong to exactly one map.
- **Locally:** `npm start` (and `npm run start:dev`) forward `/atlas-tiles` to the live site
  (`proxy.models.mjs`), like `/models`. Without the live site: serve a folder holding
  `atlas-tiles/` (a copy of `../dsa-tools-tiles/`) on port 8090 and run `MODELS_ORIGIN=http://localhost:8090 npm start`.

## Self-hosted AI models (token generator)

"Figur freistellen" in the token generator runs BiRefNet lite in the browser. The models and the ONNX
runtime come from our own server, so no third party (Hugging Face, jsDelivr) sees a visitor, which is
what the privacy notice promises.

- **ONNX runtime** (≈ 41 MB): the build copies it from `node_modules/onnxruntime-web/dist` to
  `/assets/ort/` (`angular.json`), so every deploy brings it along. Nothing to do.
- **Models** (≈ 300 MB): not part of the deploy, which replaces `dist/…/browser` completely. Put them
  on the server once:

  1. `node scripts/fetch-cutout-models.mjs ../dsa-tools-models` (any folder outside the repo). It loads
     both models from fixed commits and checks every file against its SHA-256. The CPU model file is
     our own build (see below) and comes ready-made from the live site, so keep a local copy of it.
  2. Copy the *content* of that folder to `/var/www/models/` on the server, e.g.
     `rsync -av ../dsa-tools-models/ server:/var/www/models/`. It holds `birefnet-lite-webgpu-v2/`
     (WebGPU, 115 MB) and `birefnet-lite-v2/` (CPU, 181 MB). Older `…-v1/` folders can be deleted
     once the app that uses `-v2` is live.
  3. Caddy, live **and** dev, before `import angular_static`:

     ```
     handle_path /models/* {
         root * /var/www/models
         header Cache-Control "public, max-age=31536000, immutable"
         file_server
     }
     ```

  4. Check: `curl -sI https://dsa-tools.de/models/birefnet-lite-webgpu-v2/config.json` and `…/birefnet-lite-v2/onnx/model.onnx` must
     answer `200`.

- **Order:** upload the models and set up Caddy first, then deploy the app. Otherwise the background
  removal fails on the site.
- **A new model** gets a new folder (`…-v3`) and its entry in `CUTOUT_MODELS`
  (`src/app/token-generator/token-cutout.types.ts`). The files are cached for good, so new content
  under an old address would never reach a visitor.
- **The CPU model** is the stock export rewritten by `scripts/patch-cutout-model.py` (same weights,
  mathematically equivalent operations), because the stock export needs more than the 4 GB
  WebAssembly heap and ends in `std::bad_alloc`. Only building a new version needs the script (Python 3
  with `pip install onnx onnxruntime`); its docstring lists the steps.
- **Locally:** `npm start` forwards `/models` to the live site (`proxy.models.mjs`). Without the live
  site: fetch into `<dir>/models`, serve `<dir>` with any static server (port 8090, say) and run
  `MODELS_ORIGIN=http://localhost:8090 npm start`.
- **Licence:** both models are MIT, weights included (original: Peng Zheng,
  github.com/ZhengPeng7/BiRefNet). The script puts `LICENSE.txt` and `SOURCE.txt` into every folder;
  upload them too.
