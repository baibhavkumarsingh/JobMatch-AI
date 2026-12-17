import type { SkillEvidenceCategory, SkillEvidenceEntry } from '../../core/types/resume';

interface SkillEvidenceLedgerViewProps {
  entries: SkillEvidenceEntry[];
  onChange: (nextEntries: SkillEvidenceEntry[]) => void;
}

const CATEGORY_META: Array<{
  category: SkillEvidenceCategory;
  title: string;
  explanation: string;
}> = [
  {
    category: 'experienceDemonstrated',
    title: 'Experience-Demonstrated',
    explanation: 'Supported by internship or full-time professional work descriptions.',
  },
  {
    category: 'projectDemonstrated',
    title: 'Project-Demonstrated',
    explanation: 'Supported by concrete project descriptions or implementations.',
  },
  {
    category: 'claimed',
    title: 'Claimed (Skills Section Only)',
    explanation: 'Listed in a skills section without concrete project or work evidence yet.',
  },
  {
    category: 'unverified',
    title: 'Unverified / Ambiguous',
    explanation: 'Hedged, introductory, or insufficiently supported mentions requiring review.',
  },
];

export function SkillEvidenceLedgerView({ entries, onChange }: SkillEvidenceLedgerViewProps) {
  const handleCategoryChange = (entryId: string, nextCategory: SkillEvidenceCategory) => {
    const now = new Date().toISOString();
    onChange(
      entries.map((item) =>
        item.id === entryId
          ? {
              ...item,
              category: nextCategory,
              verificationStatus: 'user_reclassified',
              updatedAt: now,
            }
          : item,
      ),
    );
  };

  const handleVerify = (entryId: string) => {
    const now = new Date().toISOString();
    onChange(
      entries.map((item) =>
        item.id === entryId
          ? {
              ...item,
              verificationStatus: 'user_verified',
              updatedAt: now,
            }
          : item,
      ),
    );
  };

  return (
    <section className="resume-card" aria-label="Skill Evidence Ledger">
      <h3 className="subsection-title">Skill Evidence Ledger</h3>
      <p className="section-subtitle">
        Skills are strictly separated by supporting evidence. Reclassify or verify any entry below.
      </p>

      <div className="ledger-groups">
        {CATEGORY_META.map((group) => {
          const groupEntries = entries.filter((e) => e.category === group.category);
          return (
            <div key={group.category} className="ledger-group" data-testid={`ledger-${group.category}`}>
              <div className="field-top-row">
                <strong className="ledger-group-title">
                  {group.title} ({groupEntries.length})
                </strong>
              </div>
              <p className="muted-note">{group.explanation}</p>

              {groupEntries.length === 0 ? (
                <p className="empty-ledger-note">None in this category.</p>
              ) : (
                groupEntries.map((entry) => (
                  <div key={entry.id} className="ledger-entry">
                    <div className="field-top-row">
                      <span className="ledger-skill-name">
                        {entry.normalizedSkill}
                        {entry.originalWording !== entry.normalizedSkill && (
                          <span className="muted-inline"> (as “{entry.originalWording}”)</span>
                        )}
                      </span>
                      <span className="pill pill-review">
                        {entry.verificationStatus.replace('_', ' ')}
                      </span>
                    </div>

                    <p className="provenance-excerpt">“{entry.supportingExcerpt}”</p>

                    <div className="ledger-controls">
                      <span className="muted-inline">
                        Source: {entry.sourceSection}
                        {entry.pageNumber !== null ? ` · Page ${entry.pageNumber}` : ''}
                      </span>

                      <div className="ledger-buttons">
                        <select
                          aria-label={`Category for ${entry.normalizedSkill}`}
                          value={entry.category}
                          onChange={(e) =>
                            handleCategoryChange(
                              entry.id,
                              e.target.value as SkillEvidenceCategory,
                            )
                          }
                        >
                          <option value="experienceDemonstrated">Experience-Demonstrated</option>
                          <option value="projectDemonstrated">Project-Demonstrated</option>
                          <option value="claimed">Claimed</option>
                          <option value="unverified">Unverified</option>
                        </select>
                        {entry.verificationStatus === 'auto_classified' && (
                          <button
                            type="button"
                            className="mini-button"
                            onClick={() => handleVerify(entry.id)}
                          >
                            Verify
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
