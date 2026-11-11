import { Injectable } from '@angular/core';
import { EditorOp, LoggedOp } from './ops';

/**
 * Where the shared change log lives: on dev.dsa-tools.de, Caddy proxies this path (behind its basic
 * auth) to the dsa-tools-api backend. Locally (`npm run start:dev`) nothing answers there unless
 * the proxy of `npm run start:dev:api` is used — the editor then keeps its log in the browser.
 */
export const EDITOR_API = '/api/atlas-editor';

/**
 * - `ok`: the server answered.
 * - `absent`: there is no shared log at all here (404, or the app's own index.html came back).
 * - `rejected`: the server refused this request (bad op, revert too old, too large …).
 * - `unreachable`: network error or server error — try again later.
 */
export type ApiResult<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'absent' }
  | { kind: 'rejected'; status: number; error: string }
  | { kind: 'unreachable'; error: string };

export interface PostedOp {
  revision: number;
  /** The last seq this editor has; the answer brings everything after it. */
  since: number;
  author: string;
  op: EditorOp;
}

/** Talks to the shared change log (see dsa-tools-api, atlas-editor/router.js). */
@Injectable({ providedIn: 'root' })
export class EditorApi {
  log(revision: number, since: number): Promise<ApiResult<{ ops: LoggedOp[] }>> {
    return this.call(`/log?revision=${revision}&since=${since}`);
  }

  post(body: PostedOp): Promise<ApiResult<{ seq: number; ops: LoggedOp[] }>> {
    return this.call('/log', body);
  }

  /** Hands over a log kept in this browser — only into a revision nobody edited live yet. */
  import(revision: number, ops: Omit<LoggedOp, 'seq'>[]): Promise<ApiResult<{ ops: LoggedOp[] }>> {
    return this.call('/import', { revision, ops });
  }

  private async call<T>(path: string, body?: unknown): Promise<ApiResult<T>> {
    let res: Response;
    try {
      res = await fetch(EDITOR_API + path, {
        method: body === undefined ? 'GET' : 'POST',
        cache: 'no-store',
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      return { kind: 'unreachable', error: e instanceof Error ? e.message : String(e) };
    }
    const json = res.headers.get('content-type')?.includes('application/json') ? await res.json().catch(() => null) : null;
    if (res.status === 404 || (res.ok && !json)) return { kind: 'absent' };
    if (res.ok) return { kind: 'ok', value: json as T };
    const error = typeof json?.error === 'string' ? json.error : `HTTP ${res.status}`;
    if (res.status >= 500 || res.status === 403) return { kind: 'unreachable', error };
    return { kind: 'rejected', status: res.status, error };
  }
}
