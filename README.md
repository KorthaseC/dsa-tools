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
