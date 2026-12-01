import { Injectable, NgZone, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';

import {
  CUTOUT_MODELS,
  webGpuObstacle,
  type CutoutCpuReason,
  type CutoutDevice,
  type CutoutMask,
  type CutoutPhase,
  type CutoutRequest,
  type CutoutWorkerMessage,
} from './token-cutout.types';

export type CutoutStatus = 'idle' | 'working' | 'error';

interface PendingRequest {
  image: Blob;
  resolve: (mask: CutoutMask) => void;
  reject: (error: Error) => void;
}

/**
 * Remembers per browser when WebGPU failed, so later visits skip the GPU download. The mark expires,
 * because a failure can be passing (lost device, memory pressure on a phone) and drivers get fixed.
 */
const WEBGPU_FAILED_KEY = 'dsa-tools.token-cutout.webgpu-failed.v4';
const WEBGPU_FAILED_FOR_MS = 30 * 24 * 60 * 60 * 1000;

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
  /** Why the cut-out runs (or will run) on the CPU, for a hint on the page; null on WebGPU or while unknown. */
  public readonly cpuReason = signal<CutoutCpuReason | null>(null);
  /** True once the model has been loaded in this session. */
  public readonly modelReady = signal(false);
  /** User-facing error text, if any. Technical details go to the console. */
  public readonly errorMessage = signal<string | null>(null);

  /** Download size of the model for the current backend, or for the one the worker will most likely pick. */
  public readonly downloadSizeLabel = computed(() => CUTOUT_MODELS[this.device() ?? (this.cpuReason() ? 'wasm' : 'webgpu')].sizeLabel);

  private worker: Worker | null = null;
  private backendChecked = false;
  /** WebGPU failed in this page view; also holds when the mark cannot be stored. */
  private webGpuFailed = false;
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

    const id = this.nextId++;

    this.status.set('working');
    this.errorMessage.set(null);
    this.phase.set(this.modelReady() ? 'inference' : 'download');
    this.progress.set(0);

    return new Promise<CutoutMask>((resolve, reject) => {
      this.pending.set(id, { image, resolve, reject });
      this.send(id, image);
    });
  }

  /**
   * Finds out before anything is downloaded whether the cut-out can use the graphics card, so the page
   * can say early why it would be slow and what helps. The worker checks again when it starts; its
   * answer wins.
   */
  public checkBackend(): void {
    if (this.backendChecked || !this.isSupported) {
      return;
    }
    this.backendChecked = true;
    if (this.readWebGpuFailed()) {
      this.cpuReason.set('failed');
      return;
    }
    void webGpuObstacle().then((reason) => {
      if (!this.device()) {
        this.cpuReason.set(reason);
      }
    });
  }

  /**
   * Forgets that WebGPU failed here, so the next cut-out tries the graphics card again; the user should
   * not have to clear site data for that. Only while no cut-out is running.
   */
  public retryWebGpu(): void {
    this.webGpuFailed = false;
    try {
      localStorage.removeItem(WEBGPU_FAILED_KEY);
    } catch {
      // ignored, see readWebGpuFailed
    }
    this.dropWorker();
    this.device.set(null);
    this.cpuReason.set(null);
  }

  private send(id: number, image: Blob): void {
    const request: CutoutRequest = { type: 'cutout', id, image, allowWebGpu: !this.webGpuFailed && !this.readWebGpuFailed() };
    this.ensureWorker().postMessage(request);
  }

  private ensureWorker(): Worker {
    if (this.worker) {
      return this.worker;
    }
    // The Angular builder bundles the worker separately because of this exact `new Worker(new URL(...))` pattern.
    const worker = new Worker(new URL('./token-cutout.worker', import.meta.url), { type: 'module' });
    worker.addEventListener('message', (event: MessageEvent<CutoutWorkerMessage>) => {
      // A replaced worker may still have messages on the way; they belong to nobody now.
      if (worker === this.worker) {
        this.ngZone.run(() => this.handleMessage(event.data));
      }
    });
    worker.addEventListener('error', (event) => {
      console.error('[token-cutout] Worker error:', event.message);
      if (worker === this.worker) {
        this.ngZone.run(() => this.failAll());
      }
    });
    this.worker = worker;
    return worker;
  }

  private handleMessage(message: CutoutWorkerMessage): void {
    switch (message.type) {
      case 'backend':
        this.device.set(message.device);
        this.cpuReason.set(message.cpuReason);
        break;

      case 'progress':
        this.device.set(message.device);
        if (message.phase === 'inference') {
          this.modelReady.set(true);
        }
        this.phase.set(message.phase);
        this.progress.set(Math.round(message.progress));
        break;

      case 'fallback':
        this.switchToCpu();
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
          this.dropWorker();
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

  /**
   * WebGPU failed: remember it, replace the worker with a fresh one (its runtime is not reused for the
   * CPU) and send every open request again, now for the CPU. The UI shows a download again.
   */
  private switchToCpu(): void {
    this.webGpuFailed = true;
    this.writeWebGpuFailed();
    this.dropWorker();
    this.device.set('wasm');
    this.cpuReason.set('failed');
    this.phase.set('download');
    this.progress.set(0);
    for (const [id, request] of this.pending) {
      this.send(id, request.image);
    }
  }

  /** Maps technical runtime errors to a short German message for the page. */
  private friendlyError(message: string): string {
    if (/fetch|network|load|locate|404|403/i.test(message)) {
      return 'Das KI-Modell konnte nicht geladen werden. Bitte prüfe deine Internetverbindung und versuche es erneut.';
    }
    if (/memory|alloc|OOM/i.test(message)) {
      return 'Dem Browser ist der Arbeitsspeicher ausgegangen. Schließe andere Tabs oder Apps und versuche es erneut.';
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
    this.dropWorker();
    this.device.set(null);
  }

  private dropWorker(): void {
    this.worker?.terminate();
    this.worker = null;
    this.modelReady.set(false);
  }

  // Browser storage can be unavailable (private mode, blocked site data); the mark is only an optimisation.
  private readWebGpuFailed(): boolean {
    try {
      const failedAt = Number(localStorage.getItem(WEBGPU_FAILED_KEY));
      return failedAt > 0 && Date.now() - failedAt < WEBGPU_FAILED_FOR_MS;
    } catch {
      return false;
    }
  }

  private writeWebGpuFailed(): void {
    try {
      localStorage.setItem(WEBGPU_FAILED_KEY, String(Date.now()));
    } catch {
      // ignored, see readWebGpuFailed
    }
  }
}
