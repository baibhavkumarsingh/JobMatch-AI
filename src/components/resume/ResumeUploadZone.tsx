import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';

interface ResumeUploadZoneProps {
  isBusy: boolean;
  progressText: string | null;
  errorMessage: string | null;
  hasDraftOrSaved: boolean;
  onFileSelected: (file: File) => void;
  onCancelOrReset: () => void;
}

export function ResumeUploadZone({
  isBusy,
  progressText,
  errorMessage,
  hasDraftOrSaved,
  onFileSelected,
  onCancelOrReset,
}: ResumeUploadZoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      onFileSelected(file);
    }
    // Reset input value so re-selecting the same file triggers onChange cleanly.
    event.target.value = '';
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    if (isBusy) return;
    const file = event.dataTransfer.files?.[0];
    if (file) {
      onFileSelected(file);
    }
  };

  return (
    <section className="resume-card" aria-label="Resume Upload">
      <div className="section-header-row">
        <div>
          <h2 className="section-title">Resume Upload (Local Only)</h2>
          <p className="section-subtitle">
            Upload a PDF (.pdf) or Word (.docx) resume up to 10 MB. Parsed locally in your
            browser.
          </p>
        </div>
      </div>

      <div
        className={`dropzone ${isDragging ? 'dropzone-active' : ''} ${isBusy ? 'dropzone-disabled' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          if (!isBusy) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          className="sr-only"
          aria-label="Choose resume file"
          onChange={handleFileChange}
          disabled={isBusy}
        />
        <p className="dropzone-label">
          {isBusy ? 'Processing resume locally...' : 'Drag & drop PDF or DOCX here, or browse'}
        </p>
        <div className="dropzone-actions">
          <button
            type="button"
            className="secondary-button"
            onClick={() => inputRef.current?.click()}
            disabled={isBusy}
          >
            Choose PDF / DOCX
          </button>
          {(isBusy || hasDraftOrSaved) && (
            <button
              type="button"
              className="ghost-button"
              onClick={onCancelOrReset}
            >
              {isBusy ? 'Cancel' : 'Reset View'}
            </button>
          )}
        </div>
      </div>

      {progressText && (
        <div className="banner banner-info" role="status">
          {progressText}
        </div>
      )}

      {errorMessage && (
        <div className="banner banner-error" role="alert">
          {errorMessage}
        </div>
      )}
    </section>
  );
}
