import type { AiProvider } from '@/lib/ai/types';
import type { Translation, TranslationTerm } from '@/lib/library/types';
import type { BlockRef } from '@/lib/translate/batch';
import { runTranslationJob, type TranslationJobProgress } from '@/lib/translate/engine';

/** Everything a whole-book job needs; the blocks are prepared before it starts. */
export type TranslationQueueRequest = {
  bookId: string;
  bookTitle: string;
  targetLang: string;
  sourceLang?: string | null;
  blocks: BlockRef[];
  /** Every translation already cached for this book and language. */
  cached: Translation[];
  terms: TranslationTerm[];
  /** The book's own instruction, kept with the job it was started with. */
  instruction?: string | null;
  provider: AiProvider;
  model: string;
  /** PDF: a request may span pages. EPUB: a request never leaves a section. */
  crossHref?: boolean;
  persist: (rows: Translation[]) => Promise<void>;
  persistTerms?: (terms: TranslationTerm[]) => Promise<void>;
};

export type TranslationQueueStatus = 'idle' | 'running' | 'done' | 'cancelled' | 'error';

export type TranslationQueueState = {
  status: TranslationQueueStatus;
  bookId: string | null;
  bookTitle: string | null;
  progress: TranslationJobProgress | null;
  /** Blocks the last run could not translate, ready to retry. */
  failedBlocks: BlockRef[];
};

const IDLE: TranslationQueueState = {
  status: 'idle',
  bookId: null,
  bookTitle: null,
  progress: null,
  failedBlocks: [],
};

/**
 * The one translation job the app runs at a time, kept outside React so it
 * survives the reader screen being unmounted.
 *
 * The blocks are handed over up front (the reader runtime extracts them), so
 * once a job has started it needs no WebView: closing the book, opening the
 * library or picking another screen does not stop it. Only the process going
 * away does — everything landed is already in `translations`, so reopening
 * the reader and starting again resumes on the blocks still missing.
 */
export class TranslationQueue {
  private state: TranslationQueueState = IDLE;
  private stateListeners = new Set<(state: TranslationQueueState) => void>();
  private batchListeners = new Set<(rows: Translation[]) => void>();
  private controller: AbortController | null = null;
  private running: Promise<void> | null = null;

  getState(): TranslationQueueState {
    return this.state;
  }

  isRunning(): boolean {
    return this.state.status === 'running';
  }

  /** Notified on every status/progress change; returns the unsubscribe. */
  subscribe(listener: (state: TranslationQueueState) => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  /** Notified with each batch as it is stored, so the reader can paint it. */
  onBatch(listener: (rows: Translation[]) => void): () => void {
    this.batchListeners.add(listener);
    return () => this.batchListeners.delete(listener);
  }

  /**
   * Starts a job, replacing any job already under way. Resolves when the job
   * has settled (done, cancelled or failed), which is what the tests await.
   */
  async start(request: TranslationQueueRequest): Promise<void> {
    if (this.running) {
      this.cancel();
      await this.running;
    }

    const controller = new AbortController();
    this.controller = controller;
    this.setState({
      status: 'running',
      bookId: request.bookId,
      bookTitle: request.bookTitle,
      progress: null,
      failedBlocks: [],
    });

    this.running = this.runJob(request, controller);

    await this.running;
  }

  /** Stops the job between batches; everything stored so far is kept. */
  cancel(): void {
    this.controller?.abort();
  }

  /** Drops a settled state back to idle, e.g. when the reader is done with it. */
  reset(): void {
    if (this.state.status === 'running') {
      return;
    }

    this.setState(IDLE);
  }

  private setState(next: TranslationQueueState): void {
    this.state = next;

    for (const listener of this.stateListeners) {
      try {
        listener(next);
      } catch (error) {
        console.warn('Gagal memperbarui status terjemahan.', error);
      }
    }
  }

  private emitBatch(rows: Translation[]): void {
    for (const listener of this.batchListeners) {
      try {
        listener(rows);
      } catch (error) {
        console.warn('Gagal menampilkan hasil terjemahan.', error);
      }
    }
  }

  private async runJob(
    request: TranslationQueueRequest,
    controller: AbortController
  ): Promise<void> {
    const { bookId, bookTitle } = request;

    try {
      const result = await runTranslationJob({
        bookId,
        bookTitle,
        targetLang: request.targetLang,
        sourceLang: request.sourceLang ?? null,
        blocks: request.blocks,
        cached: request.cached,
        force: false,
        provider: request.provider,
        model: request.model,
        terms: request.terms,
        instruction: request.instruction ?? null,
        crossHref: request.crossHref ?? false,
        signal: controller.signal,
        persist: request.persist,
        persistTerms: request.persistTerms,
        onBatch: (rows) => this.emitBatch(rows),
        onProgress: (progress) => {
          this.setState({
            status: 'running',
            bookId,
            bookTitle,
            progress: { ...progress },
            failedBlocks: this.state.failedBlocks,
          });
        },
      });

      this.setState({
        status: result.status === 'translating' ? 'done' : result.status,
        bookId,
        bookTitle,
        progress: this.state.progress,
        failedBlocks: result.failedBlocks,
      });
    } catch (error) {
      this.setState({
        status: 'error',
        bookId,
        bookTitle,
        progress: this.state.progress
          ? {
              ...this.state.progress,
              status: 'error',
              message: error instanceof Error ? error.message : String(error),
            }
          : null,
        failedBlocks: this.state.failedBlocks,
      });
    } finally {
      this.controller = null;
      this.running = null;
    }
  }
}

/** The app-wide job. Screens subscribe rather than owning a run themselves. */
export const translationQueue = new TranslationQueue();
