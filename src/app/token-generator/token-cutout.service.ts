import { Injectable, NgZone, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';

import { CUTOUT_MODELS, type CutoutDevice, type CutoutMask, type CutoutPhase, type CutoutWorkerMessage } from './token-cutout.types';

export type CutoutStatus = 'idle' | 'working' | 'error';

interface PendingRequest {
  resolve: (mask: CutoutMask) => void;
  reject: (error: Error) => void;
}

/** Remembers per browser that WebGPU failed, so later visits skip the GPU download. */
const WEBGPU_FAILED_KEY = 'dsa-tools.token-cutout.webgpu-failed.v3';

/**
 * Removes image backgrounds locally in a Web Worker.
 *
 * The worker (and with it Transformers.js and the model) is only created on the
 * first request, so visitors who never press the button download nothing extra.
 * Provided in root so the loaded model survives navigating away and back.
 */
@Injectable({ providedIn: 'root' })
export class TokenCutoutService {
  private readonly ngZone = inject(NgZone);
  private readonly platformId = inject(PLATFORM_ID);

  /** Overall state for the UI. */
  public readonly status = signal<CutoutStatus>('idle');
  /** Current step while working. */
  public readonly phase = signal<CutoutPhase>('download');
  /** 0..100 for the current phase. */
  public readonly progress = signal(0);
  /** Backend currently used by the worker, known once loading has started. */
  public readonly device = signal<CutoutDevice | null>(null);
  /** True once the model has been loaded in this session. */
  public readonly modelReady = signal(false);
  /** User-facing error text, if any. Technical details go to the console. */
  public readonly errorMessage = signal<string | null>(null);

  /** Download size of the model for the current backend, or for the one the worker will most likely pick. */
  public readonly downloadSizeLabel = computed(() => CUTOUT_MODELS[this.device() ?? this.expectedDevice()].sizeLabel);

  private worker: Worker | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();

  public get isSupported(): boolean {
    return isPlatformBrowser(this.platformId) && typeof Worker !== 'undefined';
  }

  /** Returns the subject mask for the given image file. */
  public removeBackground(image: Blob): Promise<CutoutMask> {
    if (!this.isSupported) {
      return Promise.reject(new Error('Background removal is only available in the browser.'));
    }

    const worker = this.ensureWorker();
    const id = this.nextId++;

    this.status.set('working');
    this.errorMessage.set(null);
    this.phase.set(this.modelReady() ? 'inference' : 'download');
    this.progress.set(0);

    return new Promise<CutoutMask>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      worker.postMessage({ type: 'cutout', id, image, allowWebGpu: !this.readWebGpuFailed() });
    });
  }

  private ensureWorker(): Worker {
    if (this.worker) {
      return this.worker;
    }
    // The Angular builder bundles the worker separately because of this exact `new Worker(new URL(...))` pattern.
    const worker = new Worker(new URL('./token-cutout.worker', import.meta.url), { type: 'module' });
    worker.addEventListener('message', (event: MessageEvent<CutoutWorkerMessage>) => {
      this.ngZone.run(() => this.handleMessage(event.data));
    });
    worker.addEventListener('error', (event) => {
      console.error('[token-cutout] Worker error:', event.message);
      this.ngZone.run(() => this.failAll());
    });
    this.worker = worker;
    return worker;
  }

  private handleMessage(message: CutoutWorkerMessage): void {
    switch (message.type) {
      case 'progress':
        this.device.set(message.device);
        if (message.phase === 'inference') {
          this.modelReady.set(true);
        }
        this.phase.set(message.phase);
        this.progress.set(Math.round(message.progress));
        break;

      case 'fallback':
        // The CPU model has to be loaded now, so the UI shows a download again.
        this.writeWebGpuFailed();
        this.modelReady.set(false);
        this.device.set('wasm');
        this.phase.set('download');
        this.progress.set(0);
        break;

      case 'result': {
        const request = this.pending.get(message.id);
        this.pending.delete(message.id);
        this.device.set(message.device);
        this.modelReady.set(true);
        this.status.set(this.pending.size > 0 ? 'working' : 'idle');
        request?.resolve({ data: message.mask, width: message.width, height: message.height });
        // A phone or tablet needs its memory for the editor now. The next cut-out loads the model
        // again, from the browser cache.
        if (!this.pending.size && matchMedia('(pointer: coarse)').matches) {
          this.worker?.terminate();
          this.worker = null;
          this.modelReady.set(false);
        }
        break;
      }

      case 'error': {
        const request = this.pending.get(message.id);
        this.pending.delete(message.id);
        this.status.set('error');
        this.errorMessage.set(this.friendlyError(message.message));
        request?.reject(new Error(message.message));
        break;
      }
    }
  }

  /** Maps technical runtime errors to a short German message for the page. */
  private friendlyError(message: string): string {
    if (/fetch|network|load|locate|404|403/i.test(message)) {
      return 'Das KI-Modell konnte nicht geladen werden. Bitte prüfe deine Internetverbindung und versuche es erneut.';
    }
    if (/memory|alloc|OOM/i.test(message)) {
      return 'Dem Browser ist der Speicher ausgegangen. Versuche es mit einem kleineren Bild oder schließe andere Tabs.';
    }
    return 'Das Freistellen hat auf diesem Gerät leider nicht geklappt. Du kannst den Token trotzdem ohne Effekt erstellen.';
  }

  /** Rejects every open request and drops the worker so the next call starts fresh. */
  private failAll(): void {
    this.status.set('error');
    this.errorMessage.set(this.friendlyError(''));
    for (const request of this.pending.values()) {
      request.reject(new Error('Worker error'));
    }
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
    this.modelReady.set(false);
    this.device.set(null);
  }

  /** The backend the worker will most likely use: WebGPU where the browser has it and it did not fail here before. */
  private expectedDevice(): CutoutDevice {
    return isPlatformBrowser(this.platformId) && 'gpu' in navigator && !this.readWebGpuFailed() ? 'webgpu' : 'wasm';
  }

  // Browser storage can be unavailable (private mode, blocked site data); the flag is only an optimisation.
  private readWebGpuFailed(): boolean {
    try {
      return localStorage.getItem(WEBGPU_FAILED_KEY) === '1';
    } catch {
      return false;
    }
  }

  private writeWebGpuFailed(): void {
    try {
      localStorage.setItem(WEBGPU_FAILED_KEY, '1');
    } catch {
      // ignored, see readWebGpuFailed
    }
  }
}
