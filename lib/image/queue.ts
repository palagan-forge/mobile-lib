import type { ImageProvider, ImageResult, ImageSize, ImageStyle } from '@/lib/ai/types';

/** Everything one illustration needs; the anchor is where it will be inserted. */
export type IllustrationRequest = {
  bookId: string;
  bookTitle: string;
  /** EPUB section or PDF `page:N` the picture belongs to. */
  href: string;
  /** Block the picture goes after. */
  blockIndex: number;
  /** Hash of that block when the request was made. */
  sourceHash: string;
  /** The passage the picture illustrates (plain text). */
  quote: string;
  chapter: string | null;
  style: ImageStyle;
  size: ImageSize;
  /** The prompt actually sent; kept with the row for later reference. */
  prompt: string;
  provider: ImageProvider;
  model: string;
};

export type IllustrationStatus = 'idle' | 'running' | 'done' | 'cancelled' | 'error';

export type IllustrationState = {
  status: IllustrationStatus;
  request: IllustrationRequest | null;
  result: ImageResult | null;
  error: string | null;
  startedAt: number | null;
};

const IDLE: IllustrationState = {
  status: 'idle',
  request: null,
  result: null,
  error: null,
  startedAt: null,
};

/**
 * The one illustration being generated, kept outside React so closing the
 * dialog does not throw away a request that may take minutes. Only one runs at
 * a time; starting another cancels the first.
 */
export class IllustrationQueue {
  private state: IllustrationState = IDLE;
  private listeners = new Set<(state: IllustrationState) => void>();
  private controller: AbortController | null = null;
  private running: Promise<void> | null = null;

  getState(): IllustrationState {
    return this.state;
  }

  isRunning(): boolean {
    return this.state.status === 'running';
  }

  subscribe(listener: (state: IllustrationState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private setState(next: IllustrationState) {
    this.state = next;

    for (const listener of this.listeners) {
      listener(next);
    }
  }

  cancel(): void {
    this.controller?.abort();
  }

  /** Resolves once the job settles; the state carries the result or the error. */
  start(request: IllustrationRequest): Promise<void> {
    if (this.running) {
      this.cancel();
    }

    const controller = new AbortController();
    this.controller = controller;
    this.setState({
      status: 'running',
      request,
      result: null,
      error: null,
      startedAt: Date.now(),
    });

    this.running = this.run(request, controller).finally(() => {
      if (this.controller === controller) {
        this.controller = null;
      }
      this.running = null;
    });

    return this.running;
  }

  private async run(request: IllustrationRequest, controller: AbortController): Promise<void> {
    try {
      const result = await request.provider.generate({
        prompt: request.prompt,
        model: request.model,
        size: request.size,
        count: 1,
        signal: controller.signal,
      });

      this.setState({
        status: 'done',
        request,
        result,
        error: null,
        startedAt: this.state.startedAt,
      });
    } catch (error) {
      this.setState({
        status: controller.signal.aborted ? 'cancelled' : 'error',
        request,
        result: null,
        error: controller.signal.aborted
          ? 'Dibatalkan.'
          : error instanceof Error
            ? error.message
            : String(error),
        startedAt: this.state.startedAt,
      });
    } finally {
      /* keep-awake is the screen's job; the queue stays free of Expo modules */
    }
  }

  /** Clears a settled job; a running one is cancelled first. */
  reset(): void {
    if (this.isRunning()) {
      this.cancel();
      return;
    }

    this.setState(IDLE);
  }
}

export const illustrationQueue = new IllustrationQueue();
