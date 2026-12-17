import { buildComparisonMatrix } from '../../core/results/results-filter';
import type { EvaluatedJobItem } from '../../core/results/types';

interface JobComparisonSectionProps {
  allEvaluatedJobs: EvaluatedJobItem[];
  compareIds: string[];
  onRemoveCompare: (jobId: string) => void;
  onClearCompare: () => void;
}

export function JobComparisonSection({
  allEvaluatedJobs,
  compareIds,
  onRemoveCompare,
  onClearCompare,
}: JobComparisonSectionProps) {
  const selectedItems = compareIds
    .map((id) => allEvaluatedJobs.find((item) => item.job.id === id))
    .filter((item): item is EvaluatedJobItem => item !== undefined);

  const matrix = buildComparisonMatrix(selectedItems);

  return (
    <section className="resume-card" aria-label="Side-by-Side Job Comparison">
      <div className="field-top-row">
        <div>
          <h2 className="section-title">
            Job Comparison ({selectedItems.length} / 4 selected)
          </h2>
          <p className="section-subtitle">
            Select 2 to 4 jobs to compare match scores, eligibility, missing skills, and project
            links side by side.
          </p>
        </div>
        {selectedItems.length > 0 && (
          <button type="button" className="mini-button" onClick={onClearCompare}>
            Clear Selection
          </button>
        )}
      </div>

      {!matrix.ok ? (
        <p className="muted-note" data-testid="comparison-placeholder">
          {matrix.reason}
        </p>
      ) : (
        <div className="comparison-scroll" data-testid="comparison-table-wrap">
          <table className="comparison-table">
            <thead>
              <tr>
                <th>Attribute</th>
                {selectedItems.map((item) => (
                  <th key={item.job.id}>
                    <div className="compare-col-head">
                      <span>{item.job.title}</span>
                      <button
                        type="button"
                        className="mini-button"
                        aria-label={`Remove ${item.job.title} from comparison`}
                        onClick={() => onRemoveCompare(item.job.id)}
                      >
                        ×
                      </button>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {matrix.rows.map((row) => (
                <tr key={row.attribute}>
                  <td className="compare-attr">{row.attribute}</td>
                  {row.values.map((val, idx) => (
                    <td key={`${row.attribute}-${idx}`}>{val}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
