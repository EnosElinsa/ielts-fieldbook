import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Download, RotateCcw, X, ZoomIn } from 'lucide-react';
import { InlineLoadingState } from '../../components/AsyncState';

const retrySrc = (src: string, retry: number) => {
  if (!retry || !src || /^(?:data|blob):/i.test(src)) return src;
  return `${src}${src.includes('?') ? '&' : '?'}retry=${retry}`;
};

function chartFilename(imageUrl: string) {
  const clean = String(imageUrl || '').split('?')[0].split('/').pop() || 'task-chart.png';
  return clean.includes('.') ? clean : `${clean}.png`;
}

export function WritingTaskPrompt({ prompt, image }: { prompt?: string; image?: string }) {
  return (
    <div className={image ? 'prompt-with-figure' : 'prompt-body'}>
      <div className="prompt-copy">{prompt}</div>
      {image ? <WritingTaskChart key={image} image={image} /> : null}
    </div>
  );
}

function WritingTaskChart({ image }: { image: string }) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [retry, setRetry] = useState(0);
  const src = retrySrc(image, retry);

  useEffect(() => {
    if (failed || loaded) return undefined;
    const timer = window.setTimeout(() => setFailed(true), 15_000);
    return () => window.clearTimeout(timer);
  }, [failed, loaded, src]);

  return (
    <figure className="prompt-figure" aria-busy={!failed && !loaded}>
      {failed ? (
        <div className="task-chart-error" role="status">
          <p>The task chart could not load.</p>
          <button
            type="button"
            className="btn line"
            onClick={() => {
              setFailed(false);
              setLoaded(false);
              setRetry((value) => value + 1);
            }}
          >
            <RotateCcw size={15} aria-hidden="true" />
            Retry chart
          </button>
        </div>
      ) : (
        <>
          <Dialog.Root>
            <Dialog.Trigger asChild>
              <button
                type="button"
                className={`figure-zoom${loaded ? '' : ' is-loading'}`}
                disabled={!loaded}
                aria-label="Zoom task chart"
              >
                <img
                  key={src}
                  src={src}
                  alt="Task chart"
                  onLoad={() => setLoaded(true)}
                  onError={() => setFailed(true)}
                />
                {loaded ? (
                  <span>
                    <ZoomIn size={16} aria-hidden="true" /> Zoom
                  </span>
                ) : (
                  <span className="task-chart-loading">
                    <InlineLoadingState message="Loading chart…" />
                  </span>
                )}
              </button>
            </Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Overlay className="chart-dialog-overlay" />
              <Dialog.Content className="chart-dialog-content">
                <div className="chart-dialog-head">
                  <Dialog.Title>Task chart</Dialog.Title>
                  <Dialog.Close asChild>
                    <button type="button" className="btn line icon-btn" aria-label="Close task chart">
                      <X size={20} aria-hidden="true" />
                    </button>
                  </Dialog.Close>
                </div>
                <Dialog.Description className="sr-only">
                  Full-size chart for the current writing prompt.
                </Dialog.Description>
                <div className="chart-dialog-image">
                  <img src={src} alt="Task chart enlarged" onError={() => setFailed(true)} />
                </div>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
          {loaded ? (
            <div className="task-chart-actions">
              <a
                className="btn line task-chart-download"
                href={image}
                download={chartFilename(image)}
                onClick={(event) => {
                  if (!/^https?:\/\//i.test(image) || image.startsWith(window.location.origin)) return;
                  event.preventDefault();
                  void fetch(image)
                    .then((response) => {
                      if (!response.ok) throw new Error('download-failed');
                      return response.blob();
                    })
                    .then((blob) => {
                      const blobUrl = URL.createObjectURL(blob);
                      const anchor = document.createElement('a');
                      anchor.href = blobUrl;
                      anchor.download = chartFilename(image);
                      anchor.click();
                      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 500);
                    })
                    .catch(() => {
                      window.open(image, '_blank', 'noopener');
                    });
                }}
              >
                <Download size={15} aria-hidden="true" />
                Download chart
              </a>
            </div>
          ) : null}
        </>
      )}
    </figure>
  );
}
