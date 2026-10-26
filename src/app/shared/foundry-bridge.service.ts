import { computed, inject, Injectable, NgZone, PLATFORM_ID, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';

/**
 * Connection to the Foundry VTT module "dsa-tools-webviewer" when the site runs inside its iframe.
 *
 * Protocol (postMessage, mirrored in the module's constants.js):
 * - site → Foundry  `webviewer:hello`            announce the site after start
 * - Foundry → site  `webviewer:welcome`          capabilities the site may use (e.g. 'saveFile')
 * - site → Foundry  `webviewer:location`         current address + title, for tab title / address bar
 * - site → Foundry  `webviewer:saveFile`         hand over a file, optionally in several formats; the GM
 *                                                picks folder, name and format in Foundry's file browser
 * - Foundry → site  `webviewer:saveFileResult`   outcome: saved (with path) | cancelled | error
 *
 * Outside of Foundry (normal browser tab, prerender) the service stays inactive.
 */

const BRIDGE_VERSION = 1;

const MESSAGE = {
  hello: 'webviewer:hello',
  welcome: 'webviewer:welcome',
  location: 'webviewer:location',
  saveFile: 'webviewer:saveFile',
  saveFileResult: 'webviewer:saveFileResult',
} as const;

/** How long the site waits for an answer to a save request (the GM may take a while in the file browser). */
const SAVE_TIMEOUT_MS = 10 * 60 * 1000;

export interface FoundryHost {
  version: number;
  capabilities: string[];
}

/** One format of the file to save, e.g. the PNG or the WebP version of a token. */
export interface FoundryFileVariant {
  blob: Blob;
  /** Suggested file name including extension */
  fileName: string;
}

export type FoundrySaveResult =
  | { status: 'saved'; path: string; paths: string[] }
  | { status: 'cancelled' }
  | { status: 'error'; message: string };

interface PendingSave {
  resolve: (result: FoundrySaveResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

@Injectable({ providedIn: 'root' })
export class FoundryBridgeService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly router = inject(Router);
  private readonly zone = inject(NgZone);

  /** The Foundry module that embeds this site, or null when not embedded / not answered yet. */
  public readonly host = signal<FoundryHost | null>(null);

  /** Whether files can be handed to Foundry (the site runs inside the module's viewer). */
  public readonly canSaveFiles = computed(() => this.host()?.capabilities.includes('saveFile') ?? false);

  private started = false;
  private hostOrigin: string | null = null;
  private readonly pending = new Map<string, PendingSave>();

  /** Starts listening when running inside an iframe. Safe to call more than once and during prerender. */
  public start(): void {
    if (this.started || !isPlatformBrowser(this.platformId) || window.parent === window) return;
    this.started = true;

    window.addEventListener('message', (event) => this.onMessage(event));
    window.parent.postMessage({ type: MESSAGE.hello, version: BRIDGE_VERSION, app: 'dsa-tools' }, '*');

    // Report the address after every navigation. Deferred one tick so the SEO service has set the title.
    this.router.events.pipe(filter((event) => event instanceof NavigationEnd)).subscribe(() => setTimeout(() => this.reportLocation()));
    this.reportLocation();
  }

  /**
   * Hands a file to Foundry. Foundry opens its file browser, the GM picks the folder, may rename
   * the file and, if several variants are passed, chooses one format or all of them. The promise
   * resolves once the file(s) were stored or the GM cancelled.
   * @param variants  The same file in one or more formats (types Foundry accepts: images, audio, video, JSON, …)
   */
  public saveFile(variants: FoundryFileVariant[]): Promise<FoundrySaveResult> {
    if (!this.canSaveFiles() || !this.hostOrigin) {
      return Promise.resolve({ status: 'error', message: 'Nicht mit Foundry verbunden.' });
    }

    const requestId = this.createId();
    return new Promise<FoundrySaveResult>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        resolve({ status: 'error', message: 'Foundry hat nicht geantwortet.' });
      }, SAVE_TIMEOUT_MS);
      this.pending.set(requestId, { resolve, timer });

      const payload = variants.map(({ blob, fileName }) => ({ blob, fileName }));
      window.parent.postMessage({ type: MESSAGE.saveFile, version: BRIDGE_VERSION, requestId, variants: payload }, this.hostOrigin!);
    });
  }

  private onMessage(event: MessageEvent): void {
    // Only the embedding Foundry window may talk to the site.
    if (event.source !== window.parent) return;
    const data = event.data as Record<string, unknown> | null;
    if (!data || typeof data['type'] !== 'string') return;

    this.zone.run(() => {
      switch (data['type']) {
        case MESSAGE.welcome:
          this.hostOrigin = event.origin;
          this.host.set({
            version: Number(data['version']) || 0,
            capabilities: Array.isArray(data['capabilities']) ? (data['capabilities'] as unknown[]).filter((c): c is string => typeof c === 'string') : [],
          });
          break;
        case MESSAGE.saveFileResult:
          if (event.origin === this.hostOrigin) this.resolveSave(data);
          break;
      }
    });
  }

  private resolveSave(data: Record<string, unknown>): void {
    const requestId = String(data['requestId'] ?? '');
    const pending = this.pending.get(requestId);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending.delete(requestId);

    switch (data['status']) {
      case 'saved': {
        const path = String(data['path'] ?? '');
        const paths = Array.isArray(data['paths']) ? (data['paths'] as unknown[]).map(String) : [path];
        pending.resolve({ status: 'saved', path, paths });
        break;
      }
      case 'cancelled':
        pending.resolve({ status: 'cancelled' });
        break;
      default:
        pending.resolve({ status: 'error', message: String(data['message'] ?? 'Unbekannter Fehler.') });
    }
  }

  private reportLocation(): void {
    window.parent.postMessage({ type: MESSAGE.location, url: location.href, title: document.title }, this.hostOrigin ?? '*');
  }

  private createId(): string {
    return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}
